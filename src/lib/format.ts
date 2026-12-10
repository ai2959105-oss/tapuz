const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');

/** 75 → "1:15", 3725 → "1:02:05" (for durations / ETA) */
export function formatClock(totalSeconds: number | null | undefined): string {
  if (totalSeconds == null || !Number.isFinite(totalSeconds)) return '—';
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** 75.5 → "00:01:15.50" — editable HH:MM:SS, hundredths only when non-zero */
export function formatTime(totalSeconds: number): string {
  const v = Math.max(0, Math.round(totalSeconds * 100) / 100);
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  const s = v % 60;
  const whole = `${pad(h)}:${pad(m)}:${pad(s)}`;
  const frac = Math.round((s - Math.floor(s)) * 100);
  return frac ? `${whole}.${String(frac).padStart(2, '0')}` : whole;
}

/** Accepts "75", "75.5", "1:15", "00:01:15.5" → seconds; null when invalid */
export function parseTime(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return null;
  const parts = t.split(':').map(Number);
  if (parts.slice(1).some((p) => p >= 60)) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

/** "כ-2.5 דקות" / "כ-40 שניות" */
export function describeDuration(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)} שניות`;
  const min = seconds / 60;
  return `${min < 10 ? min.toFixed(1).replace(/\.0$/, '') : Math.round(min)} דקות`;
}

export function formatBytes(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes)) return null;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
export const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
export const isImage = (p: string) => /\.(png|jpe?g)$/i.test(p);

/** Stop every <video>/<audio> — used when switching pages/tabs so hidden players go quiet. */
export function pauseAllMedia(): void {
  document.querySelectorAll<HTMLMediaElement>('video, audio').forEach((m) => m.pause());
}

const CODEC_NAMES: Record<string, string> = {
  h264: 'H.264',
  hevc: 'H.265',
  vp8: 'VP8',
  vp9: 'VP9',
  av1: 'AV1',
  mpeg4: 'MPEG-4',
  mpeg2video: 'MPEG-2',
  prores: 'ProRes',
  wmv3: 'WMV',
  aac: 'AAC',
  mp3: 'MP3',
  opus: 'Opus',
  vorbis: 'Vorbis',
  flac: 'FLAC',
  pcm_s16le: 'PCM',
  ac3: 'AC-3',
};
export const codecLabel = (c: string | null | undefined) => (c ? (CODEC_NAMES[c] ?? c.toUpperCase()) : '—');
export const extLabel = (p: string) => (p.match(/\.([^.\\/]+)$/)?.[1] ?? '').toUpperCase();

/** 95 → "דקה 35 שניות", 150 → "2 דקות 30 שניות", 40 → "40 שניות" */
export function formatMinSec(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const min = m === 1 ? 'דקה' : `${m} דקות`;
  const sec = s === 1 ? 'שנייה' : `${s} שניות`;
  return m === 0 ? sec : s === 0 ? min : `${min} ${sec}`;
}
