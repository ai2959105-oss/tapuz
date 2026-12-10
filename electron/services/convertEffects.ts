import fs from 'node:fs';
import { probe, startJob, type JobContext, type JobSink, type MediaInfo } from './ffmpeg';
import {
  asOpts,
  ENC_AUDIO,
  ENC_VIDEO,
  even,
  MP4_FLAGS,
  requireAudio,
  requireDuration,
  requireFile,
  requireVideo,
  resolveOutDir,
  stem,
} from './opsCommon';
import { uniquePath, UserError } from './util';

/**
 * ffmpeg operations for the Convert (המרה) and Effects (אפקטים) pages.
 * Same contract as operations.ts: sync validation → jobId, async work via startJob.
 */

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

/** Keep the first audio track: copy when MP4 can hold it as-is, otherwise AAC. */
const keepAudio = (info: MediaInfo): string[] =>
  info.hasAudio
    ? ['-map', '0:a:0', ...(['aac', 'mp3'].includes(info.acodec ?? '') ? ['-c:a', 'copy'] : ENC_AUDIO)]
    : [];

/** Run a single -vf filter over the video → H.264 MP4. */
async function filterVideo(
  ctx: JobContext,
  input: string,
  info: MediaInfo,
  vf: string,
  out: string,
  o: { audio?: string[]; duration?: number } = {},
): Promise<void> {
  await ctx.run(
    [
      '-i', input,
      '-map', '0:v:0',
      '-vf', vf,
      ...ENC_VIDEO,
      ...(o.audio ?? keepAudio(info)),
      ...MP4_FLAGS,
      out,
    ],
    { duration: o.duration ?? info.duration },
  );
}

const sizeOf = (p: string) => {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
};

// ---------------------------------------------------------------------------
// Convert page
// ---------------------------------------------------------------------------

export const VIDEO_FORMATS = ['mp4', 'mov', 'avi', 'mkv', 'webm'] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];

/**
 * Codec plan for a target container. Streams the container can hold as-is are copied
 * (fast, lossless); everything else is re-encoded to the container's standard codecs.
 */
export function videoFormatPlan(info: MediaInfo, format: VideoFormat): { args: string[]; copy: boolean } {
  const v = info.vcodec ?? '';
  const a = info.acodec ?? '';
  let video: string[];
  let audio: string[];
  let vCopy = false;
  let aCopy = !info.hasAudio;

  switch (format) {
    case 'mp4':
    case 'mov':
      vCopy = ['h264', 'hevc'].includes(v);
      aCopy = aCopy || ['aac', 'mp3'].includes(a);
      video = vCopy ? ['-c:v', 'copy', ...(v === 'hevc' ? ['-tag:v', 'hvc1'] : [])] : ENC_VIDEO;
      audio = aCopy ? ['-c:a', 'copy'] : ENC_AUDIO;
      return { args: ['-map', '0:v:0', '-map', '0:a:0?', ...video, ...audio, ...MP4_FLAGS], copy: vCopy && aCopy };
    case 'mkv':
      // Matroska holds practically any codec — always a straight copy
      return { args: ['-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy'], copy: true };
    case 'webm':
      vCopy = ['vp8', 'vp9', 'av1'].includes(v);
      aCopy = aCopy || ['opus', 'vorbis'].includes(a);
      video = vCopy
        ? ['-c:v', 'copy']
        : ['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-deadline', 'good', '-cpu-used', '5', '-row-mt', '1', '-pix_fmt', 'yuv420p'];
      audio = aCopy ? ['-c:a', 'copy'] : ['-c:a', 'libopus', '-b:a', '128k'];
      return { args: ['-map', '0:v:0', '-map', '0:a:0?', ...video, ...audio], copy: vCopy && aCopy };
    case 'avi':
      // Classic AVI: MPEG-4 Part 2 (Xvid) + MP3 — what old players expect
      vCopy = v === 'mpeg4';
      aCopy = aCopy || a === 'mp3';
      video = vCopy ? ['-c:v', 'copy'] : ['-c:v', 'libxvid', '-q:v', '4', '-pix_fmt', 'yuv420p'];
      audio = aCopy ? ['-c:a', 'copy'] : ['-c:a', 'libmp3lame', '-b:a', '192k'];
      return { args: ['-map', '0:v:0', '-map', '0:a:0?', ...video, ...audio], copy: vCopy && aCopy };
  }
}

export function convertVideoFormat(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const format = o.format as VideoFormat;
  if (!VIDEO_FORMATS.includes(format)) throw new UserError('פורמט יעד לא חוקי');
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const plan = videoFormatPlan(info, format);
    ctx.log(plan.copy ? 'העתקה ישירה של הזרמים — מהיר וללא איבוד איכות' : 'קידוד מחדש לפורמט היעד');
    const out = ctx.output(uniquePath(dir, stem(input), `.${format}`));
    await ctx.run(['-i', input, ...plan.args, out], { duration: info.duration });
    return { outputPath: out, files: [out] };
  });
}

const BITRATES = [128, 192, 320];

export function convertAudioFormat(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'הקובץ');
  const format = o.format;
  if (format !== 'mp3' && format !== 'wav' && format !== 'm4a') throw new UserError('פורמט אודיו לא חוקי');
  const bitrate = o.bitrate === undefined ? 192 : Number(o.bitrate);
  if (format !== 'wav' && !BITRATES.includes(bitrate)) throw new UserError('איכות לא חוקית');
  const dir = resolveOutDir(o.outputDir, input);

  const codec: Record<string, string[]> = {
    mp3: ['-c:a', 'libmp3lame', '-b:a', `${bitrate}k`],
    wav: ['-c:a', 'pcm_s16le'],
    m4a: ['-c:a', 'aac', '-b:a', `${bitrate}k`, ...MP4_FLAGS],
  };

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireAudio(info);
    if (info.hasVideo) ctx.log('קובץ וידאו — מחלץ את ערוץ השמע');
    const out = ctx.output(uniquePath(dir, stem(input), `.${format}`));
    await ctx.run(['-i', input, '-map', '0:a:0', '-vn', ...codec[format], out], { duration: info.duration });
    return { outputPath: out, files: [out] };
  });
}

const COMPRESSION = {
  high: { crf: 23, audio: '128k' },
  medium: { crf: 28, audio: '128k' },
  low: { crf: 32, audio: '96k' },
} as const;

export function compressVideo(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const level = COMPRESSION[o.quality as keyof typeof COMPRESSION];
  if (!level) throw new UserError('רמת דחיסה לא חוקית');
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const out = ctx.output(uniquePath(dir, `${stem(input)}_compressed`, '.mp4'));
    await ctx.run(
      [
        '-i', input,
        '-map', '0:v:0', '-map', '0:a:0?',
        // "medium" preset: noticeably smaller files than veryfast at the same CRF
        '-c:v', 'libx264', '-preset', 'medium', '-crf', String(level.crf), '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', level.audio,
        ...MP4_FLAGS,
        out,
      ],
      { duration: info.duration },
    );

    const before = sizeOf(input);
    const after = sizeOf(out);
    const saved = before > 0 ? Math.round((1 - after / before) * 100) : 0;
    ctx.log(`נפח: ${(before / 2 ** 20).toFixed(1)} MB → ${(after / 2 ** 20).toFixed(1)} MB (${saved >= 0 ? '-' : '+'}${Math.abs(saved)}%)`);
    return {
      outputPath: out,
      files: [out],
      warning:
        after >= before
          ? 'הקובץ המקורי כבר דחוס היטב — הקובץ החדש אינו קטן יותר. נסה רמת דחיסה "נמוכה", או השאר את המקור.'
          : undefined,
    };
  });
}

export function changeResolution(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const short = Number(o.resolution);
  if (![1080, 720, 480, 360].includes(short)) throw new UserError('רזולוציה לא חוקית');
  const keepAspect = o.keepAspect !== false;
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const landscape = (info.width ?? 16) >= (info.height ?? 9);
    let vf: string;
    if (keepAspect) {
      // "720p" = the short side is 720 (also for portrait videos)
      vf = (landscape ? `scale=-2:${short}` : `scale=${short}:-2`) + ',setsar=1';
    } else {
      const boxW = even((short * 16) / 9);
      vf =
        `scale=${boxW}:${short}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
        `pad=${boxW}:${short}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;
    }
    const out = ctx.output(uniquePath(dir, `${stem(input)}_${short}p`, '.mp4'));
    await filterVideo(ctx, input, info, vf, out);
    return { outputPath: out, files: [out] };
  });
}

// ---------------------------------------------------------------------------
// Effects page
// ---------------------------------------------------------------------------

/** atempo handles 0.5–2.0 cleanly per stage — chain stages for 0.25× / 4×. */
function atempoChain(speed: number): string {
  const stages: number[] = [];
  let s = speed;
  while (s < 0.5) {
    stages.push(0.5);
    s /= 0.5;
  }
  while (s > 2) {
    stages.push(2);
    s /= 2;
  }
  stages.push(s);
  return stages.map((x) => `atempo=${x.toFixed(4)}`).join(',');
}

export function changeSpeed(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const speed = o.speed;
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0.25 || speed > 4) {
    throw new UserError('המהירות חייבת להיות בין 0.25× ל-4×');
  }
  const changeAudio = o.changeAudio !== false;
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const dur = requireDuration(info);
    const label = String(Math.round(speed * 100) / 100);
    const out = ctx.output(uniquePath(dir, `${stem(input)}_${label}x`, '.mp4'));
    const audio =
      info.hasAudio && changeAudio ? ['-map', '0:a:0', '-af', atempoChain(speed), ...ENC_AUDIO] : ['-an'];
    if (info.hasAudio && !changeAudio) ctx.log('"שנה גם אודיו" כבוי — הסרטון יישמר ללא שמע');
    // fps=… keeps the original frame rate: slow-motion duplicates frames instead of dropping to e.g. 7.5fps
    const fps = Math.min(60, info.fps ?? 30);
    await filterVideo(ctx, input, info, `setpts=PTS/${speed},fps=${fps}`, out, { audio, duration: dur / speed });
    return { outputPath: out, files: [out] };
  });
}

const ROTATE_FILTER: Record<number, string> = {
  90: 'transpose=clock', // 90° clockwise ("ימינה")
  180: 'hflip,vflip',
  270: 'transpose=cclock', // 90° counter-clockwise ("שמאלה")
};

export function rotateVideo(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const degrees = Number(o.degrees);
  if (!ROTATE_FILTER[degrees]) throw new UserError('זווית סיבוב לא חוקית');
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const out = ctx.output(uniquePath(dir, `${stem(input)}_rotated${degrees}`, '.mp4'));
    await filterVideo(ctx, input, info, ROTATE_FILTER[degrees], out);
    return { outputPath: out, files: [out] };
  });
}

export function flipVideo(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const direction = o.direction;
  if (direction !== 'horizontal' && direction !== 'vertical') throw new UserError('כיוון היפוך לא חוקי');
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const out = ctx.output(uniquePath(dir, `${stem(input)}_${direction === 'horizontal' ? 'mirror' : 'flipped'}`, '.mp4'));
    await filterVideo(ctx, input, info, direction === 'horizontal' ? 'hflip' : 'vflip', out);
    return { outputPath: out, files: [out] };
  });
}

export function cropVideo(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const nums = [o.x, o.y, o.width, o.height];
  if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) {
    throw new UserError('ערכי החיתוך אינם תקינים');
  }
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const W = info.width ?? 0;
    const H = info.height ?? 0;
    // Coordinates are in the displayed frame (ffmpeg auto-rotates phone video before filters)
    const x = Math.min(Math.round(o.x as number), W - 2);
    const y = Math.min(Math.round(o.y as number), H - 2);
    // H.264 (yuv420p) needs even dimensions
    const w = Math.floor(Math.min(Math.round(o.width as number), W - x) / 2) * 2;
    const h = Math.floor(Math.min(Math.round(o.height as number), H - y) / 2) * 2;
    if (w < 16 || h < 16) throw new UserError('אזור החיתוך קטן מדי');
    ctx.log(`חיתוך מסגרת: ${w}×${h} מנקודה (${x}, ${y}) מתוך ${W}×${H}`);
    const out = ctx.output(uniquePath(dir, `${stem(input)}_crop`, '.mp4'));
    await filterVideo(ctx, input, info, `crop=${w}:${h}:${x}:${y}`, out);
    return { outputPath: out, files: [out] };
  });
}

/** IPC name (tapuz:<name>) → operation */
export const CONVERT_EFFECTS_OPERATIONS = {
  convertVideoFormat,
  convertAudioFormat,
  compressVideo,
  changeResolution,
  changeSpeed,
  rotateVideo,
  flipVideo,
  cropVideo,
} satisfies Record<string, (raw: unknown, sink: JobSink) => string>;
