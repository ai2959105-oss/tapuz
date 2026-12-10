import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';
import { binPath, hasBin } from './paths';
import { killTree, quoteArg, UserError } from './util';

// ---------------------------------------------------------------------------
// Types (mirrored for the renderer in src/vite-env.d.ts)
// ---------------------------------------------------------------------------

export interface MediaInfo {
  path: string;
  duration: number; // seconds, 0 when unknown
  size: number; // bytes
  hasVideo: boolean;
  hasAudio: boolean;
  /** Displayed size — already swapped for phone videos with 90°/270° rotation metadata */
  width: number | null;
  height: number | null;
  /** Rotation metadata in degrees (0/90/180/270); ffmpeg applies it automatically when decoding */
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
  time: number; // seconds of output processed
  speed: number | null; // × realtime
  eta: number | null; // seconds
  bitrate: string | null;
  step: number | null; // 1-based, for multi-step jobs (split)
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

export interface JobSink {
  progress(e: JobProgress): void;
  log(e: { jobId: string; line: string }): void;
  done(e: JobDone): void;
  error(e: JobError): void;
}

// ---------------------------------------------------------------------------
// ffprobe
// ---------------------------------------------------------------------------

function ensureBin(name: 'ffmpeg.exe' | 'ffprobe.exe'): void {
  if (!hasBin(name)) throw new UserError(`הקובץ ${name} לא נמצא בתיקיית bin — ראה bin/README.md`);
}

function parseRate(r: unknown): number | null {
  if (typeof r !== 'string') return null;
  const [n, d] = r.split('/').map(Number);
  const v = d ? n / d : n;
  return Number.isFinite(v) && v > 0 ? Math.round(v * 1000) / 1000 : null;
}

const toNum = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Reads duration, streams and codecs via ffprobe (JSON output). */
export function probe(input: string): Promise<MediaInfo> {
  ensureBin('ffprobe.exe');
  const args = ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', input];

  return new Promise((resolve, reject) => {
    const proc = spawn(binPath('ffprobe.exe'), args, { windowsHide: true });
    const out: Buffer[] = [];
    let err = '';
    proc.stdout.on('data', (c: Buffer) => out.push(c));
    proc.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
    proc.on('error', (e) => reject(new UserError('לא ניתן להפעיל את ffprobe', e.message)));
    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new UserError('לא ניתן לקרוא את הקובץ — ייתכן שהוא פגום או בפורמט שאינו נתמך', err.trim()));
      }
      try {
        /* eslint-disable @typescript-eslint/no-explicit-any */
        const j = JSON.parse(Buffer.concat(out).toString('utf8'));
        const streams: any[] = j.streams ?? [];
        // Cover art in MP3/M4A shows up as a video stream — ignore it.
        const v = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
        const a = streams.find((s) => s.codec_type === 'audio');
        /* eslint-enable @typescript-eslint/no-explicit-any */
        const duration = toNum(j.format?.duration) ?? toNum(v?.duration) ?? toNum(a?.duration) ?? 0;
        // Phones store portrait video as landscape + a rotation flag (display matrix or legacy tag)
        const rawRotation =
          toNum(v?.side_data_list?.find((d: { rotation?: unknown }) => d.rotation != null)?.rotation) ??
          toNum(v?.tags?.rotate) ??
          0;
        const rotation = ((Math.round(rawRotation / 90) * 90) % 360 + 360) % 360;
        const swap = rotation === 90 || rotation === 270;
        const w = toNum(v?.width);
        const h = toNum(v?.height);
        resolve({
          path: input,
          duration,
          size: toNum(j.format?.size) ?? 0,
          hasVideo: !!v,
          hasAudio: !!a,
          width: swap ? h : w,
          height: swap ? w : h,
          rotation,
          fps: parseRate(v?.avg_frame_rate) ?? parseRate(v?.r_frame_rate),
          vcodec: v?.codec_name ?? null,
          acodec: a?.codec_name ?? null,
          pixFmt: v?.pix_fmt ?? null,
          sampleRate: toNum(a?.sample_rate),
          channels: toNum(a?.channels),
        });
      } catch (e) {
        reject(new UserError('לא ניתן לקרוא את פרטי הקובץ', String(e)));
      }
    });
  });
}

// ---------------------------------------------------------------------------
// runFfmpeg
// ---------------------------------------------------------------------------

export interface FfmpegProgress {
  time: number;
  speed: number | null;
  bitrate: string | null;
  percent: number | null;
  eta: number | null;
}

const parseClock = (s: string): number | null => {
  const m = /^(-?)(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(s);
  if (!m) return null;
  const v = Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
  return m[1] ? 0 : v;
};

const ERROR_MAP: [RegExp, string][] = [
  [/No such file or directory/i, 'הקובץ לא נמצא'],
  [/Permission denied/i, 'אין הרשאה לכתוב לתיקיית הפלט'],
  [/No space left/i, 'אין מספיק מקום פנוי בדיסק'],
  [/matches no streams|does not contain any stream|Output file .* does not contain/i, 'לקובץ חסר ערוץ וידאו או שמע הדרוש לפעולה'],
  [/Invalid data found|moov atom not found|could not find codec parameters|End of file/i, 'הקובץ פגום או בפורמט שאינו נתמך'],
  [/not currently supported in container|Could not write header|codec not currently supported/i, 'שילוב הפורמטים אינו נתמך בקובץ הפלט'],
];

function humanizeFfmpegError(tail: string[], code: number | null): UserError {
  const text = tail.join('\n');
  const hit = ERROR_MAP.find(([re]) => re.test(text));
  const detail =
    [...tail].reverse().find((l) => /error|invalid|failed|cannot|could not|no such/i.test(l)) ??
    tail.at(-1) ??
    `ffmpeg exit code ${code}`;
  return new UserError(hit ? hit[1] : 'הפעולה נכשלה — פרטים בלוג', detail);
}

/**
 * Runs bin/ffmpeg.exe. Progress is parsed from the stderr stats lines
 * ("frame=… size=… time=HH:MM:SS.ms bitrate=… speed=…x"), which ffmpeg ends with \r.
 */
export function runFfmpeg(
  args: string[],
  opts: {
    duration?: number | null;
    onProgress?: (p: FfmpegProgress) => void;
    onLog?: (line: string) => void;
    onSpawn?: (proc: ChildProcess) => void;
    /** Working directory — lets filters reference files by a plain relative name */
    cwd?: string;
  } = {},
): Promise<void> {
  ensureBin('ffmpeg.exe');
  const full = ['-hide_banner', '-nostdin', '-y', '-stats_period', '0.5', ...args];
  const duration = opts.duration && opts.duration > 0 ? opts.duration : null;

  return new Promise((resolve, reject) => {
    const proc = spawn(binPath('ffmpeg.exe'), full, { windowsHide: true, cwd: opts.cwd });
    opts.onSpawn?.(proc);
    opts.onLog?.(`> ffmpeg ${full.map(quoteArg).join(' ')}`);

    const tail: string[] = [];
    // readline splits on \n, \r\n and bare \r — so each stats refresh is its own line
    readline.createInterface({ input: proc.stderr }).on('line', (raw) => {
      const line = raw.trim();
      if (!line) return;
      if (/^(frame|size)=/.test(line)) {
        const time = parseClock(/time=\s*(\S+)/.exec(line)?.[1] ?? '');
        if (time == null) return;
        const speedRaw = /speed=\s*([\d.]+)x/.exec(line)?.[1];
        const speed = speedRaw ? Number(speedRaw) : null;
        const bitrate = /bitrate=\s*(\S+)/.exec(line)?.[1] ?? null;
        opts.onProgress?.({
          time,
          speed: speed && Number.isFinite(speed) ? speed : null,
          bitrate: bitrate && bitrate !== 'N/A' ? bitrate : null,
          percent: duration ? Math.min(100, (time / duration) * 100) : null,
          eta: duration && speed ? Math.max(0, (duration - time) / speed) : null,
        });
        return;
      }
      tail.push(line);
      if (tail.length > 40) tail.shift();
      opts.onLog?.(line);
    });
    proc.stdout.resume();

    proc.on('error', (e) => reject(new UserError('לא ניתן להפעיל את ffmpeg', e.message)));
    proc.on('close', (code) => (code === 0 ? resolve() : reject(humanizeFfmpegError(tail, code))));
  });
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

interface Job {
  proc: ChildProcess | null;
  cancelled: boolean;
  outputs: string[]; // deleted on failure/cancel
  temps: string[]; // always deleted at the end
}

const jobs = new Map<string, Job>();

export interface JobContext {
  jobId: string;
  log(line: string): void;
  /** Register an output file: deleted if the job fails or is cancelled. Returns the path. */
  output(p: string): string;
  /** Register a temp file: always deleted when the job ends. Returns the path. */
  temp(p: string): string;
  /**
   * Run one ffmpeg pass. `step`/`steps` scale progress for multi-pass jobs;
   * `range` maps this pass onto a slice of the bar instead, e.g. [0, 5] for a quick prep pass.
   */
  run(
    args: string[],
    o?: { duration?: number | null; step?: number; steps?: number; range?: [number, number]; cwd?: string },
  ): Promise<void>;
  /** Track a non-ffmpeg child process so cancelJob can kill it. Throws if already cancelled. */
  attach(proc: ChildProcess): void;
  detach(): void;
  /** Emit a progress event for work that isn't an ffmpeg pass. */
  progress(p: Partial<Omit<JobProgress, 'jobId'>>): void;
}

function removeFiles(files: string[], log?: (l: string) => void): void {
  for (const f of files) {
    try {
      if (fs.existsSync(f)) {
        fs.rmSync(f, { force: true, maxRetries: 3, retryDelay: 200 });
        log?.(`🗑 נמחק: ${f}`);
      }
    } catch (e) {
      log?.(`⚠ לא ניתן למחוק ${f}: ${String(e)}`);
    }
  }
}

/**
 * Starts an async job and returns its id immediately. `work` does the probing and
 * ffmpeg passes; progress/log/done/error are reported through `sink`.
 */
export function startJob(
  sink: JobSink,
  work: (ctx: JobContext) => Promise<{ outputPath: string; files: string[]; warning?: string }>,
): string {
  const jobId = randomUUID();
  const job: Job = { proc: null, cancelled: false, outputs: [], temps: [] };
  jobs.set(jobId, job);

  const log = (line: string) => sink.log({ jobId, line });
  const ctx: JobContext = {
    jobId,
    log,
    output: (p) => (job.outputs.push(p), p),
    temp: (p) => (job.temps.push(p), p),
    run: (args, o = {}) => {
      if (job.cancelled) return Promise.reject(new UserError('הפעולה בוטלה'));
      const steps = o.steps ?? 1;
      const step = o.step ?? 0;
      const scale = (pct: number) =>
        o.range ? o.range[0] + ((o.range[1] - o.range[0]) * pct) / 100 : ((step + pct / 100) / steps) * 100;
      return runFfmpeg(args, {
        duration: o.duration,
        cwd: o.cwd,
        onSpawn: (p) => (job.proc = p),
        onLog: log,
        onProgress: (p) =>
          sink.progress({
            jobId,
            ...p,
            percent: p.percent == null ? null : scale(p.percent),
            // A ranged prep pass is an implementation detail — don't show its speed/ETA
            ...(o.range ? { speed: null, eta: null } : {}),
            step: steps > 1 ? step + 1 : null,
            steps: steps > 1 ? steps : null,
          }),
      }).finally(() => (job.proc = null));
    },
    attach: (p) => {
      job.proc = p;
      if (job.cancelled) {
        killTree(p);
        throw new UserError('הפעולה בוטלה');
      }
    },
    detach: () => (job.proc = null),
    progress: (p) =>
      sink.progress({
        jobId,
        percent: null,
        time: 0,
        speed: null,
        eta: null,
        bitrate: null,
        step: null,
        steps: null,
        ...p,
      }),
  };

  // Deferred so the renderer receives the jobId before any event for it.
  setImmediate(async () => {
    try {
      const res = await work(ctx);
      if (job.cancelled) throw new UserError('הפעולה בוטלה');
      sink.done({ jobId, ...res });
    } catch (e) {
      removeFiles(job.outputs, log);
      if (job.cancelled) sink.error({ jobId, error: 'הפעולה בוטלה', cancelled: true });
      else if (e instanceof UserError) sink.error({ jobId, error: e.message, detail: e.detail });
      else sink.error({ jobId, error: 'שגיאה לא צפויה', detail: String(e) });
    } finally {
      removeFiles(job.temps);
      jobs.delete(jobId);
    }
  });

  return jobId;
}

export function cancelJob(jobId: unknown): boolean {
  const job = typeof jobId === 'string' ? jobs.get(jobId) : undefined;
  if (!job) return false;
  job.cancelled = true;
  if (job.proc) killTree(job.proc);
  return true;
}

export function cancelAllJobs(): void {
  for (const id of jobs.keys()) cancelJob(id);
}
