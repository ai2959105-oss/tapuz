import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';

/**
 * IPC bridge exposed to the renderer as `window.tapuz`.
 * Keep in sync with the TapuzAPI type in src/vite-env.d.ts.
 */

type Listener = (payload: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

/**
 * Subscribe to a main → renderer event; returns an unsubscribe function.
 * One ipcRenderer listener per channel fans out to every subscriber — every operation tab
 * subscribes, and attaching each directly would trip Node's 10-listener warning.
 */
const subscribe =
  (channel: string) =>
  (cb: Listener): (() => void) => {
    let set = listeners.get(channel);
    if (!set) {
      const subscribers = new Set<Listener>();
      listeners.set(channel, subscribers);
      ipcRenderer.on(channel, (_e: IpcRendererEvent, payload: unknown) => subscribers.forEach((fn) => fn(payload)));
      set = subscribers;
    }
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  };

const invoke =
  (channel: string) =>
  (opts: unknown) =>
    ipcRenderer.invoke(channel, opts);

const api = {
  // --- Stage 2: downloads ---
  fetchVideoInfo: (url: string) => ipcRenderer.invoke('tapuz:fetchVideoInfo', url),
  download: invoke('tapuz:download'),
  cancelDownload: (downloadId: string) => ipcRenderer.invoke('tapuz:cancelDownload', downloadId),
  onDownloadProgress: subscribe('download:progress'),
  onDownloadDone: subscribe('download:done'),
  onDownloadError: subscribe('download:error'),
  onDownloadLog: subscribe('download:log'),

  // --- Stage 3a: ffmpeg jobs (each resolves to { ok, jobId } and emits ffmpeg:* events) ---
  trim: invoke('tapuz:trim'),
  splitEqual: invoke('tapuz:splitEqual'),
  deleteMiddle: invoke('tapuz:deleteMiddle'),
  mergeVideos: invoke('tapuz:mergeVideos'),
  extractFrame: invoke('tapuz:extractFrame'),
  extractAudio: invoke('tapuz:extractAudio'),
  removeAudio: invoke('tapuz:removeAudio'),
  replaceAudio: invoke('tapuz:replaceAudio'),
  // --- Stage 3b: convert & effects (same job events) ---
  convertVideoFormat: invoke('tapuz:convertVideoFormat'),
  convertAudioFormat: invoke('tapuz:convertAudioFormat'),
  compressVideo: invoke('tapuz:compressVideo'),
  changeResolution: invoke('tapuz:changeResolution'),
  changeSpeed: invoke('tapuz:changeSpeed'),
  rotateVideo: invoke('tapuz:rotateVideo'),
  flipVideo: invoke('tapuz:flipVideo'),
  cropVideo: invoke('tapuz:cropVideo'),
  cancelJob: (jobId: string) => ipcRenderer.invoke('tapuz:cancelJob', jobId),
  onJobProgress: subscribe('ffmpeg:progress'),
  onJobDone: subscribe('ffmpeg:done'),
  onJobError: subscribe('ffmpeg:error'),
  onJobLog: subscribe('ffmpeg:log'),
  probe: (filePath: string) => ipcRenderer.invoke('tapuz:probe', filePath),

  // --- Files & folders ---
  selectFile: (kind?: string) => ipcRenderer.invoke('tapuz:selectFile', kind),
  selectFiles: (kind?: string) => ipcRenderer.invoke('tapuz:selectFiles', kind),
  selectOutputDir: (current?: string) => ipcRenderer.invoke('tapuz:selectOutputDir', current),
  getDefaultOutputDir: () => ipcRenderer.invoke('tapuz:getDefaultOutputDir'),
  showInFolder: (p: string) => ipcRenderer.invoke('tapuz:showInFolder', p),
  openFile: (p: string) => ipcRenderer.invoke('tapuz:openFile', p),
  /** Absolute path of a file dropped onto the page (File.path was removed in Electron 32). */
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  /** URL for previewing a local file in <video>/<audio>/<img>. */
  mediaUrl: (filePath: string) => `tapuz-media://local/${encodeURIComponent(filePath)}`,

  // --- Stage 4: subtitles (whisper.cpp) ---
  listModels: () => ipcRenderer.invoke('tapuz:listModels'),
  downloadModel: (model: string) => ipcRenderer.invoke('tapuz:downloadModel', model),
  cancelModelDownload: (jobId: string) => ipcRenderer.invoke('tapuz:cancelModelDownload', jobId),
  deleteModel: (model: string) => ipcRenderer.invoke('tapuz:deleteModel', model),
  onModelProgress: subscribe('model:progress'),
  onModelDone: subscribe('model:done'),
  onModelError: subscribe('model:error'),
  transcribe: invoke('tapuz:transcribe'),
  onTranscribeProgress: subscribe('transcribe:progress'),
  onTranscribeDone: subscribe('transcribe:done'),
  onTranscribeError: subscribe('transcribe:error'),
  onTranscribeLog: subscribe('transcribe:log'),
  /** Burn-in is a regular ffmpeg job — emits ffmpeg:* events */
  burnSubtitles: invoke('tapuz:burnSubtitles'),
  readTextFile: (p: string) => ipcRenderer.invoke('tapuz:readTextFile', p),
  writeTextFile: (p: string, content: string) => ipcRenderer.invoke('tapuz:writeTextFile', p, content),
  /** Edited SRT → a temp file named after the source video (burn-in hand-off) */
  saveSubtitleTemp: (content: string, source: string) => ipcRenderer.invoke('tapuz:saveSubtitleTemp', content, source),
  /** "Save as" dialog (default: <video folder>\<video name>.srt), written as UTF-8 with BOM */
  saveSubtitleAs: (content: string, source: string) => ipcRenderer.invoke('tapuz:saveSubtitleAs', content, source),
};

contextBridge.exposeInMainWorld('tapuz', api);
