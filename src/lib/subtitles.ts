import type { CSSProperties } from 'react';
import type { SubtitleStyle, WhisperModel } from '../vite-env';

// ---------------------------------------------------------------------------
// Models: labels and expected run time
// ---------------------------------------------------------------------------

export const MODEL_INFO: Record<WhisperModel, { label: string; hint: string; factor: number }> = {
  tiny: { label: 'Tiny', hint: 'מהיר', factor: 1 },
  base: { label: 'Base', hint: 'מומלץ', factor: 2 },
  small: { label: 'Small', hint: 'איכותי יותר', factor: 4 },
  medium: { label: 'Medium', hint: 'איכותי מאוד', factor: 8 },
  large: { label: 'Large', hint: 'הכי מדויק, איטי', factor: 16 },
};

/** Expected processing time in seconds (a deliberately safe estimate — fast PCs finish sooner). */
export const estimateSeconds = (duration: number, model: WhisperModel) => duration * MODEL_INFO[model].factor;

// ---------------------------------------------------------------------------
// Cues (SRT / VTT) — only what the preview needs
// ---------------------------------------------------------------------------

export interface Cue {
  start: number;
  end: number;
  text: string;
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
const toSec = (m: RegExpExecArray) =>
  Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;

export function parseCues(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const s = TIME.exec(a);
    const e = TIME.exec(b);
    if (!s || !e) continue;
    const body = lines
      .slice(i + 1)
      .join('\n')
      .replace(/<[^>]+>|\{\\[^}]*\}/g, '') // <i>, <c.x>, {\an8}
      .trim();
    if (body) cues.push({ start: toSec(s), end: toSec(e), text: body });
  }
  return cues;
}

// ---------------------------------------------------------------------------
// SRT — strict parsing (live editor), smart splitting, formatting
// ---------------------------------------------------------------------------

export type SrtParse = { ok: true; cues: Cue[] } | { ok: false; error: string; line: number };

const SRT_TIME = /^(\d{1,2}):([0-5]\d):([0-5]\d)[,.](\d{3})$/;
const srtSeconds = (t: string): number | null => {
  const m = SRT_TIME.exec(t.trim());
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000 : null;
};

/**
 * Strict SRT parser for the live editor: any malformed block is an error (with its 1-based line),
 * so a half-typed edit never silently drops or shifts cues.
 */
export function parseSRT(srt: string): SrtParse {
  const lines = srt.replace(/^﻿/, '').replace(/\r/g, '').split('\n');
  const cues: Cue[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++;
      continue;
    }
    const blockStart = i;
    if (/^\d+$/.test(lines[i].trim())) i++; // the cue number is optional
    const timeLine = lines[i] ?? '';
    const parts = timeLine.split('-->');
    const start = parts.length === 2 ? srtSeconds(parts[0]) : null;
    const end = parts.length === 2 ? srtSeconds(parts[1]) : null;
    if (start == null || end == null) {
      const n = i < lines.length ? i + 1 : blockStart + 1;
      return { ok: false, line: n, error: `שורה ${n}: חסרה שורת זמן תקינה (00:00:01,000 --> 00:00:03,500)` };
    }
    if (end < start) return { ok: false, line: i + 1, error: `שורה ${i + 1}: זמן הסיום לפני זמן ההתחלה` };
    i++;
    const text: string[] = [];
    while (i < lines.length && lines[i].trim()) text.push(lines[i++].trim());
    if (text.length) cues.push({ start, end, text: text.join('\n') });
  }
  return { ok: true, cues };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
export function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

export const formatSRT = (cues: Cue[]) =>
  cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');

const len = (s: string) => [...s].length;

/**
 * Break text into lines of ≤ maxChars at spaces. Two lines are balanced (the break nearest the
 * middle that fits); longer text is wrapped greedily. A single word longer than maxChars gets a line of its own.
 */
function wrapLines(text: string, maxChars: number): string[] {
  if (len(text) <= maxChars) return [text];
  const words = text.split(' ');
  let best: [string, string] | null = null;
  for (let k = 1; k < words.length; k++) {
    const a = words.slice(0, k).join(' ');
    const b = words.slice(k).join(' ');
    if (len(a) <= maxChars && len(b) <= maxChars && (!best || Math.abs(len(a) - len(b)) < Math.abs(len(best[0]) - len(best[1])))) {
      best = [a, b];
    }
  }
  if (best) return best;
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur && len(cur) + 1 + len(w) > maxChars) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Split words into n chunks of about equal character length (breaks nearest the ideal positions). */
function chunkWords(words: string[], n: number): string[][] {
  const ends: number[] = []; // character offset at the end of each word
  let acc = 0;
  for (const w of words) ends.push((acc += len(w) + 1));
  const chunks: string[][] = [];
  let from = 0;
  for (let k = 1; k < n; k++) {
    const target = (acc * k) / n;
    let cut = from + 1; // at least one word per chunk
    for (let j = cut; j < words.length - (n - k) + 1; j++) {
      if (Math.abs(ends[j - 1] - target) < Math.abs(ends[cut - 1] - target)) cut = j;
    }
    chunks.push(words.slice(from, cut));
    from = cut;
  }
  chunks.push(words.slice(from));
  return chunks.filter((c) => c.length);
}

/**
 * Make whisper's output readable on screen: every cue gets at most `maxLinesPerCue` lines of
 * `maxCharsPerLine` characters. Longer cues are split into several, their time shared in proportion
 * to the text length. Times never overlap. Invalid SRT is returned unchanged.
 */
export function splitLongCues(srt: string, maxCharsPerLine = 42, maxLinesPerCue = 2): string {
  const parsed = parseSRT(srt);
  if (!parsed.ok) return srt;
  const out: Cue[] = [];
  for (const cue of parsed.cues) {
    // whisper.cpp sprinkles RLE (U+202B) marks into Hebrew/Arabic — the line direction is automatic anyway
    const text = cue.text.replace(/[‪-‮]/g, '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const lines = wrapLines(text, maxCharsPerLine);
    if (lines.length <= maxLinesPerCue) {
      out.push({ ...cue, text: lines.join('\n') });
      continue;
    }
    const words = text.split(' ');
    let chunks: string[][] = [];
    const minChunks = Math.min(words.length, Math.ceil(len(text) / (maxCharsPerLine * maxLinesPerCue)));
    for (let n = minChunks; n <= words.length; n++) {
      chunks = chunkWords(words, n);
      if (chunks.every((c) => wrapLines(c.join(' '), maxCharsPerLine).length <= maxLinesPerCue)) break;
    }
    const total = chunks.reduce((s, c) => s + len(c.join(' ')), 0);
    const dur = cue.end - cue.start;
    let t = cue.start;
    let done = 0;
    chunks.forEach((c, k) => {
      const piece = c.join(' ');
      done += len(piece);
      const end = k === chunks.length - 1 ? cue.end : Math.round((cue.start + (dur * done) / total) * 1000) / 1000;
      out.push({ start: t, end, text: wrapLines(piece, maxCharsPerLine).join('\n') });
      t = end;
    });
  }
  for (let k = 0; k + 1 < out.length; k++) {
    if (out[k].end > out[k + 1].start) out[k].end = Math.max(out[k].start, out[k + 1].start);
  }
  return formatSRT(out);
}

// ---------------------------------------------------------------------------
// Live preview overlay (tab 1) — fixed "Reels" look
// ---------------------------------------------------------------------------

/** 3px black outline (a ring of hard shadows) + a soft dark shadow for bright backgrounds. */
const OUTLINE = Array.from({ length: 16 }, (_, k) => {
  const a = (k * Math.PI) / 8;
  return `${(3 * Math.cos(a)).toFixed(2)}px ${(3 * Math.sin(a)).toFixed(2)}px 0 #000`;
});

export function overlayTextStyle(videoHeight: number): CSSProperties {
  return {
    fontFamily: 'Heebo, "Segoe UI", sans-serif',
    fontWeight: 700,
    fontSize: `${Math.round(Math.min(48, Math.max(24, videoHeight * 0.05)))}px`,
    lineHeight: 1.25,
    color: '#FFFFFF',
    textAlign: 'center',
    textShadow: [...OUTLINE, '0 2px 8px rgba(0, 0, 0, 0.85)'].join(', '),
  };
}

/** Burn-in settings that match the live preview (ffmpeg gets Heebo from bin/fonts). */
export const PREVIEW_BURN_STYLE: SubtitleStyle = {
  fontSize: 24,
  fontColor: '#FFFFFF',
  bgColor: '#000000',
  bgOpacity: 0.6,
  transparentBg: true,
  position: 'bottom',
  fontName: 'Heebo',
  bold: true,
};

// ---------------------------------------------------------------------------
// Burn-in style → CSS (mirrors forceStyle() in electron/services/whisper.ts)
// ---------------------------------------------------------------------------

/** libass lays out SRT on a canvas 288 units high; every size scales with the video height. */
export const ASS_PLAY_RES_Y = 288;
const MARGIN_V = 20;
const BOX_PAD = 2; // Outline=2 with BorderStyle=3
// ASS FontSize is the full line height (the font's win ascent + descent); CSS font-size is the em box.
// Measured from the TTFs: Heebo 1.469 em per line, Arial 1.117 (other Windows fonts are close to Arial).
const LINE_EM: Record<string, number> = { Heebo: 1.469 };
const lineEm = (font: string) => LINE_EM[font] ?? 1.15;

export const DEFAULT_STYLE: SubtitleStyle = {
  fontSize: 24,
  fontColor: '#FFFFFF',
  bgColor: '#000000',
  bgOpacity: 0.6,
  transparentBg: false,
  position: 'bottom',
  fontName: 'Heebo',
};

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

/** `videoHeight` = displayed video height in CSS px. Returns styles for the wrapper and the text. */
export function previewStyles(style: SubtitleStyle, videoHeight: number): { wrap: CSSProperties; text: CSSProperties } {
  const k = videoHeight / ASS_PLAY_RES_Y;
  const boxed = !style.transparentBg && (style.bgOpacity ?? 0.6) > 0;
  const outline = 1.5 * k;
  const wrap: CSSProperties = {
    position: 'absolute',
    insetInline: `${10 * k}px`,
    textAlign: 'center',
    pointerEvents: 'none',
    ...(style.position === 'top'
      ? { top: `${MARGIN_V * k}px` }
      : style.position === 'middle'
        ? { top: '50%', transform: 'translateY(-50%)' }
        : { bottom: `${MARGIN_V * k}px` }),
  };
  const text: CSSProperties = {
    fontFamily: `"${style.fontName}", Arial, sans-serif`,
    fontSize: `${(style.fontSize * k) / lineEm(style.fontName)}px`,
    fontWeight: style.bold ? 700 : 400,
    lineHeight: lineEm(style.fontName),
    color: style.fontColor,
    whiteSpace: 'pre-line',
    unicodeBidi: 'plaintext', // each line picks its own direction, like libass + fribidi
    ...(boxed
      ? {
          background: rgba(style.bgColor, style.bgOpacity ?? 0.6),
          padding: `${BOX_PAD * k}px ${BOX_PAD * k}px`,
          boxDecorationBreak: 'clone',
          WebkitBoxDecorationBreak: 'clone',
        }
      : {
          textShadow: [`-${outline}px 0`, `${outline}px 0`, `0 -${outline}px`, `0 ${outline}px`]
            .map((o) => `${o} 0 #000`)
            .join(', '),
        }),
  };
  return { wrap, text };
}
