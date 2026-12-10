import { Fragment, type ReactNode } from 'react';

/** Shared form controls (RTL-aware). */

export interface Option<T extends string | number> {
  id: T;
  label: string;
  hint?: string | null;
}

export function Segmented<T extends string | number>(props: {
  options: Option<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  label: string;
}) {
  const { options, value, onChange, disabled, label } = props;
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = o.id === value;
        return (
          <button
            key={String(o.id)}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(o.id)}
            className={[
              'min-w-[5.5rem] rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 disabled:cursor-not-allowed disabled:opacity-50',
              active
                ? 'border-orange-500 bg-orange-500/15 text-orange-300'
                : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-slate-500',
            ].join(' ')}
          >
            {o.label}
            {o.hint && (
              <span dir="ltr" className="block text-[11px] font-normal text-slate-400">
                {o.hint}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Toggle(props: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label: string;
  note?: string | null;
  /** Text shown next to the switch instead of כן/לא */
  text?: string;
  /** Colour class for the note (default: muted grey) */
  noteClassName?: string;
}) {
  const { checked, onChange, disabled, label, note, text, noteClassName } = props;
  return (
    <label className={`flex items-center gap-3 ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={[
          'relative h-6 w-11 shrink-0 rounded-full transition-colors',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed',
          checked ? 'bg-accent' : 'bg-slate-600',
        ].join(' ')}
      >
        {/* inset-inline-start: knob starts on the right in RTL and slides left when on */}
        <span
          className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all"
          style={{ insetInlineStart: checked ? '1.375rem' : '0.125rem' }}
        />
      </button>
      <span className="text-sm">
        {text ?? (checked ? 'כן' : 'לא')}
        {note && <span className={`ms-2 text-xs ${noteClassName ?? 'text-slate-400'}`}>{note}</span>}
      </span>
    </label>
  );
}

export function Field(props: { title: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-slate-800 bg-slate-800/30 p-4 ${props.className ?? ''}`}>
      <div className="mb-3 text-sm font-semibold text-slate-300">{props.title}</div>
      {props.children}
    </div>
  );
}

export function Notice(props: { tone?: 'warn' | 'info' | 'error'; children: ReactNode }) {
  const tone = props.tone ?? 'info';
  const cls = {
    warn: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
    info: 'border-slate-700 bg-slate-800/50 text-slate-300',
    error: 'border-red-500/40 bg-red-500/10 text-red-300',
  }[tone];
  return <div className={`rounded-lg border px-4 py-3 text-sm ${cls}`}>{props.children}</div>;
}

export function ProgressBar(props: { percent: number | null; indeterminate?: boolean }) {
  const ind = props.indeterminate || props.percent == null;
  return (
    <div className="h-3 overflow-hidden rounded-full bg-slate-700">
      <div
        className={`h-full rounded-full bg-orange-500 transition-[width] duration-300 ${ind ? 'animate-pulse' : ''}`}
        style={{ width: ind ? '100%' : `${props.percent}%`, opacity: ind ? 0.5 : 1 }}
      />
    </div>
  );
}

/**
 * "1:00 · 1280×720 · ללא שמע" with each part bidi-isolated, so numbers like 1280×720
 * don't get reordered to 720×1280 inside right-to-left text.
 */
export function MetaLine({ text }: { text: string }) {
  return (
    <>
      {text.split(' · ').map((part, i) => (
        <Fragment key={i}>
          {i > 0 && ' · '}
          <bdi dir={/^[\d\s:×.,/-]+$/.test(part) ? 'ltr' : undefined}>{part}</bdi>
        </Fragment>
      ))}
    </>
  );
}
