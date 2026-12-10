import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probe, startJob, type JobSink } from './ffmpeg';
import {
  asOpts,
  clockForName,
  ENC_AUDIO,
  ENC_VIDEO,
  even,
  MP4_FLAGS,
  reencode,
  requireAudio,
  requireDuration,
  requireFile,
  requireVideo,
  resolveOutDir,
  seconds,
  stem,
  ts,
} from './opsCommon';
import { uniquePath, UserError } from './util';

/**
 * ffmpeg operations for the Trim (חיתוך) and Audio (אודיו) pages.
 * Each function validates its options synchronously (throwing UserError → { ok: false })
 * and then returns a jobId; the actual work runs asynchronously via startJob.
 */

// ---------------------------------------------------------------------------
// Trim page
// ---------------------------------------------------------------------------

/** Cut [start, end] into a new file. Re-encodes so the cut is frame-accurate. */
export function trim(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const start = seconds(o.start, 'זמן ההתחלה');
  const end = seconds(o.end, 'זמן הסיום');
  if (end <= start) throw new UserError('זמן הסיום חייב להיות אחרי זמן ההתחלה');
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const dur = requireDuration(info);
    if (start >= dur) throw new UserError('זמן ההתחלה אחרי סוף הסרטון');
    const len = Math.min(end, dur) - start;
    const out = ctx.output(uniquePath(dir, `${stem(input)}_trim`, '.mp4'));
    await ctx.run(['-ss', ts(start), '-i', input, '-t', ts(len), ...reencode(info), out], { duration: len });
    return { outputPath: out, files: [out] };
  });
}

/** Split into N equal parts: name_part1.mp4 … name_partN.mp4 */
export function splitEqual(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const parts = o.parts;
  if (typeof parts !== 'number' || !Number.isInteger(parts) || parts < 2 || parts > 20) {
    throw new UserError('מספר החלקים חייב להיות בין 2 ל-20');
  }
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const dur = requireDuration(info);
    const len = dur / parts;
    if (len < 1) throw new UserError('הסרטון קצר מדי לחלוקה למספר חלקים כזה');

    const taken = new Set<string>();
    const files: string[] = [];
    for (let i = 0; i < parts; i++) {
      const out = ctx.output(uniquePath(dir, `${stem(input)}_part${i + 1}`, '.mp4', taken));
      const start = i * len;
      const partLen = i === parts - 1 ? dur - start : len;
      ctx.log(`— חלק ${i + 1} מתוך ${parts} —`);
      await ctx.run(['-ss', ts(start), '-i', input, '-t', ts(partLen), ...reencode(info), out], {
        duration: partLen,
        step: i,
        steps: parts,
      });
      files.push(out);
    }
    return { outputPath: files[0], files };
  });
}

/** Remove [cutStart, cutEnd] and join what's before and after (trim + concat filter). */
export function deleteMiddle(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const cutStart = seconds(o.cutStart, 'תחילת הקטע');
  const cutEnd = seconds(o.cutEnd, 'סיום הקטע');
  if (cutEnd <= cutStart) throw new UserError('סיום הקטע חייב להיות אחרי תחילתו');
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const dur = requireDuration(info);
    if (cutStart >= dur) throw new UserError('תחילת הקטע אחרי סוף הסרטון');

    const segments = [
      [0, cutStart],
      [Math.min(cutEnd, dur), dur],
    ].filter(([a, b]) => b - a > 0.05);
    if (!segments.length) throw new UserError('לא נשאר אף חלק מהסרטון אחרי המחיקה');
    const outLen = segments.reduce((sum, [a, b]) => sum + (b - a), 0);

    const audio = info.hasAudio;
    let fc = '';
    let concatInputs = '';
    segments.forEach(([a, b], i) => {
      fc += `[0:v:0]trim=start=${ts(a)}:end=${ts(b)},setpts=PTS-STARTPTS[v${i}];`;
      if (audio) fc += `[0:a:0]atrim=start=${ts(a)}:end=${ts(b)},asetpts=PTS-STARTPTS[a${i}];`;
      concatInputs += `[v${i}]` + (audio ? `[a${i}]` : '');
    });
    fc += `${concatInputs}concat=n=${segments.length}:v=1:a=${audio ? 1 : 0}[v]${audio ? '[a]' : ''}`;

    const out = ctx.output(uniquePath(dir, `${stem(input)}_cut`, '.mp4'));
    await ctx.run(
      [
        '-i', input,
        '-filter_complex', fc,
        '-map', '[v]',
        ...(audio ? ['-map', '[a]'] : []),
        ...ENC_VIDEO,
        ...(audio ? ENC_AUDIO : []),
        ...MP4_FLAGS,
        out,
      ],
      { duration: outLen },
    );
    return { outputPath: out, files: [out] };
  });
}

/**
 * Join videos in order. Identical H.264 files → concat demuxer with stream copy (fast, lossless).
 * Otherwise → concat filter, scaling/padding everything to one resolution and re-encoding.
 */
export function mergeVideos(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  if (!Array.isArray(o.inputs) || o.inputs.length < 2) throw new UserError('יש לבחור לפחות שני סרטונים');
  if (o.inputs.length > 50) throw new UserError('אפשר למזג עד 50 סרטונים בבת אחת');
  const inputs = o.inputs.map((p, i) => requireFile(p, `סרטון ${i + 1}`));
  const tw = typeof o.targetWidth === 'number' && o.targetWidth > 0 ? o.targetWidth : null;
  const th = typeof o.targetHeight === 'number' && o.targetHeight > 0 ? o.targetHeight : null;
  const dir = resolveOutDir(o.outputDir, inputs[0]);

  return startJob(sink, async (ctx) => {
    const infos = await Promise.all(inputs.map((p) => probe(p)));
    infos.forEach((info, i) => requireVideo(info, `סרטון ${i + 1}`));
    const first = infos[0];
    const W = even(tw ?? first.width ?? 1280);
    const H = even(th ?? first.height ?? 720);
    const total = infos.reduce((s, i) => s + i.duration, 0);
    const out = ctx.output(uniquePath(dir, `${stem(inputs[0])}_merged`, '.mp4'));

    const copyable =
      W === first.width &&
      H === first.height &&
      ['h264', 'hevc'].includes(first.vcodec ?? '') &&
      (!first.hasAudio || ['aac', 'mp3'].includes(first.acodec ?? '')) &&
      infos.every(
        (i) =>
          i.width === first.width &&
          i.height === first.height &&
          i.vcodec === first.vcodec &&
          i.pixFmt === first.pixFmt &&
          i.fps === first.fps &&
          i.hasAudio === first.hasAudio &&
          i.acodec === first.acodec &&
          i.sampleRate === first.sampleRate &&
          i.channels === first.channels,
      );

    if (copyable) {
      ctx.log('כל הסרטונים באותו פורמט — מיזוג מהיר ללא קידוד מחדש (concat demuxer)');
      const list = ctx.temp(path.join(os.tmpdir(), `tapuz-concat-${ctx.jobId}.txt`));
      // concat demuxer list: single-quoted paths, ' escaped as '\''
      fs.writeFileSync(list, inputs.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'), 'utf8');
      await ctx.run(
        [
          '-f', 'concat', '-safe', '0', '-i', list,
          '-map', '0:v:0',
          ...(first.hasAudio ? ['-map', '0:a:0'] : []),
          '-c', 'copy',
          ...MP4_FLAGS,
          out,
        ],
        { duration: total },
      );
      return { outputPath: out, files: [out] };
    }

    const fps = Math.min(60, Math.max(1, Math.round(first.fps ?? 30)));
    ctx.log(`הסרטונים שונים בפורמט או ברזולוציה — מקודד מחדש ל-${W}×${H} ב-${fps} פריימים לשנייה`);
    const args: string[] = [];
    inputs.forEach((p) => args.push('-i', p));
    // Silent audio for inputs without sound, so every segment has an audio track
    let nextInput = inputs.length;
    const silentIndex = new Map<number, number>();
    infos.forEach((info, i) => {
      if (!info.hasAudio) {
        args.push('-f', 'lavfi', '-t', ts(info.duration), '-i', 'anullsrc=r=48000:cl=stereo');
        silentIndex.set(i, nextInput++);
      }
    });

    let fc = '';
    let concatInputs = '';
    infos.forEach((info, i) => {
      fc +=
        `[${i}:v:0]scale=${W}:${H}:force_original_aspect_ratio=decrease,` +
        `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p[v${i}];`;
      const src = info.hasAudio ? `[${i}:a:0]` : `[${silentIndex.get(i)}:a]`;
      // pad/trim audio to the video length so segments stay in sync
      fc +=
        `${src}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `apad=whole_dur=${ts(info.duration)},atrim=0:${ts(info.duration)}[a${i}];`;
      concatInputs += `[v${i}][a${i}]`;
    });
    fc += `${concatInputs}concat=n=${infos.length}:v=1:a=1[v][a]`;

    await ctx.run(
      [...args, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', ...ENC_VIDEO, ...ENC_AUDIO, ...MP4_FLAGS, out],
      { duration: total },
    );
    return { outputPath: out, files: [out] };
  });
}

/** Save a single frame as PNG/JPG. */
export function extractFrame(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const timestamp = seconds(o.timestamp, 'הזמן');
  const format = o.format === 'jpg' ? 'jpg' : o.format === 'png' ? 'png' : null;
  if (!format) throw new UserError('פורמט תמונה לא חוקי');
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const at = info.duration > 0 ? Math.min(timestamp, Math.max(0, info.duration - 0.1)) : timestamp;
    const out = ctx.output(uniquePath(dir, `${stem(input)}_frame_${clockForName(at)}`, `.${format}`));
    await ctx.run([
      '-ss', ts(at), '-i', input,
      '-map', '0:v:0', '-frames:v', '1', '-update', '1',
      ...(format === 'jpg' ? ['-q:v', '2'] : []),
      out,
    ]);
    if (!fs.existsSync(out)) throw new UserError('לא נמצאה מסגרת בזמן הזה');
    return { outputPath: out, files: [out] };
  });
}

// ---------------------------------------------------------------------------
// Audio page
// ---------------------------------------------------------------------------

/** Extract the soundtrack as MP3 (128/192/320 kbps), WAV or M4A. */
export function extractAudio(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'הקובץ');
  const format = o.format;
  if (format !== 'mp3' && format !== 'wav' && format !== 'm4a') throw new UserError('פורמט אודיו לא חוקי');
  const bitrate = o.bitrate === undefined ? 192 : o.bitrate;
  if (format === 'mp3' && bitrate !== 128 && bitrate !== 192 && bitrate !== 320) {
    throw new UserError('איכות MP3 לא חוקית');
  }
  const dir = resolveOutDir(o.outputDir, input);

  const codec: Record<string, string[]> = {
    mp3: ['-c:a', 'libmp3lame', '-b:a', `${bitrate}k`],
    wav: ['-c:a', 'pcm_s16le'],
    m4a: ['-c:a', 'aac', '-b:a', '192k', ...MP4_FLAGS],
  };

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireAudio(info);
    const out = ctx.output(uniquePath(dir, stem(input), `.${format}`));
    await ctx.run(['-i', input, '-map', '0:a:0', '-vn', ...codec[format], out], { duration: info.duration });
    return { outputPath: out, files: [out] };
  });
}

/** Silent copy of the video (-an, video stream copied without re-encoding). */
export function removeAudio(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const dir = resolveOutDir(o.outputDir, input);
  const ext = path.extname(input).toLowerCase() || '.mp4';

  return startJob(sink, async (ctx) => {
    const info = await probe(input);
    requireVideo(info);
    const out = ctx.output(uniquePath(dir, `${stem(input)}_silent`, ext));
    const mp4ish = ['.mp4', '.m4v', '.mov'].includes(ext);
    await ctx.run(['-i', input, '-map', '0:v:0', '-c', 'copy', '-an', ...(mp4ish ? MP4_FLAGS : []), out], {
      duration: info.duration,
    });
    return { outputPath: out, files: [out] };
  });
}

/**
 * Put a new soundtrack on a video. Optionally mix it with the original sound
 * (music at musicVolume, original at 100%). Output length = video length.
 */
export function replaceAudio(raw: unknown, sink: JobSink): string {
  const o = asOpts(raw);
  const input = requireFile(o.input, 'קובץ הווידאו');
  const audioInput = requireFile(o.audioInput, 'קובץ האודיו');
  const keepOriginal = o.keepOriginalAudio === true;
  const vol = typeof o.musicVolume === 'number' && Number.isFinite(o.musicVolume) ? Math.min(1, Math.max(0, o.musicVolume)) : 0.5;
  const dir = resolveOutDir(o.outputDir, input);

  return startJob(sink, async (ctx) => {
    const [vi, ai] = await Promise.all([probe(input), probe(audioInput)]);
    requireVideo(vi, 'קובץ הווידאו');
    requireAudio(ai, 'לקובץ האודיו');
    const dur = requireDuration(vi);

    // Copy the video stream when MP4 can hold it; otherwise re-encode to H.264.
    const copyVideo = ['h264', 'hevc', 'mpeg4', 'av1', 'vp9'].includes(vi.vcodec ?? '');
    const args = ['-i', input, '-i', audioInput];

    if (keepOriginal && vi.hasAudio) {
      args.push(
        '-filter_complex',
        `[1:a:0]volume=${vol.toFixed(2)}[m];` +
          `[0:a:0][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`,
        '-map', '0:v:0', '-map', '[a]',
      );
    } else if (keepOriginal) {
      ctx.log('לסרטון אין סאונד מקורי — משתמש רק באודיו החדש');
      args.push('-filter_complex', `[1:a:0]volume=${vol.toFixed(2)}[a]`, '-map', '0:v:0', '-map', '[a]');
    } else {
      args.push('-map', '0:v:0', '-map', '1:a:0');
    }

    const out = ctx.output(uniquePath(dir, `${stem(input)}_newaudio`, '.mp4'));
    args.push(...(copyVideo ? ['-c:v', 'copy'] : ENC_VIDEO), ...ENC_AUDIO, '-t', ts(dur), ...MP4_FLAGS, out);
    await ctx.run(args, { duration: dur });
    return { outputPath: out, files: [out] };
  });
}

/** All job-based operations, keyed by IPC name (tapuz:<name>). */
export const OPERATIONS = {
  trim,
  splitEqual,
  deleteMiddle,
  mergeVideos,
  extractFrame,
  extractAudio,
  removeAudio,
  replaceAudio,
} satisfies Record<string, (raw: unknown, sink: JobSink) => string>;
