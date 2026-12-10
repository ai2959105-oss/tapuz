import { forwardRef, useEffect, useState } from 'react';
import { EyeOff } from 'lucide-react';

/**
 * <video>/<audio> preview of a local file, served through the tapuz-media:// protocol
 * (supports seeking). Formats Chromium can't decode (AVI, WMV, …) show a notice instead.
 */
const MediaPreview = forwardRef<HTMLVideoElement & HTMLAudioElement, { path: string; kind?: 'video' | 'audio' }>(
  function MediaPreview({ path, kind = 'video' }, ref) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [path]);
    if (!path) return null;

    if (failed) {
      return (
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-4 py-3 text-sm text-slate-400">
          <EyeOff className="h-4 w-4 shrink-0" />
          אין תצוגה מקדימה לפורמט הזה — הפעולה עצמה תעבוד כרגיל.
        </div>
      );
    }

    const src = window.tapuz.mediaUrl(path);
    // dir="ltr": the timeline should run left→right like every player
    return kind === 'audio' ? (
      <audio ref={ref} key={path} src={src} controls preload="metadata" dir="ltr" onError={() => setFailed(true)} className="w-full" />
    ) : (
      <video
        ref={ref}
        key={path}
        src={src}
        controls
        preload="metadata"
        dir="ltr"
        onError={() => setFailed(true)}
        className="max-h-80 w-full rounded-lg bg-black"
      />
    );
  },
);

export default MediaPreview;
