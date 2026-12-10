import { useRef, useState, type PointerEvent } from 'react';
import { EyeOff } from 'lucide-react';
import { moveRect, resizeRect, type Handle, type Rect } from '../lib/crop';

const MAX_HEIGHT = 420;
const HANDLES: { id: Handle; className: string }[] = [
  { id: 'nw', className: '-left-2 -top-2 cursor-nwse-resize' },
  { id: 'ne', className: '-right-2 -top-2 cursor-nesw-resize' },
  { id: 'sw', className: '-left-2 -bottom-2 cursor-nesw-resize' },
  { id: 'se', className: '-right-2 -bottom-2 cursor-nwse-resize' },
];

/**
 * Video frame with a draggable / resizable crop rectangle. Coordinates are kept in
 * source pixels (W×H, displayed orientation); the DOM is positioned in % so it scales freely.
 */
export default function CropEditor(props: {
  path: string;
  width: number;
  height: number;
  rect: Rect;
  aspect: number | null;
  onChange: (r: Rect) => void;
}) {
  const { path, width: W, height: H, rect, aspect, onChange } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const drag = useRef<{ mode: 'move' | Handle; x: number; y: number; r0: Rect; scale: number } | null>(null);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [failed, setFailed] = useState(false);

  const start = (mode: 'move' | Handle) => (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const box = boxRef.current?.getBoundingClientRect();
    if (!box) return;
    drag.current = { mode, x: e.clientX, y: e.clientY, r0: rect, scale: W / box.width };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) * d.scale;
    const dy = (e.clientY - d.y) * d.scale;
    onChange(d.mode === 'move' ? moveRect(d.r0, dx, dy, W, H) : resizeRect(d.r0, d.mode, dx, dy, aspect, W, H));
  };

  const end = () => {
    drag.current = null;
  };

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  return (
    <div className="space-y-3">
      {/* dir=ltr: x grows to the right, like the video itself */}
      <div
        ref={boxRef}
        dir="ltr"
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        className="relative mx-auto select-none overflow-hidden rounded-lg bg-black"
        style={{ width: `min(100%, ${(MAX_HEIGHT * W) / H}px)`, aspectRatio: `${W} / ${H}` }}
      >
        {failed ? (
          <div className="absolute inset-0 flex items-center justify-center gap-2 p-4 text-center text-sm text-slate-400">
            <EyeOff className="h-4 w-4 shrink-0" />
            אין תצוגה מקדימה לפורמט הזה — אפשר לבחור את האזור בשדות המספריים.
          </div>
        ) : (
          <video
            ref={videoRef}
            src={window.tapuz.mediaUrl(path)}
            muted
            preload="auto"
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
            onError={() => setFailed(true)}
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
        )}

        {/* Crop rectangle; the huge shadow darkens everything outside it */}
        <div
          onPointerDown={start('move')}
          className="absolute cursor-move touch-none border-2 border-orange-500"
          style={{
            left: pct(rect.x, W),
            top: pct(rect.y, H),
            width: pct(rect.w, W),
            height: pct(rect.h, H),
            boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.6)',
          }}
        >
          {/* rule-of-thirds guides */}
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute inset-y-0 left-1/3 border-l border-white/25" />
            <div className="absolute inset-y-0 left-2/3 border-l border-white/25" />
            <div className="absolute inset-x-0 top-1/3 border-t border-white/25" />
            <div className="absolute inset-x-0 top-2/3 border-t border-white/25" />
          </div>
          {HANDLES.map((hnd) => (
            <div
              key={hnd.id}
              onPointerDown={start(hnd.id)}
              className={`absolute h-4 w-4 touch-none rounded-sm border-2 border-white bg-orange-500 shadow ${hnd.className}`}
            />
          ))}
        </div>
      </div>

      {/* Pick which frame to look at */}
      {!failed && duration > 0 && (
        <input
          type="range"
          dir="ltr"
          min={0}
          max={duration}
          step={0.1}
          value={time}
          onChange={(e) => {
            const t = Number(e.target.value);
            setTime(t);
            if (videoRef.current) videoRef.current.currentTime = t;
          }}
          className="w-full accent-orange-500"
          aria-label="בחר מסגרת לתצוגה"
        />
      )}
    </div>
  );
}
