import { app, BrowserWindow, dialog, ipcMain, protocol, shell, type WebContents } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { cancelAllJobs, cancelJob, probe, type JobSink } from './services/ffmpeg';
import { CONVERT_EFFECTS_OPERATIONS } from './services/convertEffects';
import { OPERATIONS } from './services/operations';
import { defaultOutputDir } from './services/paths';
import {
  burnSubtitles,
  cancelAllModelDownloads,
  cancelModelDownload,
  deleteModel,
  downloadModel,
  ensureBundledModels,
  cleanScratch,
  writeScratchSubtitle,
  writeSrtExport,
  listModels,
  readSubtitleFile,
  transcribe,
  writeSubtitleFile,
  type ModelSink,
} from './services/whisper';
import {
  cancelAllDownloads,
  cancelDownload,
  fetchVideoInfo,
  startDownload,
  UserError,
  type DownloadSink,
} from './services/ytdlp';

const DEV_SERVER_URL = 'http://localhost:5173';
const isDev = !app.isPackaged;

/** Scheme for previewing local media in <video>/<audio>/<img>: tapuz-media://local/<encoded path> */
const MEDIA_SCHEME = 'tapuz-media';
protocol.registerSchemesAsPrivileged([
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
]);

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.ts': 'video/mp2t',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};
const MEDIA_EXT = new Set(Object.keys(MIME));
/** Subtitle/text outputs may also be opened in the user's default editor */
const OPENABLE_EXT = new Set([...MEDIA_EXT, '.srt', '.vtt', '.txt', '.ass']);

const FILE_FILTERS: Record<string, Electron.FileFilter[]> = {
  video: [{ name: 'קבצי וידאו', extensions: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'wmv', 'm4v', 'flv', 'ts'] }],
  audio: [{ name: 'קבצי אודיו', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'] }],
  media: [
    {
      name: 'וידאו ואודיו',
      extensions: [...MEDIA_EXT].filter((e) => !['.png', '.jpg', '.jpeg'].includes(e)).map((e) => e.slice(1)),
    },
  ],
  subtitles: [{ name: 'קבצי כתוביות', extensions: ['srt', 'vtt', 'ass'] }],
};

const toError = (e: unknown) =>
  e instanceof UserError
    ? { ok: false as const, error: e.message, detail: e.detail }
    : { ok: false as const, error: 'שגיאה לא צפויה', detail: String(e) };

function senderFor(wc: WebContents) {
  return (channel: string, payload: unknown) => {
    if (!wc.isDestroyed()) wc.send(channel, payload);
  };
}

/** Sends download events to the window that started the download. */
function downloadSinkFor(wc: WebContents): DownloadSink {
  const send = senderFor(wc);
  return {
    progress: (e) => send('download:progress', e),
    log: (line) => send('download:log', { line }),
    done: (e) => send('download:done', e),
    error: (e) => send('download:error', e),
  };
}

/** Sends ffmpeg job events to the window that started the job. */
function jobSinkFor(wc: WebContents): JobSink {
  const send = senderFor(wc);
  return {
    progress: (e) => send('ffmpeg:progress', e),
    log: (e) => send('ffmpeg:log', e),
    done: (e) => send('ffmpeg:done', e),
    error: (e) => send('ffmpeg:error', e),
  };
}

/** Transcription uses the generic job runner but its own transcribe:* channels. */
function transcribeSinkFor(wc: WebContents): JobSink {
  const send = senderFor(wc);
  return {
    progress: (e) => send('transcribe:progress', e),
    log: (e) => send('transcribe:log', e),
    done: (e) => send('transcribe:done', e),
    error: (e) => send('transcribe:error', e),
  };
}

function modelSinkFor(wc: WebContents): ModelSink {
  const send = senderFor(wc);
  return {
    progress: (e) => send('model:progress', e),
    done: (e) => send('model:done', e),
    error: (e) => send('model:error', e),
  };
}

/** Serves local media files with HTTP Range support so <video> can seek. */
function registerMediaProtocol(): void {
  protocol.handle(MEDIA_SCHEME, async (req) => {
    let filePath: string;
    try {
      filePath = decodeURIComponent(new URL(req.url).pathname.replace(/^\//, ''));
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    const ext = path.extname(filePath).toLowerCase();
    if (!path.isAbsolute(filePath) || !MEDIA_EXT.has(ext) || !fs.existsSync(filePath)) {
      return new Response('Not found', { status: 404 });
    }

    const size = fs.statSync(filePath).size;
    const headers: Record<string, string> = { 'Content-Type': MIME[ext], 'Accept-Ranges': 'bytes' };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');

    let start = 0;
    let end = size - 1;
    let status = 200;
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      } else {
        start = Math.max(0, size - Number(range[2])); // suffix range: last N bytes
      }
      if (start >= size || start > end) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = String(end - start + 1);

    const stream = Readable.toWeb(fs.createReadStream(filePath, { start, end }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new Response(stream as any, { status, headers });
  });
}

async function openDialog(wc: WebContents, opts: Electron.OpenDialogOptions) {
  const win = BrowserWindow.fromWebContents(wc);
  return win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts);
}

function registerIpcHandlers(): void {
  // --- Downloads (stage 2) ---
  ipcMain.handle('tapuz:fetchVideoInfo', async (_e, url: unknown) => {
    try {
      return { ok: true, info: await fetchVideoInfo(url) };
    } catch (e) {
      return toError(e);
    }
  });

  ipcMain.handle('tapuz:download', (e, opts: unknown) => {
    try {
      return { ok: true, downloadId: startDownload(opts, downloadSinkFor(e.sender)) };
    } catch (err) {
      return toError(err);
    }
  });

  ipcMain.handle('tapuz:cancelDownload', (_e, downloadId: unknown) => ({
    ok: cancelDownload(downloadId),
  }));

  // --- ffmpeg operations (stages 3a–3b): each returns { ok, jobId } and emits ffmpeg:* events ---
  for (const [name, op] of Object.entries({ ...OPERATIONS, ...CONVERT_EFFECTS_OPERATIONS })) {
    ipcMain.handle(`tapuz:${name}`, (e, opts: unknown) => {
      try {
        return { ok: true, jobId: op(opts, jobSinkFor(e.sender)) };
      } catch (err) {
        return toError(err);
      }
    });
  }

  ipcMain.handle('tapuz:cancelJob', (_e, jobId: unknown) => ({ ok: cancelJob(jobId) }));

  // --- Subtitles (stage 4): whisper.cpp ---
  ipcMain.handle('tapuz:listModels', () => listModels());

  ipcMain.handle('tapuz:downloadModel', (e, model: unknown) => {
    try {
      return { ok: true, jobId: downloadModel(model, modelSinkFor(e.sender)) };
    } catch (err) {
      return toError(err);
    }
  });

  ipcMain.handle('tapuz:cancelModelDownload', (_e, jobId: unknown) => ({ ok: cancelModelDownload(jobId) }));

  ipcMain.handle('tapuz:deleteModel', (_e, model: unknown) => {
    try {
      deleteModel(model);
      return { ok: true };
    } catch (err) {
      return toError(err);
    }
  });

  ipcMain.handle('tapuz:transcribe', (e, opts: unknown) => {
    try {
      return { ok: true, jobId: transcribe(opts, transcribeSinkFor(e.sender)) };
    } catch (err) {
      return toError(err);
    }
  });

  ipcMain.handle('tapuz:burnSubtitles', (e, opts: unknown) => {
    try {
      return { ok: true, jobId: burnSubtitles(opts, jobSinkFor(e.sender)) };
    } catch (err) {
      return toError(err);
    }
  });

  ipcMain.handle('tapuz:readTextFile', (_e, p: unknown) => {
    try {
      return { ok: true, content: readSubtitleFile(p) };
    } catch (err) {
      return toError(err);
    }
  });

  ipcMain.handle('tapuz:writeTextFile', (_e, p: unknown, content: unknown) => {
    try {
      writeSubtitleFile(p, content);
      return { ok: true };
    } catch (err) {
      return toError(err);
    }
  });

  ipcMain.handle('tapuz:saveSubtitleTemp', (_e, content: unknown, source: unknown) => {
    try {
      return { ok: true, path: writeScratchSubtitle(content, source) };
    } catch (err) {
      return toError(err);
    }
  });

  ipcMain.handle('tapuz:saveSubtitleAs', async (e, content: unknown, source: unknown) => {
    try {
      const src = typeof source === 'string' && path.isAbsolute(source) ? source : null;
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts: Electron.SaveDialogOptions = {
        title: 'שמירת קובץ כתוביות',
        defaultPath: src ? path.join(path.dirname(src), `${path.parse(src).name}.srt`) : 'subtitles.srt',
        filters: [{ name: 'כתוביות SRT', extensions: ['srt'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return { ok: true, path: null };
      const file = /\.srt$/i.test(res.filePath) ? res.filePath : `${res.filePath}.srt`;
      writeSrtExport(file, content);
      return { ok: true, path: file };
    } catch (err) {
      return toError(err);
    }
  });

  ipcMain.handle('tapuz:probe', async (_e, p: unknown) => {
    try {
      if (typeof p !== 'string' || !path.isAbsolute(p) || !fs.existsSync(p)) {
        throw new UserError('הקובץ לא נמצא');
      }
      return { ok: true, info: await probe(p) };
    } catch (e) {
      return toError(e);
    }
  });

  // --- Files & folders ---
  ipcMain.handle('tapuz:getDefaultOutputDir', () => defaultOutputDir());

  ipcMain.handle('tapuz:selectOutputDir', async (e, current?: unknown) => {
    const res = await openDialog(e.sender, {
      title: 'בחר תיקיית פלט',
      defaultPath: typeof current === 'string' && current ? current : defaultOutputDir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? '' : (res.filePaths[0] ?? '');
  });

  const fileDialog = (kind: unknown, multi: boolean): Electron.OpenDialogOptions => ({
    title: multi ? 'בחר קבצים' : 'בחר קובץ',
    properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: [
      ...(FILE_FILTERS[typeof kind === 'string' ? kind : 'media'] ?? FILE_FILTERS.media),
      { name: 'כל הקבצים', extensions: ['*'] },
    ],
  });

  ipcMain.handle('tapuz:selectFile', async (e, kind?: unknown) => {
    const res = await openDialog(e.sender, fileDialog(kind, false));
    return res.canceled ? '' : (res.filePaths[0] ?? '');
  });

  ipcMain.handle('tapuz:selectFiles', async (e, kind?: unknown) => {
    const res = await openDialog(e.sender, fileDialog(kind, true));
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('tapuz:showInFolder', (_e, p: unknown) => {
    if (typeof p !== 'string' || !path.isAbsolute(p) || !fs.existsSync(p)) return { ok: false };
    if (fs.statSync(p).isDirectory()) void shell.openPath(p);
    else shell.showItemInFolder(p);
    return { ok: true };
  });

  ipcMain.handle('tapuz:openFile', async (_e, p: unknown) => {
    // Only open media/image/subtitle files — never executables or arbitrary paths.
    if (typeof p !== 'string' || !path.isAbsolute(p) || !fs.existsSync(p)) return { ok: false };
    if (!OPENABLE_EXT.has(path.extname(p).toLowerCase())) return { ok: false };
    const err = await shell.openPath(p);
    return { ok: !err, error: err || undefined };
  });
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    title: 'Tapuz — עורך וידאו',
    backgroundColor: '#0f172a', // slate-900, avoids a white flash on startup
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());

  // Open external links in the default browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  // A file dropped outside a drop zone must not navigate the app away
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('file:')) e.preventDefault();
  });

  if (isDev) {
    win.loadURL(DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist-renderer', 'index.html'));
  }
}

app.whenReady().then(() => {
  registerMediaProtocol();
  registerIpcHandlers();
  createWindow();
  void ensureBundledModels(); // first run after install: model → %APPDATA%\tapuz-models
  cleanScratch(); // unsaved subtitles left in %TEMP% by earlier runs

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  cancelAllDownloads();
  cancelAllJobs();
  cancelAllModelDownloads();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
