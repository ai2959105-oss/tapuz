import { useEffect, useState, type RefObject } from 'react';
import { Crosshair, Eye } from 'lucide-react';
import { formatTime, parseTime } from '../lib/format';

/**
 * Time input in HH:MM:SS with:
 *  - "קח מהתצוגה": take the preview's current time
 *  - "הצג": jump the preview to this time
 *  - optional slider across the whole duration
 */
export default function TimeField(props: {
  label: string;
  value: number;
  onChange: (seconds: number) => void;
  videoRef?: RefObject<HTMLVideoElement | null>;
  max?: number | null;
  disabled?: boolean;
}) {
  const { label, value, onChange, videoRef, max, disabled } = props;
  const [text, setText] = useState(formatTime(value));
  const [editing, setEditing] = useState(false);
  const parsed = parseTime(text);
  const invalid = parsed == null || (max != null && max > 0 && parsed > max + 0.01);

  useEffect(() => {
    if (!editing) setText(formatTime(value));
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    if (!invalid && parsed != null) onChange(parsed);
    else setText(formatTime(value));
  };

  const seek = (t: number) => {
    const v = videoRef?.current;
    if (v) {
      v.pause();
      v.currentTime = t;
    }
  };

  const fromPreview = () => {
    const v = videoRef?.current;
    if (v) onChange(Math.round(v.currentTime * 100) / 100);
  };

  const btn =
    'flex items-center gap-1.5 rounded-lg border border-slate-600 px-2.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-accent/50 hover:text-accent-light disabled:opacity-40';

  return (
    <div className="space-y-2">
      <div className="text-sm font-medium text-slate-300">{label}</div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          dir="ltr"
          value={text}
          disabled={disabled}
          onFocus={() => setEditing(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          placeholder="00:00:00"
          className={[
            'w-32 rounded-lg border bg-slate-900/70 px-3 py-2 text-center font-mono text-sm focus:outline-none focus:ring-1',
            invalid
              ? 'border-red-500 focus:ring-red-500'
              : 'border-slate-700 focus:border-orange-500 focus:ring-orange-500',
          ].join(' ')}
        />
        {videoRef && (
          <>
            <button type="button" className={btn} onClick={fromPreview} disabled={disabled} title="השתמש בזמן הנוכחי של התצוגה המקדימה">
              <Crosshair className="h-3.5 w-3.5" />
              קח מהתצוגה
            </button>
            <button type="button" className={btn} onClick={() => seek(value)} disabled={disabled} title="הצג את המסגרת בזמן הזה">
              <Eye className="h-3.5 w-3.5" />
              הצג
            </button>
          </>
        )}
      </div>
      {max != null && max > 0 && (
        <input
          type="range"
          dir="ltr"
          min={0}
          max={max}
          step={0.1}
          value={Math.min(value, max)}
          disabled={disabled}
          onChange={(e) => {
            const t = Number(e.target.value);
            onChange(t);
            seek(t);
          }}
          className="w-full accent-orange-500"
          aria-label={label}
        />
      )}
    </div>
  );
}
