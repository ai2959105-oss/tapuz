import { useEffect, useState } from 'react';
import { EyeOff } from 'lucide-react';
import type { MediaInfo } from '../vite-env';

const BOX = 300; // px — preview height

/**
 * Looping muted preview with a CSS rotate/flip applied — shows what the result will look like
 * before running ffmpeg. The element is sized so that it fits BOX px tall after rotation.
 */
export default function TransformPreview(props: {
  path: string;
  info: MediaInfo | null;
  rotate?: number;
  flipH?: boolean;
  flipV?: boolean;
}) {
  const { path, info, rotate = 0, flipH = false, flipV = false } = props;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [path]);
  if (!path || !info) return null;

  if (failed) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-4 py-3 text-sm text-slate-400">
        <EyeOff className="h-4 w-4 shrink-0" />
        אין תצוגה מקדימה לפורמט הזה — הפעולה עצמה תעבוד כרגיל.
      </div>
    );
  }

  const aspect = info.width && info.height ? info.width / info.height : 16 / 9;
  const quarter = rotate % 180 !== 0;
  // After a 90° turn the element's width becomes the visual height
  const size = quarter ? { width: BOX, height: BOX / aspect } : { width: BOX * aspect, height: BOX };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-center overflow-hidden rounded-lg bg-black" style={{ height: BOX + 16 }}>
        <video
          key={path}
          src={window.tapuz.mediaUrl(path)}
          muted
          autoPlay
          loop
          playsInline
          onError={() => setFailed(true)}
          className="shrink-0 object-contain transition-transform duration-300"
          style={{
            ...size,
            transform: `rotate(${rotate}deg) scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})`,
          }}
        />
      </div>
      <p className="text-center text-xs text-slate-500">תצוגה מקדימה של התוצאה</p>
    </div>
  );
}
