/// <reference types="vite/client" />

// Types mirror electron/services/ytdlp.ts and electron/services/ffmpeg.ts — keep them in sync.

export type Quality = 'best' | '1080' | '720' | '480' | 'audio';
export type OutputFormat = 'mp4' | 'mp3';

export interface DownloadOptions {
  url: string;
  outputDir: string;
  quality: Quality;
  format: OutputFormat;
  playlist: boolean;
  subtitles: boolean;
  /** Default: 'he,ar,en' */
  subtitleLang?: string;
}

export interface FormatSummary {
  quality: string;
  ext: string;
  filesize: number | null;
}

export interface VideoInfo {
  title: string;
  thumbnail: string | null;
  duration: number | null;
  uploader: string | null;
  extractor: string | null;
  isPlaylist: boolean;
  playlistCount: number | null;
  playlistAvailable: boolean;
  hasSubtitles: boolean;
  subtitleLangs: string[];
  formats: FormatSummary[];
}

export interface DownloadProgress {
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

export interface DownloadDone {
  downloadId: string;
  outputPath: string;
  files: string[];
  warning?: string;
}

export interface DownloadError {
  downloadId: string;
  error: string;
  detail?: string;
  cancelled?: boolean;
}

export type Failure = { ok: false; error: string; detail?: string };
export type Result<T> = ({ ok: true } & T) | Failure;

// --- ffmpeg jobs (stage 3a) ---

export interface MediaInfo {
  path: string;
  duration: number;
  size: number;
  hasVideo: boolean;
  hasAudio: boolean;
  /** Displayed size (already swapped for rotated phone videos) */
  width: number | null;
  height: number | null;
  rotation: number;
  fps: number | null;
  vcodec: string | null;
  acodec: string | null;
  pixFmt: string | null;
  sampleRate: number | null;
  channels: number | null;
}

export interface JobProgress {
  jobId: string;
  percent: number | null;
  time: number;
  speed: number | null; // × realtime
  eta: number | null; // seconds
  bitrate: string | null;
  step: number | null;
  steps: number | null;
}

export interface JobDone {
  jobId: string;
  outputPath: string;
  files: string[];
  warning?: string;
}

export interface JobError {
  jobId: string;
  error: string;
  detail?: string;
  cancelled?: boolean;
}

/** outputDir: '' → next to the input file */
interface WithOutput {
  outputDir: string;
}
export interface TrimOptions extends WithOutput { input: string; start: number; end: number }
export interface SplitOptions extends WithOutput { input: string; parts: number }
export interface DeleteMiddleOptions extends WithOutput { input: string; cutStart: number; cutEnd: number }
export interface MergeOptions extends WithOutput { inputs: string[]; targetWidth?: number; targetHeight?: number }
export interface ExtractFrameOptions extends WithOutput { input: string; timestamp: number; format: 'png' | 'jpg' }
export interface ExtractAudioOptions extends WithOutput { input: string; format: 'mp3' | 'wav' | 'm4a'; bitrate?: 128 | 192 | 320 }
export interface RemoveAudioOptions extends WithOutput { input: string }
export interface ReplaceAudioOptions extends WithOutput {
  input: string;
  audioInput: string;
  keepOriginalAudio: boolean;
  musicVolume: number; // 0–1
}

// --- stage 3b ---
export type VideoFormat = 'mp4' | 'mov' | 'avi' | 'mkv' | 'webm';
export interface ConvertVideoOptions extends WithOutput { input: string; format: VideoFormat }
export interface ConvertAudioOptions extends WithOutput { input: string; format: 'mp3' | 'wav' | 'm4a'; bitrate?: '128' | '192' | '320' }
export interface CompressOptions extends WithOutput { input: string; quality: 'high' | 'medium' | 'low' }
export interface ResolutionOptions extends WithOutput { input: string; resolution: '1080' | '720' | '480' | '360'; keepAspect: boolean }
export interface SpeedOptions extends WithOutput { input: string; speed: number; changeAudio?: boolean }
export interface RotateOptions extends WithOutput { input: string; degrees: 90 | 180 | 270 }
export interface FlipOptions extends WithOutput { input: string; direction: 'horizontal' | 'vertical' }
export interface CropOptions extends WithOutput { input: string; x: number; y: number; width: number; height: number }

// --- stage 4: subtitles (mirrors electron/services/whisper.ts) ---
export type WhisperModel = 'tiny' | 'base' | 'small' | 'medium' | 'large';
export type SubLanguage = 'he' | 'ar' | 'en' | 'auto';
export type SubFormat = 'srt' | 'vtt' | 'txt';

export interface ModelList {
  installed: WhisperModel[];
  available: WhisperModel[];
  /** Approximate download size in MB */
  sizes: Record<WhisperModel, number>;
}
export interface ModelProgress {
  jobId: string;
  model: WhisperModel;
  percent: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  speed: number | null; // bytes/sec
}
export interface ModelDone {
  jobId: string;
  model: WhisperModel;
  path: string;
}
export interface ModelError {
  jobId: string;
  model: WhisperModel;
  error: string;
  detail?: string;
  cancelled?: boolean;
}

export interface TranscribeOptions extends WithOutput {
  input: string;
  model: WhisperModel;
  language: SubLanguage;
  /** Translate to English (the only target whisper supports); ignored when language is 'en' */
  translate: boolean;
  format: SubFormat;
  /** Write the result to a temp folder instead of outputDir (tab 1: the user saves after editing) */
  scratch?: boolean;
}

export interface SubtitleStyle {
  fontSize: number; // 16–48, in libass units (288-px-high canvas)
  fontColor: string; // '#RRGGBB'
  bgColor: string; // '#RRGGBB'
  /** 0–1, default 0.6 */
  bgOpacity?: number;
  transparentBg?: boolean;
  position: 'top' | 'middle' | 'bottom';
  fontName: string;
  bold?: boolean;
}
export interface BurnSubtitlesOptions extends WithOutput {
  video: string;
  srt: string;
  style: SubtitleStyle;
}

export type JobStart = Promise<Result<{ jobId: string }>>;
export type FileKind = 'video' | 'audio' | 'media' | 'subtitles';

type Unsubscribe = () => void;

/** Mirrors the API exposed in electron/preload.ts. */
export interface TapuzAPI {
  // Stage 2 — downloads
  fetchVideoInfo: (url: string) => Promise<Result<{ info: VideoInfo }>>;
  download: (opts: DownloadOptions) => Promise<Result<{ downloadId: string }>>;
  cancelDownload: (downloadId: string) => Promise<{ ok: boolean }>;
  onDownloadProgress: (cb: (e: DownloadProgress) => void) => Unsubscribe;
  onDownloadDone: (cb: (e: DownloadDone) => void) => Unsubscribe;
  onDownloadError: (cb: (e: DownloadError) => void) => Unsubscribe;
  onDownloadLog: (cb: (e: { line: string }) => void) => Unsubscribe;

  // Stage 3a — ffmpeg jobs
  trim: (opts: TrimOptions) => JobStart;
  splitEqual: (opts: SplitOptions) => JobStart;
  deleteMiddle: (opts: DeleteMiddleOptions) => JobStart;
  mergeVideos: (opts: MergeOptions) => JobStart;
  extractFrame: (opts: ExtractFrameOptions) => JobStart;
  extractAudio: (opts: ExtractAudioOptions) => JobStart;
  removeAudio: (opts: RemoveAudioOptions) => JobStart;
  replaceAudio: (opts: ReplaceAudioOptions) => JobStart;
  // Stage 3b — convert & effects
  convertVideoFormat: (opts: ConvertVideoOptions) => JobStart;
  convertAudioFormat: (opts: ConvertAudioOptions) => JobStart;
  compressVideo: (opts: CompressOptions) => JobStart;
  changeResolution: (opts: ResolutionOptions) => JobStart;
  changeSpeed: (opts: SpeedOptions) => JobStart;
  rotateVideo: (opts: RotateOptions) => JobStart;
  flipVideo: (opts: FlipOptions) => JobStart;
  cropVideo: (opts: CropOptions) => JobStart;
  cancelJob: (jobId: string) => Promise<{ ok: boolean }>;
  onJobProgress: (cb: (e: JobProgress) => void) => Unsubscribe;
  onJobDone: (cb: (e: JobDone) => void) => Unsubscribe;
  onJobError: (cb: (e: JobError) => void) => Unsubscribe;
  onJobLog: (cb: (e: { jobId: string; line: string }) => void) => Unsubscribe;
  probe: (path: string) => Promise<Result<{ info: MediaInfo }>>;

  // Files & folders — dialogs resolve to '' / [] when cancelled
  selectFile: (kind?: FileKind) => Promise<string>;
  selectFiles: (kind?: FileKind) => Promise<string[]>;
  selectOutputDir: (current?: string) => Promise<string>;
  getDefaultOutputDir: () => Promise<string>;
  showInFolder: (path: string) => Promise<{ ok: boolean }>;
  openFile: (path: string) => Promise<{ ok: boolean; error?: string }>;
  getPathForFile: (file: File) => string;
  mediaUrl: (path: string) => string;

  // Stage 4 — subtitles (whisper.cpp)
  listModels: () => Promise<ModelList>;
  downloadModel: (model: WhisperModel) => Promise<Result<{ jobId: string }>>;
  cancelModelDownload: (jobId: string) => Promise<{ ok: boolean }>;
  deleteModel: (model: WhisperModel) => Promise<Result<object>>;
  onModelProgress: (cb: (e: ModelProgress) => void) => Unsubscribe;
  onModelDone: (cb: (e: ModelDone) => void) => Unsubscribe;
  onModelError: (cb: (e: ModelError) => void) => Unsubscribe;
  /** Emits transcribe:* events (same payloads as ffmpeg jobs; done.outputPath = the subtitle file) */
  transcribe: (opts: TranscribeOptions) => JobStart;
  onTranscribeProgress: (cb: (e: JobProgress) => void) => Unsubscribe;
  onTranscribeDone: (cb: (e: JobDone) => void) => Unsubscribe;
  onTranscribeError: (cb: (e: JobError) => void) => Unsubscribe;
  onTranscribeLog: (cb: (e: { jobId: string; line: string }) => void) => Unsubscribe;
  /** Regular ffmpeg job — emits ffmpeg:* events */
  burnSubtitles: (opts: BurnSubtitlesOptions) => JobStart;
  readTextFile: (path: string) => Promise<Result<{ content: string }>>;
  writeTextFile: (path: string, content: string) => Promise<Result<object>>;
  saveSubtitleTemp: (content: string, source: string) => Promise<Result<{ path: string }>>;
  /** path is null when the user cancelled the dialog */
  saveSubtitleAs: (content: string, source: string) => Promise<Result<{ path: string | null }>>;
}

declare global {
  interface Window {
    tapuz: TapuzAPI;
  }
}
