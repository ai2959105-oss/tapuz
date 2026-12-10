import { useState, type DragEvent } from 'react';
import { FileAudio, FileText, FileVideo, RefreshCw, Upload, X } from 'lucide-react';
import type { FileKind } from '../vite-env';
import { baseName, dirName } from '../lib/format';
import { MetaLine } from './ui';

/** File chooser: button + drag-and-drop. Shows the chosen file with a summary line. */
export default function FilePicker(props: {
  label: string;
  kind: FileKind;
  value: string;
  onChange: (path: string) => void;
  /** Summary under the file name, e.g. "1:00 · 1280×720" */
  meta?: string | null;
  error?: string | null;
  disabled?: boolean;
}) {
  const { label, kind, value, onChange, meta, error, disabled } = props;
  const api = window.tapuz;
  const [over, setOver] = useState(false);
  const Icon = kind === 'audio' ? FileAudio : kind === 'subtitles' ? FileText : FileVideo;

  const choose = async () => {
    const p = await api.selectFile(kind);
    if (p) onChange(p);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (disabled) return;
    const file = e.dataTransfer.files[0];
    if (file) {
      const p = api.getPathForFile(file);
      if (p) onChange(p);
    }
  };

  const dropProps = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      if (!disabled) setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop,
  };

  if (!value) {
    return (
      <div
        {...dropProps}
        className={[
          'flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors',
          over ? 'border-orange-500 bg-orange-500/10' : 'border-slate-700 bg-slate-800/30',
        ].join(' ')}
      >
        <Upload className="h-8 w-8 text-slate-500" />
        <div className="text-sm text-slate-400">גרור {label} לכאן, או</div>
        <button
          type="button"
          onClick={choose}
          disabled={disabled}
          className="rounded-lg bg-slate-700 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
        >
          בחר {label}
        </button>
      </div>
    );
  }

  return (
    <div
      {...dropProps}
      className={[
        'flex items-center gap-3 rounded-xl border px-4 py-3 transition-colors',
        over ? 'border-orange-500 bg-orange-500/10' : 'border-slate-700 bg-slate-800/50',
      ].join(' ')}
    >
      <Icon className="h-8 w-8 shrink-0 text-orange-400" />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-slate-100" title={value}>
          <bdi>{baseName(value)}</bdi>
        </div>
        <div className="truncate text-xs text-slate-400">
          {error ? (
            <span className="text-red-400">{error}</span>
          ) : (
            <>
              {meta && (
                <span className="me-2">
                  <MetaLine text={meta} />
                </span>
              )}
              <bdi dir="ltr" className="text-slate-500">
                {dirName(value)}
              </bdi>
            </>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={choose}
        disabled={disabled}
        title="החלף קובץ"
        className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-medium transition-colors hover:border-accent/50 hover:text-accent-light disabled:opacity-50"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        החלף
      </button>
      <button
        type="button"
        onClick={() => onChange('')}
        disabled={disabled}
        title="הסר"
        aria-label="הסר קובץ"
        className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-700 hover:text-white disabled:opacity-50"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
