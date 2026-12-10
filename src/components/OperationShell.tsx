import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FolderOpen,
  Gauge,
  Loader2,
  Play,
  RotateCcw,
  Terminal,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { JobDone, JobError, JobProgress, JobStart, TapuzAPI } from '../vite-env';
import { baseName, formatClock, isImage } from '../lib/format';
import { Field, ProgressBar } from './ui';

type Status = 'idle' | 'starting' | 'running' | 'cancelling' | 'done' | 'error' | 'cancelled';

const LOG_LIMIT = 400;

type Unsub = () => void;
/** Which main → renderer channels carry this shell's job events. */
export interface JobEvents {
  onProgress: (cb: (e: JobProgress) => void) => Unsub;
  onLog: (cb: (e: { jobId: string; line: string }) => void) => Unsub;
  onDone: (cb: (e: JobDone) => void) => Unsub;
  onError: (cb: (e: JobError) => void) => Unsub;
}
const ffmpegEvents = (api: TapuzAPI): JobEvents => ({
  onProgress: api.onJobProgress,
  onLog: api.onJobLog,
  onDone: api.onJobDone,
  onError: api.onJobError,
});
export const transcribeEvents = (api: TapuzAPI): JobEvents => ({
  onProgress: api.onTranscribeProgress,
  onLog: api.onTranscribeLog,
  onDone: api.onTranscribeDone,
  onError: api.onTranscribeError,
});

/**
 * Shared layout for every ffmpeg operation tab:
 *   1. input  2. parameters  3. run button  4. progress  5. output  6. raw log
 * Owns the job lifecycle (start → ffmpeg:* events → done/error/cancel) and the output folder.
 */
export default function OperationShell(props: {
  input: ReactNode;
  params?: ReactNode;
  actionLabel: string;
  actionIcon: LucideIcon;
  /** Disabled-reason shown under the button; null/undefined → can run */
  blocker?: string | null;
  onRun: (outputDir: string) => JobStart;
  /** Default: ffmpeg:* events */
  events?: JobEvents;
  /** Shown just above the run button (e.g. an estimated run time) */
  beforeAction?: ReactNode;
  /** Called once when the job finishes successfully */
  onDone?: (e: JobDone) => void;
  /** Shown under the result (e.g. a subtitle editor) */
  afterResult?: ReactNode;
  logLabel?: string;
  /** Hide the output-folder row (the tab saves elsewhere, e.g. after editing) */
  hideOutputDir?: boolean;
}) {
  const { input, params, actionLabel, actionIcon: ActionIcon, blocker, onRun, beforeAction, afterResult } = props;
  const api = window.tapuz;
  const events = props.events ?? ffmpegEvents(api);
  const onDoneRef = useRef(props.onDone);
  onDoneRef.current = props.onDone;

  const [outputDir, setOutputDir] = useState(''); // '' → next to the source file
  const [status, setStatus] = useState<Status>('idle');
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [result, setResult] = useState<JobDone | null>(null);
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const jobRef = useRef<string | null>(null);
  const logRef = useRef<HTMLPreElement>(null);

  const busy = status === 'starting' || status === 'running' || status === 'cancelling';

  useEffect(() => {
    const mine = (id: string) => id === jobRef.current;
    const offs = [
      events.onProgress((e) => {
        if (!mine(e.jobId)) return;
        setProgress(e);
        setStatus((s) => (s === 'cancelling' ? s : 'running'));
      }),
      events.onLog((e) => {
        if (!mine(e.jobId)) return;
        setLog((l) => (l.length >= LOG_LIMIT ? [...l.slice(-(LOG_LIMIT - 1)), e.line] : [...l, e.line]));
      }),
      events.onDone((e) => {
        if (!mine(e.jobId)) return;
        jobRef.current = null;
        setResult(e);
        setStatus('done');
        onDoneRef.current?.(e);
      }),
      events.onError((e) => {
        if (!mine(e.jobId)) return;
        jobRef.current = null;
        if (e.cancelled) setStatus('cancelled');
        else {
          setError({ message: e.error, detail: e.detail });
          setStatus('error');
        }
      }),
    ];
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- channels are fixed for the shell's lifetime
  }, [api]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log]);

  const run = async () => {
    if (busy || blocker) return;
    setStatus('starting');
    setProgress(null);
    setResult(null);
    setError(null);
    setLog([]);
    const res = await onRun(outputDir);
    if (res.ok) jobRef.current = res.jobId;
    else {
      setError({ message: res.error, detail: res.detail });
      setStatus('error');
    }
  };

  const cancel = async () => {
    if (!jobRef.current) return;
    setStatus('cancelling');
    await api.cancelJob(jobRef.current);
  };

  const chooseDir = async () => {
    const d = await api.selectOutputDir(outputDir || undefined);
    if (d) setOutputDir(d);
  };

  const statusLabel: Record<Status, string> = {
    idle: '',
    starting: 'מתחיל…',
    running: 'מעבד…',
    cancelling: 'מבטל…',
    done: 'הסתיים בהצלחה',
    error: 'הפעולה נכשלה',
    cancelled: 'הפעולה בוטלה',
  };

  return (
    <div className="space-y-4">
      {/* 1. Input */}
      <Field title="קלט">
        <div className="space-y-3">{input}</div>
      </Field>

      {/* 2. Parameters */}
      {params && (
        <Field title="הגדרות">
          <div className="space-y-4">{params}</div>
        </Field>
      )}

      {/* Output folder */}
      <div className={`${props.hideOutputDir ? 'hidden' : 'flex'} flex-wrap items-center gap-2 text-sm text-slate-400`}>
        <FolderOpen className="h-4 w-4" />
        שמירה ב:
        {outputDir ? (
          <bdi dir="ltr" className="max-w-md truncate font-mono text-xs text-slate-300" title={outputDir}>
            {outputDir}
          </bdi>
        ) : (
          <span className="text-slate-300">אותה תיקייה של הקובץ המקורי</span>
        )}
        <button type="button" onClick={chooseDir} disabled={busy} className="text-orange-400 hover:underline disabled:opacity-50">
          שנה
        </button>
        {outputDir && (
          <button
            type="button"
            onClick={() => setOutputDir('')}
            disabled={busy}
            title="חזרה לתיקיית המקור"
            className="text-slate-400 hover:text-white disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* 3. Run */}
      {beforeAction}
      <div>
        <button
          type="button"
          onClick={run}
          disabled={busy || !!blocker}
          className="flex w-full items-center justify-center gap-3 rounded-xl bg-orange-500 py-3.5 text-lg font-bold text-white shadow-lg shadow-orange-500/20 transition-colors hover:bg-orange-600 active:bg-orange-700 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 disabled:shadow-none"
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ActionIcon className="h-5 w-5" />}
          {busy ? 'מעבד…' : actionLabel}
        </button>
        {blocker && !busy && <p className="mt-2 text-center text-xs text-slate-500">{blocker}</p>}
      </div>

      {/* 4–5. Progress & output */}
      {status !== 'idle' && (
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-800/30 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold">
              {status === 'done' && <CheckCircle2 className="h-5 w-5 text-accent-light" />}
              {status === 'error' && <XCircle className="h-5 w-5 text-red-400" />}
              {status === 'cancelled' && <X className="h-5 w-5 text-slate-400" />}
              {busy && <Loader2 className="h-5 w-5 animate-spin text-orange-400" />}
              <span>{statusLabel[status]}</span>
              {busy && progress?.step != null && (
                <span className="text-sm font-normal text-slate-400">
                  · חלק {progress.step} מתוך {progress.steps}
                </span>
              )}
            </div>
            {busy && (
              <button
                type="button"
                onClick={cancel}
                disabled={status === 'cancelling'}
                className="flex items-center gap-1.5 rounded-lg border border-red-500/50 px-3 py-1.5 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
                בטל
              </button>
            )}
          </div>

          {busy && (
            <>
              <ProgressBar percent={progress?.percent ?? null} indeterminate={status === 'starting'} />
              <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-300">
                <span className="text-lg font-bold text-orange-400" dir="ltr">
                  {progress?.percent != null ? `${progress.percent.toFixed(0)}%` : '—'}
                </span>
                <span className="flex items-center gap-1.5">
                  <Gauge className="h-4 w-4 text-slate-400" />
                  מהירות: <span dir="ltr">{progress?.speed != null ? `${progress.speed.toFixed(1)}x` : '—'}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-slate-400" />
                  זמן נותר: <span dir="ltr">{formatClock(progress?.eta)}</span>
                </span>
              </div>
            </>
          )}

          {status === 'done' && result && (
            <div className="space-y-3">
              {result.warning && (
                <div className="flex items-start gap-2 text-sm text-amber-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {result.warning}
                </div>
              )}
              {result.files.length === 1 && isImage(result.outputPath) && (
                <img
                  src={api.mediaUrl(result.outputPath)}
                  alt=""
                  className="max-h-56 rounded-lg border border-slate-700"
                />
              )}
              <ul className="space-y-1 text-sm text-slate-300">
                {result.files.map((f) => (
                  <li key={f} className="flex items-center gap-2">
                    <span className="text-accent-light">✓</span>
                    <bdi className="break-all">{baseName(f)}</bdi>
                    {result.files.length > 1 && (
                      <button type="button" onClick={() => void api.openFile(f)} className="text-xs text-orange-400 hover:underline">
                        פתח
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                {result.files.length === 1 && (
                  <button
                    type="button"
                    onClick={() => void api.openFile(result.outputPath)}
                    className="flex items-center gap-1.5 rounded-lg border border-accent px-4 py-2 text-sm font-semibold text-accent-light transition-colors hover:bg-accent/10 hover:text-white"
                  >
                    <Play className="h-4 w-4" />
                    פתח
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void api.showInFolder(result.outputPath)}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-600 px-4 py-2 text-sm font-medium transition-colors hover:border-accent/50 hover:text-accent-light"
                >
                  <FolderOpen className="h-4 w-4" />
                  הצג בתיקייה
                </button>
              </div>
            </div>
          )}

          {status === 'error' && error && (
            <div className="space-y-1">
              <div className="text-sm text-red-300">{error.message}</div>
              {error.detail && (
                <div dir="ltr" className="break-all text-left font-mono text-xs text-slate-500">
                  {error.detail}
                </div>
              )}
            </div>
          )}

          {status === 'cancelled' && <div className="text-sm text-slate-400">התהליך נעצר והקבצים החלקיים נמחקו.</div>}
        </div>
      )}

      {status === 'done' && afterResult}

      {/* 6. Raw log */}
      {log.length > 0 && (
        <details className="rounded-xl border border-slate-800 bg-slate-950/50">
          <summary className="flex cursor-pointer select-none items-center gap-2 px-4 py-2.5 text-sm text-slate-400 hover:text-slate-200">
            <Terminal className="h-4 w-4" />
            לוג טכני ({props.logLabel ?? 'ffmpeg'}) · {log.length} שורות
          </summary>
          <pre
            ref={logRef}
            dir="ltr"
            className="max-h-56 overflow-auto whitespace-pre-wrap break-all border-t border-slate-800 px-4 py-3 text-left font-mono text-[11px] leading-relaxed text-slate-400"
          >
            {log.join('\n')}
          </pre>
        </details>
      )}
    </div>
  );
}
