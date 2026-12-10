import { app, net } from 'electron';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { probe, startJob, type JobSink } from './ffmpeg';
import { asOpts, ENC_AUDIO, ENC_VIDEO, MP4_FLAGS, requireAudio, requireDuration, requireFile, requireVideo, resolveOutDir, stem } from './opsCommon';
import { BIN_DIR, binPath, hasBin } from './paths';
import { quoteArg, uniquePath, UserError } from './util';

/**
 * Stage 4 — automatic subtitles with a local whisper.cpp (bin/whisper.exe = whisper-cli.exe).
 *   • model management: list / download (from Hugging Face) / delete ggml models
 *   • transcribe: media → 16 kHz mono WAV (ffmpeg) → whisper → .srt/.vtt/.txt
 *   • burnSubtitles: hard-code an SRT into a video with ffmpeg's libass `subtitles` filter
 */

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export const MODELS = ['tiny', 'base', 'small', 'medium', 'large'] as const;
export type ModelName = (typeof MODELS)[number];

/** ggml file per model. "large" is large-v3 — the best multilingual model (Hebrew/Arabic). */
const MODEL_FILES: Record<ModelName, string> = {
  tiny: 'ggml-tiny.bin',
  base: 'ggml-base.bin',
  small: 'ggml-small.bin',
  medium: 'ggml-medium.bin',
  large: 'ggml-large-v3.bin',
};

/** Approximate download size in MB (shown before downloading). */
export const MODEL_SIZES_MB: Record<ModelName, number> = { tiny: 75, base: 142, small: 466, medium: 1500, large: 3100 };

const MODEL_URL = (m: ModelName) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_FILES[m]}`;

/**
 * Where models live. Dev: <project>/bin/models. Packaged: Program Files is read-only for
 * normal users, so downloads go to %APPDATA%\tapuz-models; models bundled in resources/bin/models
 * are still found. The folder name is ASCII on purpose: whisper.cpp opens the model with the ANSI
 * code page, so userData ("%APPDATA%\תפוז") would break on a non-Hebrew Windows.
 */
const BUNDLED_MODELS_DIR = path.join(BIN_DIR, 'models');
const MODELS_DIR = app.isPackaged ? path.join(app.getPath('appData'), 'tapuz-models') : BUNDLED_MODELS_DIR;

/**
 * First packaged run: copy the models shipped with the installer (resources/bin/models) into the
 * writable %APPDATA%\tapuz-models. The install folder contains "תפוז", which whisper.cpp (ANSI
 * argv) can't open on a non-Hebrew Windows; the copy has an ASCII path. Until the copy finishes
 * (≈1 s) modelPath() falls back to the bundled file. Copies to "<file>.part" and renames, so a
 * crash mid-copy never leaves a truncated "installed" model.
 */
export async function ensureBundledModels(): Promise<void> {
  if (!app.isPackaged || MODELS_DIR === BUNDLED_MODELS_DIR) return;
  let files: string[];
  try {
    files = fs.readdirSync(BUNDLED_MODELS_DIR).filter((f) => f.endsWith('.bin'));
  } catch {
    return; // installer shipped without models
  }
  for (const f of files) {
    const dest = path.join(MODELS_DIR, f);
    if (fs.existsSync(dest)) continue;
    try {
      await fs.promises.mkdir(MODELS_DIR, { recursive: true });
      await fs.promises.copyFile(path.join(BUNDLED_MODELS_DIR, f), `${dest}.part`);
      await fs.promises.rename(`${dest}.part`, dest);
    } catch (e) {
      console.error(`[tapuz] copying bundled model ${f} failed:`, e);
      fs.promises.rm(`${dest}.part`, { force: true }).catch(() => {});
    }
  }
}

function modelPath(m: ModelName): string | null {
  for (const dir of new Set([MODELS_DIR, BUNDLED_MODELS_DIR])) {
    const p = path.join(dir, MODEL_FILES[m]);
    try {
      if (fs.statSync(p).size > 1024 * 1024) return p;
    } catch {
      /* not here */
    }
  }
  return null;
}

const asModel = (v: unknown): ModelName => {
  if (!MODELS.includes(v as ModelName)) throw new UserError('מודל לא מוכר');
  return v as ModelName;
};

export function listModels(): { installed: ModelName[]; available: ModelName[]; sizes: Record<ModelName, number> } {
  return { installed: MODELS.filter((m) => modelPath(m)), available: [...MODELS], sizes: MODEL_SIZES_MB };
}

export interface ModelProgress {
  jobId: string;
  model: ModelName;
  percent: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  speed: number | null; // bytes/sec
}
export interface ModelSink {
  progress(e: ModelProgress): void;
  done(e: { jobId: string; model: ModelName; path: string }): void;
  error(e: { jobId: string; model: ModelName; error: string; detail?: string; cancelled?: boolean }): void;
}

const modelDownloads = new Map<string, { model: ModelName; abort: AbortController }>();

/** Streams the model to "<file>.part" and renames it when complete, so a half file is never "installed". */
export function downloadModel(raw: unknown, sink: ModelSink): string {
  const model = asModel(raw);
  if ([...modelDownloads.values()].some((d) => d.model === model)) throw new UserError('המודל הזה כבר בהורדה');
  if (modelPath(model)) throw new UserError('המודל כבר מותקן');

  const jobId = randomUUID();
  const abort = new AbortController();
  modelDownloads.set(jobId, { model, abort });
  const final = path.join(MODELS_DIR, MODEL_FILES[model]);
  const part = `${final}.part`;

  setImmediate(async () => {
    try {
      fs.mkdirSync(MODELS_DIR, { recursive: true });
      const res = await net.fetch(MODEL_URL(model), { signal: abort.signal });
      if (!res.ok || !res.body) throw new UserError(`השרת החזיר שגיאה (${res.status})`);
      const total = Number(res.headers.get('content-length')) || null;

      let got = 0;
      let lastEmit = 0;
      let lastBytes = 0;
      let lastTime = Date.now();
      let speed: number | null = null;
      const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
      body.on('data', (chunk: Buffer) => {
        got += chunk.length;
        const now = Date.now();
        if (now - lastEmit < 250) return;
        const dt = (now - lastTime) / 1000;
        if (dt >= 1) {
          const inst = (got - lastBytes) / dt;
          speed = speed == null ? inst : speed * 0.6 + inst * 0.4;
          lastBytes = got;
          lastTime = now;
        }
        lastEmit = now;
        sink.progress({ jobId, model, percent: total ? (got / total) * 100 : null, downloadedBytes: got, totalBytes: total, speed });
      });
      await pipeline(body, fs.createWriteStream(part));
      if (total && got !== total) throw new UserError('ההורדה נקטעה — נסה שוב');
      fs.renameSync(part, final);
      sink.progress({ jobId, model, percent: 100, downloadedBytes: got, totalBytes: total, speed });
      sink.done({ jobId, model, path: final });
    } catch (e) {
      fs.rmSync(part, { force: true });
      if (abort.signal.aborted) sink.error({ jobId, model, error: 'ההורדה בוטלה', cancelled: true });
      else if (e instanceof UserError) sink.error({ jobId, model, error: e.message, detail: e.detail });
      else sink.error({ jobId, model, error: 'הורדת המודל נכשלה — בדוק את החיבור לאינטרנט', detail: String(e) });
    } finally {
      modelDownloads.delete(jobId);
    }
  });

  return jobId;
}

export function cancelModelDownload(jobId: unknown): boolean {
  const d = typeof jobId === 'string' ? modelDownloads.get(jobId) : undefined;
  d?.abort.abort();
  return !!d;
}

export function cancelAllModelDownloads(): void {
  for (const d of modelDownloads.values()) d.abort.abort();
}

export function deleteModel(raw: unknown): void {
  const model = asModel(raw);
  // Only from the writable folder — never touch models bundled with the installer
  const p = path.join(MODELS_DIR, MODEL_FILES[model]);
  if (!fs.existsSync(p)) throw new UserError('המודל לא נמצא');
  try {
    fs.rmSync(p, { force: true });
  } catch (e) {
    throw new UserError('לא ניתן למחוק את המודל — ייתכן שתמלול משתמש בו כרגע', String(e));
  }
}

// ---------------------------------------------------------------------------
// Transcribe
// ---------------------------------------------------------------------------

export const LANGUAGES = ['he', 'ar', 'en', 'auto'] as const;
export const SUB_FORMATS = ['srt', 'vtt', 'txt'] as const;
type SubFormat = (typeof SUB_FORMATS)[number];

const WHISPER_ERRORS: [RegExp, string][] = [
  [/failed to (load|initialize) (whisper )?(model|context)|invalid model|bad magic/i, 'קובץ המודל פגום — מחק אותו והורד מחדש'],
  [/failed to (open|read).*(audio|file)|failed to read audio/i, 'לא ניתן לקרוא את קובץ האודיו'],
  [/not enough memory|bad_alloc|failed to allocate/i, 'אין מספיק זיכרון למודל הזה — נסה מודל קטן יותר'],
];

/** "[00:01:23.000 --> 00:01:25.000]" → 85 (end of the segment) */
const segmentEnd = (line: string): number | null => {
  const m = /-->\s*(\d+):(\d+):(\d+(?:\.\d+)?)\]/.exec(line);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

/** One subtitle line; the renderer's splitLongCues() uses the same limit. */
const MAX_LINE_CHARS = 42;

/**
 * Temp folder for subtitles that aren't saved by the user yet (tab 1 results, burn-in hand-off).
 * One fresh sub-folder per use, so each file can keep the video's own name.
 */
const SCRATCH_ROOT = path.join(os.tmpdir(), 'tapuz-subtitles');
function scratchDir(): string {
  const dir = path.join(SCRATCH_ROOT, randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Startup: drop scratch folders older than a day (a second running instance may still use newer ones). */
export function cleanScratch(): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(SCRATCH_ROOT);
  } catch {
    return;
  }
  const cutoff = Date.now() - 24 * 3600 * 1000;
  for (const name of entries) {
    const p = path.join(SCRATCH_ROOT, name);
    try {
      if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, { recursive: true, force: true });
    } catch {
      /* in use or already gone */
    }
  }
}

export function transcribe(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'הקובץ');
  const model = asModel(o.model);
  const language = o.language;
  if (!LANGUAGES.includes(language as (typeof LANGUAGES)[number])) throw new UserError('שפה לא נתמכת');
  const format = o.format as SubFormat;
  if (!SUB_FORMATS.includes(format)) throw new UserError('פורמט פלט לא חוקי');
  // whisper can only translate *into* English
  const translate = o.translate === true && language !== 'en';
  if (!hasBin('whisper.exe')) throw new UserError('הקובץ whisper.exe לא נמצא בתיקיית bin — ראה bin/README.md');
  const mPath = modelPath(model);
  if (!mPath) throw new UserError(`המודל ${model} אינו מותקן — הורד אותו קודם`);
  // scratch: the "create subtitles" tab edits the result before the user saves it anywhere
  const dir = o.scratch === true ? scratchDir() : resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireAudio(info);
    const duration = requireDuration(info);

    // 1. whisper.cpp wants 16 kHz mono PCM — and can't read MP4/M4A at all
    const wav = ctx.temp(path.join(os.tmpdir(), `tapuz-whisper-${ctx.jobId}.wav`));
    ctx.log('▶ שלב 1: חילוץ אודיו (16kHz מונו)');
    await ctx.run(['-i', input, '-map', '0:a:0', '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], {
      duration,
      range: [0, 3],
    });

    // 2. whisper
    // whisper.cpp opens its output with the ANSI code page (e.g. 1255 on a Hebrew Windows), so any
    // character outside it — Arabic on a Hebrew system, Hebrew on an Arabic one — becomes '?' and the
    // write fails. Let it write to an ASCII-only temp name; Node (Unicode-aware) moves it into place.
    const tempBase = path.join(os.tmpdir(), `tapuz-whisper-out-${randomUUID()}`);
    const tempOut = ctx.temp(`${tempBase}.${format}`); // whisper appends the extension itself
    const threads = Math.max(1, Math.min(8, os.availableParallelism?.() ?? os.cpus().length));
    // spawn() passes each argument intact (Node quotes paths with spaces for Windows itself),
    // so paths must NOT be wrapped in extra "…" here — that would make the quotes part of the name.
    const args = [
      '-m', mPath,
      '-l', String(language),
      '-t', String(threads),
      '-f', wav,
      `--output-${format}`,
      '--output-file', tempBase,
      '--print-progress',
      // Short segments (≤42 characters, counted per character — Hebrew/Arabic too), cut only
      // between words: without --split-on-word whisper splits on tokens, i.e. mid-word.
      '--max-len', String(MAX_LINE_CHARS),
      '--split-on-word',
      ...(translate ? ['--translate'] : []),
    ];
    ctx.log(`▶ שלב 2: תמלול (מודל ${model})`);
    ctx.log(`> whisper ${args.map(quoteArg).join(' ')}`);

    const started = Date.now();
    let percent = 3;
    const report = (pct: number, audioTime: number | null) => {
      const p = 3 + (Math.min(100, pct) * 97) / 100;
      if (p <= percent) return;
      percent = p;
      const elapsed = (Date.now() - started) / 1000;
      const done = (p - 3) / 97;
      ctx.progress({
        percent: p,
        time: audioTime ?? duration * done,
        speed: elapsed > 2 && done > 0 ? (duration * done) / elapsed : null,
        // Before ~3% the estimate swings wildly — leave it blank until it settles
        eta: done > 0.03 ? (elapsed / done) * (1 - done) : null,
      });
    };
    ctx.progress({ percent: 3 });

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(binPath('whisper.exe'), args, { windowsHide: true, cwd: BIN_DIR });
      try {
        ctx.attach(proc);
      } catch (e) {
        return reject(e);
      }
      const tail: string[] = [];
      let detected: string | null = null;
      const onLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;
        const end = segmentEnd(line);
        if (end != null) {
          report((end / duration) * 100, end);
          ctx.log(line);
          return;
        }
        const pp = /progress\s*=\s*(\d+)%/.exec(line);
        if (pp) return report(Number(pp[1]), null);
        const lang = /auto-detected language:\s*(\w+)/.exec(line);
        if (lang) detected = lang[1];
        // Skip whisper's long model-loading chatter; keep anything useful
        if (/^(whisper_|ggml_|load_backend|system_info)/.test(line) && !/error|fail/i.test(line)) return;
        tail.push(line);
        if (tail.length > 40) tail.shift();
        ctx.log(line);
      };
      readline.createInterface({ input: proc.stdout }).on('line', onLine);
      readline.createInterface({ input: proc.stderr }).on('line', onLine);
      proc.on('error', (e) => reject(new UserError('לא ניתן להפעיל את whisper', e.message)));
      proc.on('close', (code) => {
        ctx.detach();
        if (detected) ctx.log(`שפה שזוהתה: ${detected}`);
        if (code === 0) return resolve();
        const text = tail.join('\n');
        const hit = WHISPER_ERRORS.find(([re]) => re.test(text));
        reject(new UserError(hit ? hit[1] : 'התמלול נכשל — פרטים בלוג', tail.at(-1) ?? `whisper exit code ${code}`));
      });
    });

    if (!fs.existsSync(tempOut)) {
      throw new UserError('whisper לא יצר קובץ כתוביות — פרטים בלוג');
    }
    if (fs.statSync(tempOut).size === 0) {
      throw new UserError('לא זוהה דיבור בקובץ — נסה לבחור את השפה ידנית או מודל גדול יותר');
    }

    // 3. Move into the requested folder (temp file is removed by ctx.temp either way)
    const suffix = translate ? '.en' : '';
    const out = ctx.output(uniquePath(dir, stem(input) + suffix, `.${format}`));
    try {
      fs.renameSync(tempOut, out);
    } catch {
      // Different drive (EXDEV) or a locked file — fall back to copy; temp cleanup deletes the source
      try {
        fs.copyFileSync(tempOut, out);
      } catch (e) {
        throw new UserError('לא ניתן לשמור את קובץ הכתוביות בתיקיית הפלט', String(e));
      }
    }
    ctx.log(`✓ נשמר: ${out}`);
    const small = model === 'tiny' || model === 'base';
    const warning =
      translate && small
        ? 'תרגום במודלים Tiny ו-Base לעיתים קרובות לא מדויק ואף ממציא משפטים. לתרגום אמין מומלץ מודל Small ומעלה.'
        : language === 'auto' && small
          ? 'זיהוי שפה אוטומטי במודלים קטנים לא תמיד מדויק בעברית ובערבית. אם התוצאה שגויה, בחר את השפה ידנית.'
          : undefined;
    return { outputPath: out, files: [out], warning };
  });
}

// ---------------------------------------------------------------------------
// Burn subtitles
// ---------------------------------------------------------------------------

/** '#RRGGBB' + opacity (0–1) → ASS '&HAABBGGRR' (ASS alpha: 00 = opaque, FF = invisible) */
function assColor(hex: unknown, opacity = 1, fallback = '#FFFFFF'): string {
  const h = typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback;
  const alpha = Math.round((1 - Math.min(1, Math.max(0, opacity))) * 255);
  const hx = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
  return `&H${hx(alpha)}${h.slice(5, 7)}${h.slice(3, 5)}${h.slice(1, 3)}`.toUpperCase();
}

/**
 * force_style takes the *legacy SSA* alignment codes, not the ASS numpad ones (verified with this
 * ffmpeg/libass build: numpad 8 lands mid-screen, 5 top-left): 2 = bottom, 6 = top, 10 = middle (centered).
 */
const ALIGN = { top: 6, middle: 10, bottom: 2 } as const;
const FONT_RE = /^[\p{L}\p{N} _-]{1,64}$/u;

/**
 * Also used by the renderer preview (mirrored in src/lib/subtitles.ts): libass renders SRT on a
 * 288-pixel-high canvas, so FontSize/MarginV/Outline are in those units and scale with the video.
 */
export function forceStyle(raw: unknown): string {
  const s = asOpts(raw);
  const size = typeof s.fontSize === 'number' ? Math.round(Math.min(48, Math.max(16, s.fontSize))) : 24;
  const pos = (['top', 'middle', 'bottom'] as const).find((p) => p === s.position) ?? 'bottom';
  const font = typeof s.fontName === 'string' && FONT_RE.test(s.fontName) ? s.fontName : 'Heebo';
  const bgOpacity = typeof s.bgOpacity === 'number' ? s.bgOpacity : 0.6;
  const boxed = s.transparentBg !== true && bgOpacity > 0;
  const bg = assColor(s.bgColor, boxed ? bgOpacity : 1, '#000000');
  return [
    `FontName=${font}`,
    `FontSize=${size}`,
    `PrimaryColour=${assColor(s.fontColor)}`,
    `Bold=${s.bold === true ? 1 : 0}`,
    // BorderStyle=3 draws an opaque box (in libass the box uses OutlineColour);
    // without a box, a thin black outline keeps white text readable on bright video.
    ...(boxed
      ? ['BorderStyle=3', `OutlineColour=${bg}`, `BackColour=${bg}`, 'Outline=2']
      : ['BorderStyle=1', 'OutlineColour=&H00000000', 'Outline=1.5']),
    'Shadow=0',
    `Alignment=${ALIGN[pos]}`,
    'MarginV=20',
    // Auto-detect the paragraph direction per line. Without it libass lays Hebrew/Arabic out in an
    // LTR paragraph and trailing punctuation lands on the wrong side ("שלום." → ".שלום" visually).
    'Encoding=-1',
  ].join(',');
}

/** bin/fonts in dev, resources/bin/fonts when packaged (BIN_DIR handles both). */
const FONTS_DIR = path.join(BIN_DIR, 'fonts');
function listFonts(): string[] {
  try {
    return fs.readdirSync(FONTS_DIR).filter((f) => /\.(ttf|otf)$/i.test(f));
  } catch {
    return []; // no bundled fonts → libass falls back to a system font
  }
}

export function burnSubtitles(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const video = requireFile(o.video, 'קובץ הווידאו');
  const srt = requireFile(o.srt, 'קובץ הכתוביות');
  if (!/\.(srt|vtt|ass)$/i.test(srt)) throw new UserError('קובץ הכתוביות חייב להיות SRT, VTT או ASS');
  const dir = resolveOutDir(o.outputDir, video);
  const style = forceStyle(o.style);

  return startJob(sink, async (ctx) => {
    const info = await probe(video);
    requireVideo(info);
    // The filter-graph escaping for Windows paths (C\:\\…, quotes, Hebrew) is fragile — copy the
    // subtitles to a temp folder and reference them by a plain relative name via the cwd instead.
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tapuz-burn-'));
    const ext = path.extname(srt).toLowerCase();
    fs.copyFileSync(srt, path.join(work, `subs${ext}`));
    // Heebo (the app's font) isn't installed in Windows — hand libass the bundled TTFs through
    // fontsdir. Copied next to the subtitles for the same reason: a plain relative path, no escaping.
    const fontsDir = path.join(work, 'fonts');
    fs.mkdirSync(fontsDir);
    for (const f of listFonts()) fs.copyFileSync(path.join(FONTS_DIR, f), path.join(fontsDir, f));

    const out = ctx.output(uniquePath(dir, `${stem(video)} (כתוביות)`, '.mp4'));
    const keepAudio = info.hasAudio
      ? ['-map', '0:a:0', ...(['aac', 'mp3'].includes(info.acodec ?? '') ? ['-c:a', 'copy'] : ENC_AUDIO)]
      : [];
    try {
      await ctx.run(
        ['-i', video, '-map', '0:v:0', '-vf', `subtitles=subs${ext}:fontsdir=fonts:force_style='${style}'`, ...ENC_VIDEO, ...keepAudio, ...MP4_FLAGS, out],
        { duration: info.duration, cwd: work },
      );
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
    return { outputPath: out, files: [out] };
  });
}

// ---------------------------------------------------------------------------
// Subtitle text files (editor in the renderer)
// ---------------------------------------------------------------------------

const TEXT_EXT = /\.(srt|vtt|txt|ass)$/i;
const MAX_TEXT = 5 * 1024 * 1024;

function requireTextPath(p: unknown): string {
  if (typeof p !== 'string' || !path.isAbsolute(p) || !TEXT_EXT.test(p)) throw new UserError('קובץ כתוביות לא חוקי');
  return p;
}

export function readSubtitleFile(p: unknown): string {
  const file = requireTextPath(p);
  if (!fs.existsSync(file)) throw new UserError('הקובץ לא נמצא');
  if (fs.statSync(file).size > MAX_TEXT) throw new UserError('הקובץ גדול מדי לעריכה');
  return fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
}

function requireContent(content: unknown): string {
  if (typeof content !== 'string' || content.length > MAX_TEXT) throw new UserError('תוכן לא חוקי');
  return content;
}

/** Edited subtitles → "<temp>/<uuid>/<video name>.srt" (for the burn-in tab). Returns the path. */
export function writeScratchSubtitle(content: unknown, source: unknown): string {
  const text = requireContent(content);
  const name = typeof source === 'string' && source ? stem(source) : 'subtitles';
  const file = path.join(scratchDir(), `${name}.srt`);
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

/** "Download SRT": UTF-8 with BOM and CRLF line ends — what Windows players and editors expect. */
export function writeSrtExport(file: string, content: unknown): void {
  const text = requireContent(content).replace(/\r?\n/g, '\r\n');
  try {
    fs.writeFileSync(file, `\uFEFF${text}`, 'utf8');
  } catch (e) {
    throw new UserError('לא ניתן לשמור את הקובץ', String(e));
  }
}

export function writeSubtitleFile(p: unknown, content: unknown): void {
  const file = requireTextPath(p);
  if (typeof content !== 'string' || content.length > MAX_TEXT) throw new UserError('תוכן לא חוקי');
  if (!fs.existsSync(path.dirname(file))) throw new UserError('התיקייה לא נמצאה');
  try {
    fs.writeFileSync(file, content, 'utf8'); // UTF-8 without BOM, like whisper's own output
  } catch (e) {
    throw new UserError('לא ניתן לשמור את הקובץ', String(e));
  }
}
