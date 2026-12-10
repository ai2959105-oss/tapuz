import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { BIN_DIR, binPath, hasBin } from './paths';
import { killTree, quoteArg, UserError } from './util';

export { UserError };

// ---------------------------------------------------------------------------
// Types (mirrored for the renderer in src/vite-env.d.ts)
// ---------------------------------------------------------------------------

export type Quality = 'best' | '1080' | '720' | '480' | 'audio';
export type OutputFormat = 'mp4' | 'mp3';

export interface DownloadOptions {
  url: string;
  outputDir: string;
  quality: Quality;
  format: OutputFormat;
  playlist: boolean;
  subtitles: boolean;
  subtitleLang?: string;
}

export interface FormatSummary {
  quality: string; // "1080p", "720p", ... or "audio"
  ext: string;
  filesize: number | null; // bytes (video + best audio), approximate
}

export interface VideoInfo {
  title: string;
  thumbnail: string | null;
  duration: number | null; // seconds (sum of entries for playlists, when known)
  uploader: string | null;
  extractor: string | null;
  isPlaylist: boolean;
  playlistCount: number | null;
  /** URL points at a single video that also belongs to a playlist (e.g. watch?v=…&list=…) */
  playlistAvailable: boolean;
  hasSubtitles: boolean;
  subtitleLangs: string[];
  formats: FormatSummary[];
}

export interface ProgressEvent {
  downloadId: string;
  phase: 'downloading' | 'processing';
  percent: number | null;
  downloadedBytes: number | null;
  totalBytes: number | null;
  speed: number | null; // bytes/sec
  eta: number | null; // seconds
  filename: string;
  playlistIndex: number | null;
  playlistCount: number | null;
}

export interface DoneEvent {
  downloadId: string;
  outputPath: string;
  files: string[];
  warning?: string;
}

export interface ErrorEvent {
  downloadId: string;
  error: string;
  detail?: string;
  cancelled?: boolean;
}

export interface DownloadSink {
  progress(e: ProgressEvent): void;
  log(line: string): void;
  done(e: DoneEvent): void;
  error(e: ErrorEvent): void;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const YTDLP = 'yt-dlp.exe';

/** Force UTF-8 so Hebrew/Arabic titles survive the pipe. */
const SPAWN_ENV = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };

function ensureBinaries(needFfmpeg: boolean): void {
  if (!hasBin(YTDLP)) {
    throw new UserError('הקובץ yt-dlp.exe לא נמצא בתיקיית bin — ראה bin/README.md');
  }
  if (needFfmpeg && !hasBin('ffmpeg.exe')) {
    throw new UserError('הקובץ ffmpeg.exe לא נמצא בתיקיית bin — ראה bin/README.md');
  }
}

function commonArgs(): string[] {
  const args = ['--ignore-config', '--color', 'never'];
  // YouTube needs a JS runtime. Prefer a bundled deno; otherwise yt-dlp looks on PATH.
  if (hasBin('deno.exe')) args.push('--js-runtimes', `deno:${binPath('deno.exe')}`);
  return args;
}

function validateUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new UserError('יש להדביק קישור');
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new UserError('הקישור אינו תקין — יש להדביק כתובת שמתחילה ב-https://');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new UserError('הקישור אינו תקין — יש להדביק כתובת שמתחילה ב-https://');
  }
  return u.toString();
}

const ERROR_MAP: [RegExp, string][] = [
  [/Unsupported URL/i, 'הקישור אינו נתמך'],
  [/Private video|This video is private/i, 'הסרטון פרטי ואינו זמין להורדה'],
  [/confirm your age|age.restricted|inappropriate for some users/i, 'הסרטון מוגבל לגיל ודורש התחברות'],
  [/not a bot/i, 'YouTube חוסם זמנית את הבקשות — נסה שוב מאוחר יותר'],
  [/HTTP Error 429|Too Many Requests/i, 'יותר מדי בקשות — נסה שוב בעוד כמה דקות'],
  [/login required|log in|logged.in|--cookies|authentication/i, 'האתר דורש התחברות כדי להוריד את התוכן הזה'],
  [/Requested format is not available|No video formats/i, 'האיכות המבוקשת אינה זמינה לסרטון הזה'],
  [/unavailable|not available|has been removed|does not exist|404/i, 'הסרטון אינו זמין (ייתכן שנמחק או חסום באזורך)'],
  [/getaddrinfo|Unable to download webpage|timed out|Connection|network/i, 'בעיית חיבור לאינטרנט — בדוק את החיבור ונסה שוב'],
];

function humanizeError(stderr: string): UserError {
  const lines = stderr.split(/\r?\n/).filter(Boolean);
  const errLine = [...lines].reverse().find((l) => l.startsWith('ERROR:')) ?? lines.at(-1) ?? '';
  const hit = ERROR_MAP.find(([re]) => re.test(errLine));
  return new UserError(hit ? hit[1] : 'הפעולה נכשלה — פרטים בלוג', errLine || undefined);
}

// ---------------------------------------------------------------------------
// fetchVideoInfo
// ---------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */
function lastThumb(thumbs: any): string | null {
  return Array.isArray(thumbs) && thumbs.length ? (thumbs[thumbs.length - 1]?.url ?? null) : null;
}

function summarizeFormats(formats: any[], duration: number | null): FormatSummary[] {
  const size = (f: any): number | null =>
    f.filesize ?? f.filesize_approx ?? (f.tbr && duration ? Math.round(f.tbr * 125 * duration) : null);

  const audio = formats
    .filter((f) => f.vcodec === 'none' && f.acodec && f.acodec !== 'none')
    .sort((a, b) => (b.abr ?? b.tbr ?? 0) - (a.abr ?? a.tbr ?? 0))[0];
  const audioSize = audio ? size(audio) : null;

  const byHeight = new Map<number, FormatSummary>();
  for (const f of formats) {
    if (!f.height || !f.vcodec || f.vcodec === 'none') continue;
    const s = size(f);
    const total = s != null && f.acodec === 'none' && audioSize != null ? s + audioSize : s;
    const prev = byHeight.get(f.height);
    if (!prev || (total ?? 0) > (prev.filesize ?? 0)) {
      byHeight.set(f.height, { quality: `${f.height}p`, ext: f.ext, filesize: total });
    }
  }

  const result = [...byHeight.entries()].sort((a, b) => b[0] - a[0]).map(([, v]) => v);
  if (audio) result.push({ quality: 'audio', ext: audio.ext, filesize: audioSize });
  return result;
}

function summarizeInfo(j: any, url: string): VideoInfo {
  const isPlaylist = j._type === 'playlist';
  const entries: any[] = Array.isArray(j.entries) ? j.entries : [];
  const duration = isPlaylist
    ? entries.reduce((sum, e) => sum + (typeof e?.duration === 'number' ? e.duration : 0), 0) || null
    : (j.duration ?? null);
  const subtitleLangs = Object.keys(j.subtitles ?? {}).filter((k) => k !== 'live_chat');

  return {
    title: j.title ?? j.id ?? 'ללא כותרת',
    thumbnail: j.thumbnail ?? lastThumb(j.thumbnails) ?? lastThumb(entries[0]?.thumbnails),
    duration,
    uploader: j.uploader ?? j.channel ?? j.uploader_id ?? null,
    extractor: j.extractor_key ?? j.extractor ?? null,
    isPlaylist,
    playlistCount: isPlaylist ? (j.playlist_count ?? entries.length) : null,
    playlistAvailable: !isPlaylist && /[?&]list=/.test(url),
    hasSubtitles: subtitleLangs.length > 0,
    subtitleLangs,
    formats: isPlaylist ? [] : summarizeFormats(j.formats ?? [], j.duration ?? null),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export function fetchVideoInfo(rawUrl: unknown): Promise<VideoInfo> {
  ensureBinaries(false);
  const url = validateUrl(rawUrl);
  // -J + --flat-playlist: one JSON object, and playlists don't resolve every entry.
  // --no-playlist: watch?v=…&list=… previews the single video.
  const args = [...commonArgs(), '-J', '--flat-playlist', '--no-playlist', '--no-warnings', '--', url];

  return new Promise((resolve, reject) => {
    const proc = spawn(binPath(YTDLP), args, { env: SPAWN_ENV, windowsHide: true });
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => {
      killTree(proc);
      reject(new UserError('הבדיקה ארכה זמן רב מדי — נסה שוב'));
    }, 60_000);

    proc.stdout.on('data', (c: Buffer) => out.push(c));
    proc.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(new UserError('לא ניתן להפעיל את yt-dlp', e.message));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(humanizeError(err));
      try {
        resolve(summarizeInfo(JSON.parse(Buffer.concat(out).toString('utf8')), url));
      } catch (e) {
        reject(new UserError('לא ניתן לקרוא את פרטי הסרטון', String(e)));
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

interface ActiveDownload {
  proc: ChildProcess;
  outputDir: string;
  /** Directory listing before the download started — never deleted on cancel. */
  before: Set<string>;
  /** Files yt-dlp touched (from progress lines / Destination lines). */
  seen: Set<string>;
  /** Final files (after all post-processing). */
  completed: string[];
  /** Files skipped because they already existed in the output folder. */
  alreadyExisted: number;
  cancelled: boolean;
  spawnError?: string;
}

const active = new Map<string, ActiveDownload>();

const QUALITIES = new Set<Quality>(['best', '1080', '720', '480', 'audio']);
const FORMATS = new Set<OutputFormat>(['mp4', 'mp3']);

function validateOptions(raw: unknown): Required<DownloadOptions> {
  const o = (raw ?? {}) as Partial<DownloadOptions>;
  const url = validateUrl(o.url);
  if (typeof o.outputDir !== 'string' || !path.isAbsolute(o.outputDir)) {
    throw new UserError('יש לבחור תיקיית פלט');
  }
  if (!QUALITIES.has(o.quality as Quality)) throw new UserError('איכות לא חוקית');
  if (!FORMATS.has(o.format as OutputFormat)) throw new UserError('פורמט לא חוקי');
  const subtitleLang = o.subtitleLang?.trim() || 'he,ar,en';
  if (!/^[\w,.-]+$/.test(subtitleLang)) throw new UserError('קוד שפת כתוביות לא חוקי');
  return {
    url,
    outputDir: o.outputDir,
    quality: o.quality as Quality,
    format: o.format as OutputFormat,
    playlist: o.playlist === true,
    subtitles: o.subtitles === true,
    subtitleLang,
  };
}

const PROGRESS_PREFIX = 'TAPUZ|';
const DONE_PREFIX = 'TAPUZDONE|';
// Raw numeric fields are easier to parse reliably than the padded/colored *_str fields.
const PROGRESS_TEMPLATE =
  'download:' +
  PROGRESS_PREFIX +
  [
    '%(progress.downloaded_bytes)s',
    '%(progress.total_bytes)s',
    '%(progress.total_bytes_estimate)s',
    '%(progress.speed)s',
    '%(progress.eta)s',
    '%(info.playlist_index)s',
    '%(info.n_entries)s',
    '%(progress.filename)s',
  ].join('|');

function buildDownloadArgs(o: Required<DownloadOptions>): string[] {
  const audioOnly = o.quality === 'audio' || o.format === 'mp3';
  const args = [
    ...commonArgs(),
    '--newline',
    '--no-mtime',
    '--ffmpeg-location', BIN_DIR,
    '-P', o.outputDir,
    '-o', '%(title)s.%(ext)s',
  ];

  if (audioOnly) {
    args.push('-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0');
  } else {
    const fmt =
      o.quality === 'best' ? 'bv*+ba/b' : `bv*[height<=${o.quality}]+ba/b[height<=${o.quality}]/b`;
    // Highest resolution first; at equal resolution prefer H.264/AAC (plays everywhere on Windows).
    args.push('-f', fmt, '-S', 'res,vcodec:h264,acodec:aac');
    args.push('--merge-output-format', 'mp4', '--remux-video', 'mp4');
    if (o.subtitles) {
      const langs = o.subtitleLang.split(',');
      if (langs.includes('he') && !langs.includes('iw')) langs.push('iw'); // YouTube's legacy Hebrew code
      args.push('--write-subs', '--sub-langs', langs.join(','), '--embed-subs');
    }
  }

  args.push(...(o.playlist ? ['--yes-playlist', '--ignore-errors'] : ['--no-playlist']));
  args.push(
    '--progress-template', PROGRESS_TEMPLATE,
    '--print', `after_move:${DONE_PREFIX}%(filepath)s`,
    '--no-quiet', // --print implies --quiet; keep the normal log for the debug panel
    '--progress',
    '--', o.url,
  );
  return args;
}

const num = (s: string | undefined): number | null => {
  if (s == null || s === 'NA' || s === 'None' || s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** "Title.f137.mp4" → "Title.mp4" for display */
const displayName = (file: string): string => path.basename(file).replace(/\.f\d+(?=\.\w+$)/, '');

/** "Title.f137.mp4" → "Title" for matching leftover files */
const stemOf = (file: string): string => path.basename(file).replace(/(\.f\d+)?\.[^.]+$/, '');

function cleanupPartials(d: ActiveDownload, log: (l: string) => void): void {
  const stems = [...d.seen].map(stemOf).filter((s) => s.length > 0);
  const keep = new Set(d.completed.map((f) => path.resolve(f).toLowerCase()));
  let entries: string[];
  try {
    entries = fs.readdirSync(d.outputDir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (d.before.has(name)) continue;
    const full = path.join(d.outputDir, name);
    if (keep.has(full.toLowerCase())) continue;
    if (!stems.some((s) => name.startsWith(s))) continue;
    try {
      fs.rmSync(full, { force: true, recursive: true });
      log(`🗑 נמחק קובץ חלקי: ${name}`);
    } catch (e) {
      log(`⚠ לא ניתן למחוק ${name}: ${String(e)}`);
    }
  }
}

const POSTPROCESS_RE =
  /^\[(Merger|ExtractAudio|EmbedSubtitle|VideoRemuxer|VideoConvertor|FixupM3u8|FixupM4a|FixupStretched|FixupDuplicateMoov|FixupTimestamp)\]/;
const DESTINATION_RE = /^\[(?:download|ExtractAudio)\] Destination: (.+)$/;

export function startDownload(rawOpts: unknown, sink: DownloadSink): string {
  ensureBinaries(true);
  const o = validateOptions(rawOpts);
  try {
    fs.mkdirSync(o.outputDir, { recursive: true });
  } catch (e) {
    throw new UserError('לא ניתן ליצור את תיקיית הפלט', String(e));
  }

  const downloadId = randomUUID();
  const args = buildDownloadArgs(o);
  const proc = spawn(binPath(YTDLP), args, { env: SPAWN_ENV, windowsHide: true, cwd: o.outputDir });

  const d: ActiveDownload = {
    proc,
    outputDir: o.outputDir,
    before: new Set(fs.readdirSync(o.outputDir)),
    seen: new Set(),
    completed: [],
    alreadyExisted: 0,
    cancelled: false,
  };
  active.set(downloadId, d);
  sink.log(`> yt-dlp ${args.map(quoteArg).join(' ')}`);

  let stderrTail = '';
  let last: ProgressEvent = {
    downloadId,
    phase: 'downloading',
    percent: null,
    downloadedBytes: null,
    totalBytes: null,
    speed: null,
    eta: null,
    filename: '',
    playlistIndex: null,
    playlistCount: null,
  };

  const onLine = (line: string, isErr: boolean): void => {
    if (line.startsWith(PROGRESS_PREFIX)) {
      const p = line.slice(PROGRESS_PREFIX.length).split('|');
      const file = p.slice(7).join('|');
      const downloaded = num(p[0]);
      const total = num(p[1]) ?? num(p[2]);
      if (file) d.seen.add(file);
      last = {
        downloadId,
        phase: 'downloading',
        percent: downloaded != null && total ? Math.min(100, (downloaded / total) * 100) : null,
        downloadedBytes: downloaded,
        totalBytes: total,
        speed: num(p[3]),
        eta: num(p[4]),
        filename: file ? displayName(file) : last.filename,
        playlistIndex: num(p[5]),
        playlistCount: num(p[6]),
      };
      sink.progress(last);
      return;
    }
    if (line.startsWith(DONE_PREFIX)) {
      const file = line.slice(DONE_PREFIX.length).trim();
      d.completed.push(file);
      sink.log(`✔ ${file}`);
      return;
    }

    sink.log(line);
    if (isErr) stderrTail = (stderrTail + line + '\n').slice(-8000);

    if (/has already been downloaded/.test(line)) d.alreadyExisted++;
    const dest = DESTINATION_RE.exec(line);
    if (dest) d.seen.add(dest[1].trim());
    if (POSTPROCESS_RE.test(line)) {
      last = { ...last, phase: 'processing', speed: null, eta: null };
      sink.progress(last);
    }
  };

  readline.createInterface({ input: proc.stdout! }).on('line', (l) => onLine(l, false));
  readline.createInterface({ input: proc.stderr! }).on('line', (l) => onLine(l, true));

  proc.on('error', (e) => {
    d.spawnError = e.message;
  });

  proc.on('close', async (code) => {
    active.delete(downloadId);

    if (d.cancelled) {
      await new Promise((r) => setTimeout(r, 400)); // let Windows release file handles
      cleanupPartials(d, sink.log);
      sink.error({ downloadId, error: 'ההורדה בוטלה', cancelled: true });
      return;
    }
    if (d.spawnError) {
      sink.error({ downloadId, error: 'לא ניתן להפעיל את yt-dlp', detail: d.spawnError });
      return;
    }
    if (code === 0 || d.completed.length > 0) {
      sink.done({
        downloadId,
        outputPath: d.completed.at(-1) ?? o.outputDir,
        files: d.completed,
        warning:
          code !== 0
            ? 'חלק מהפריטים לא הורדו — פרטים בלוג'
            : d.alreadyExisted > 0
              ? 'הקובץ כבר קיים בתיקייה ולכן לא הורד מחדש. למחיקה והורדה חוזרת — מחק אותו או בחר תיקייה אחרת.'
              : undefined,
      });
      return;
    }
    const e = humanizeError(stderrTail);
    sink.error({ downloadId, error: e.message, detail: e.detail });
  });

  return downloadId;
}

export function cancelDownload(downloadId: unknown): boolean {
  const d = typeof downloadId === 'string' ? active.get(downloadId) : undefined;
  if (!d) return false;
  d.cancelled = true;
  killTree(d.proc);
  return true;
}

/** Called on app quit so no yt-dlp/ffmpeg processes are left behind. */
export function cancelAllDownloads(): void {
  for (const d of active.values()) {
    d.cancelled = true;
    killTree(d.proc);
  }
}
