/** Crop-rectangle geometry, in source-video pixels (displayed orientation). */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Handle = 'nw' | 'ne' | 'sw' | 'se';

export const MIN_SIZE = 16;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });

/** Keep the rect inside the W×H frame with at least MIN_SIZE per side. */
export function clampRect(r: Rect, W: number, H: number): Rect {
  const w = clamp(r.w, MIN_SIZE, W);
  const h = clamp(r.h, MIN_SIZE, H);
  return round({ x: clamp(r.x, 0, W - w), y: clamp(r.y, 0, H - h), w, h });
}

export function moveRect(r0: Rect, dx: number, dy: number, W: number, H: number): Rect {
  return round({ ...r0, x: clamp(r0.x + dx, 0, W - r0.w), y: clamp(r0.y + dy, 0, H - r0.h) });
}

/**
 * Drag a corner. The opposite corner stays anchored; with `aspect` (w/h) the ratio is kept,
 * following whichever axis the pointer moved more.
 */
export function resizeRect(
  r0: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  aspect: number | null,
  W: number,
  H: number,
): Rect {
  const sx = handle.includes('e') ? 1 : -1;
  const sy = handle.includes('s') ? 1 : -1;
  const anchorX = sx > 0 ? r0.x : r0.x + r0.w;
  const anchorY = sy > 0 ? r0.y : r0.y + r0.h;
  const maxW = sx > 0 ? W - anchorX : anchorX;
  const maxH = sy > 0 ? H - anchorY : anchorY;

  let w = r0.w + sx * dx;
  let h = r0.h + sy * dy;
  if (aspect) {
    if (Math.abs(dy) * aspect > Math.abs(dx)) w = h * aspect;
    w = clamp(w, Math.max(MIN_SIZE, MIN_SIZE * aspect), Math.min(maxW, maxH * aspect));
    h = w / aspect;
  } else {
    w = clamp(w, MIN_SIZE, maxW);
    h = clamp(h, MIN_SIZE, maxH);
  }
  return round({ x: sx > 0 ? anchorX : anchorX - w, y: sy > 0 ? anchorY : anchorY - h, w, h });
}

/** Largest centered rect with the given aspect (or the full frame when null). */
export function presetRect(aspect: number | null, W: number, H: number): Rect {
  if (!aspect) return { x: 0, y: 0, w: W, h: H };
  let w = W;
  let h = W / aspect;
  if (h > H) {
    h = H;
    w = H * aspect;
  }
  return round({ x: (W - w) / 2, y: (H - h) / 2, w, h });
}

/** Apply a typed field value, keeping the aspect lock and staying inside the frame. */
export function setField(r: Rect, key: keyof Rect, value: number, aspect: number | null, W: number, H: number): Rect {
  const next = { ...r, [key]: Math.max(0, Math.round(value)) };
  if (aspect && key === 'w') next.h = next.w / aspect;
  if (aspect && key === 'h') next.w = next.h * aspect;
  if (aspect && (next.w > W || next.h > H)) {
    const s = Math.min(W / next.w, H / next.h);
    next.w *= s;
    next.h *= s;
  }
  return clampRect(next, W, H);
}

/** Final output size: ffmpeg/H.264 needs even dimensions. */
export const evenSize = (r: Rect) => ({ w: Math.floor(r.w / 2) * 2, h: Math.floor(r.h / 2) * 2 });
