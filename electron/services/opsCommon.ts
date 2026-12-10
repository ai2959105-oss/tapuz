import fs from 'node:fs';
import path from 'node:path';
import type { MediaInfo } from './ffmpeg';
import { UserError } from './util';

/** Validation helpers and encoding presets shared by all ffmpeg operations. */

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

export type Opts = Record<string, unknown>;
export const asOpts = (raw: unknown): Opts => (raw && typeof raw === 'object' ? (raw as Opts) : {});

export function requireFile(v: unknown, label: string): string {
  if (typeof v !== 'string' || !v || !path.isAbsolute(v) || !fs.existsSync(v) || !fs.statSync(v).isFile()) {
    throw new UserError(`${label} לא נמצא — בחר אותו מחדש`);
  }
  return v;
}

/** Output folder; empty → next to the input file. */
export function resolveOutDir(v: unknown, input: string): string {
  const dir = typeof v === 'string' && v.trim() ? v : path.dirname(input);
  if (!path.isAbsolute(dir)) throw new UserError('תיקיית הפלט אינה תקינה');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    throw new UserError('לא ניתן ליצור את תיקיית הפלט', String(e));
  }
  return dir;
}

export function seconds(v: unknown, label: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new UserError(`${label} אינו תקין`);
  return v;
}

export function requireVideo(info: MediaInfo, label = 'הקובץ'): void {
  if (!info.hasVideo) throw new UserError(`${label} אינו מכיל וידאו`);
}

export function requireAudio(info: MediaInfo, label = 'לקובץ'): void {
  if (!info.hasAudio) throw new UserError(`${label} אין ערוץ שמע`);
}

export function requireDuration(info: MediaInfo): number {
  if (!(info.duration > 0)) throw new UserError('לא ניתן לקבוע את אורך הקובץ');
  return info.duration;
}

export const ts = (s: number) => s.toFixed(3);
export const stem = (p: string) => path.parse(p).name;
export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** "00-01-23" for file names */
export const clockForName = (s: number) => {
  const t = Math.floor(s);
  return [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60].map((n) => String(n).padStart(2, '0')).join('-');
};

// ---------------------------------------------------------------------------
// Encoding presets — H.264/AAC MP4 plays everywhere on Windows
// ---------------------------------------------------------------------------

export const ENC_VIDEO = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p'];
export const ENC_AUDIO = ['-c:a', 'aac', '-b:a', '192k'];
export const MP4_FLAGS = ['-movflags', '+faststart'];

/** Re-encode first video (+ first audio, if any) of input 0 to H.264/AAC MP4. */
export const reencode = (info: MediaInfo): string[] => [
  '-map', '0:v:0',
  ...(info.hasAudio ? ['-map', '0:a:0'] : []),
  ...ENC_VIDEO,
  ...(info.hasAudio ? ENC_AUDIO : []),
  ...MP4_FLAGS,
];

