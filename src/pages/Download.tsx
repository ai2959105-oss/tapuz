import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download as DownloadIcon,
  FolderOpen,
  Gauge,
  ListVideo,
  Loader2,
  Play,
  Search,
  Terminal,
  User,
  X,
  XCircle,
} from 'lucide-react';
import type { DownloadDone, DownloadProgress, OutputFormat, Quality, VideoInfo } from '../vite-env';
import { Field, Segmented, Toggle } from '../components/ui';

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');

function formatClock(totalSeconds: number | null): string {
  if (totalSeconds == null || !Number.isFinite(totalSeconds)) return '—';
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function formatBytes(bytes: number | null): string | null {
  if (bytes == null || !Number.isFinite(bytes)) return null;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const formatSpeed = (bps: number | null) =>
  bps == null || !Number.isFinite(bps) ? '—' : `${(bps / 1024 ** 2).toFixed(2)} MB/s`;

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

type Status =
  | 'idle'
  | 'starting'
  | 'downloading'
  | 'processing'
  | 'cancelling'
  | 'done'
  | 'error'
  | 'cancelled';

const QUALITY_OPTIONS: { id: Quality; label: string; maxHeight: number | null }[] = [
  { id: 'best', label: 'הטובה ביותר', maxHeight: null },
  { id: '1080', label: '1080p', maxHeight: 1080 },
  { id: '720', label: '720p', maxHeight: 720 },
  { id: '480', label: '480p', maxHeight: 480 },
  { id: 'audio', label: 'אודיו בלבד', maxHeight: null },
];

const LOG_LIMIT = 500;

/** Approximate size for a quality choice, based on the formats yt-dlp reported. */
function sizeHint(info: VideoInfo | null, q: Quality): string | null {
  if (!info || info.isPlaylist) return null;
  const audio = info.formats.find((f) => f.quality === 'audio');
  const videos = info.formats.filter((f) => f.quality !== 'audio');
  let pick;
  if (q === 'audio') pick = audio;
  else {
    const max = QUALITY_OPTIONS.find((o) => o.id === q)?.maxHeight ?? Infinity;
    pick = videos.find((f) => parseInt(f.quality, 10) <= max);
  }
  const s = formatBytes(pick?.filesize ?? null);
  return s ? `~${s}` : null;
}

export default function Download() {
  const api = window.tapuz;

  const [url, setUrl] = useState('');
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  const [quality, setQuality] = useState<Quality>('best');
  const [format, setFormat] = useState<OutputFormat>('mp4');
  const [playlist, setPlaylist] = useState(false);
  const [subtitles, setSubtitles] = useState(false);
  const [outputDir, setOutputDir] = useState('');

  const [status, setStatus] = useState<Status>('idle');
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [result, setResult] = useState<DownloadDone | null>(null);
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null);
  const [log, setLog] = useState<string[]>([]);

  const downloadIdRef = useRef<string | null>(null);
  const checkSeq = useRef(0);
  const logRef = useRef<HTMLPreElement>(null);

  const audioOnly = quality === 'audio' || format === 'mp3';
  const busy = status === 'starting' || status === 'downloading' || status === 'processing' || status === 'cancelling';

  // Default output folder: Downloads\תפוז
  useEffect(() => {
    void api.getDefaultOutputDir().then(setOutputDir);
  }, [api]);

  // Download events from the main process
  useEffect(() => {
    const mine = (id: string) => id === downloadIdRef.current;
    const offs = [
      api.onDownloadProgress((e) => {
        if (!mine(e.downloadId)) return;
        // yt-dlp reports speed/ETA as NA for the first ticks of each file — keep the last known value
        setProgress((prev) => ({
          ...e,
          speed: e.speed ?? prev?.speed ?? null,
          eta: e.eta ?? prev?.eta ?? null,
        }));
        setStatus((s) => (s === 'cancelling' ? s : e.phase === 'processing' ? 'processing' : 'downloading'));
      }),
      api.onDownloadLog(({ line }) => {
        setLog((l) => (l.length >= LOG_LIMIT ? [...l.slice(-(LOG_LIMIT - 1)), line] : [...l, line]));
      }),
      api.onDownloadDone((e) => {
        if (!mine(e.downloadId)) return;
        downloadIdRef.current = null;
        setResult(e);
        setStatus('done');
      }),
      api.onDownloadError((e) => {
        if (!mine(e.downloadId)) return;
        downloadIdRef.current = null;
        if (e.cancelled) {
          setStatus('cancelled');
        } else {
          setError({ message: e.error, detail: e.detail });
          setStatus('error');
        }
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [api]);

  // Keep the log scrolled to the bottom
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log]);

  const onUrlChange = (value: string) => {
    setUrl(value);
    checkSeq.current++; // invalidate any in-flight check
    setChecking(false);
    setInfo(null);
    setCheckError(null);
  };

  const check = async (target = url) => {
    const u = target.trim();
    if (!u) return;
    const seq = ++checkSeq.current;
    setChecking(true);
    setCheckError(null);
    setInfo(null);
    setThumbFailed(false);

    const res = await api.fetchVideoInfo(u);
    if (seq !== checkSeq.current) return; // URL changed meanwhile
    setChecking(false);
    if (res.ok) {
      setInfo(res.info);
      setPlaylist(res.info.isPlaylist);
      if (!res.info.hasSubtitles) setSubtitles(false);
    } else {
      setCheckError(res.error);
      if (res.detail) setLog((l) => [...l, res.detail!]);
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text').trim();
    if (!/^https?:\/\//i.test(text)) return;
    e.preventDefault();
    onUrlChange(text);
    void check(text);
  };

  // Quality and format are linked: "audio only" ⇔ MP3
  const selectQuality = (q: Quality) => {
    setQuality(q);
    setFormat(q === 'audio' ? 'mp3' : 'mp4');
  };
  const selectFormat = (f: OutputFormat) => {
    setFormat(f);
    if (f === 'mp3') setQuality('audio');
    else if (quality === 'audio') setQuality('best');
  };

  const chooseFolder = async () => {
    const dir = await api.selectOutputDir(outputDir);
    if (dir) setOutputDir(dir);
  };

  const start = async () => {
    if (!url.trim() || busy || !outputDir) return;
    setStatus('starting');
    setProgress(null);
    setResult(null);
    setError(null);
    setLog([]);

    const res = await api.download({
      url: url.trim(),
      outputDir,
      quality,
      format,
      playlist,
      subtitles: subtitles && !audioOnly,
      subtitleLang: 'he,ar,en',
    });
    if (res.ok) {
      downloadIdRef.current = res.downloadId;
    } else {
      setError({ message: res.error, detail: res.detail });
      setStatus('error');
    }
  };

  const cancel = async () => {
    const id = downloadIdRef.current;
    if (!id) return;
    setStatus('cancelling');
    await api.cancelDownload(id);
  };

  const subtitlesNote = audioOnly
    ? 'לא זמין באודיו בלבד'
    : info && !info.isPlaylist && !info.hasSubtitles
      ? 'אין כתוביות בסרטון הזה'
      : info?.hasSubtitles
        ? `קיימות: ${info.subtitleLangs.slice(0, 6).join(', ')}${info.subtitleLangs.length > 6 ? '…' : ''}`
        : 'עברית, ערבית, אנגלית — אם קיימות';
  // Language lists are metadata → highlight them; "unavailable" notes stay grey
  const subtitlesNoteIsLangs = !audioOnly && !(info && !info.isPlaylist && !info.hasSubtitles);

  const statusLabel: Record<Status, string> = {
    idle: '',
    starting: 'מתחיל… מאחזר את פרטי הסרטון',
    downloading: 'מוריד…',
    processing: audioOnly ? 'ממיר ל-MP3…' : 'ממזג וידאו ואודיו…',
    cancelling: 'מבטל…',
    done: 'ההורדה הושלמה',
    error: 'ההורדה נכשלה',
    cancelled: 'ההורדה בוטלה',
  };

  const percent = progress?.percent ?? null;
  const indeterminate = status === 'starting' || status === 'processing' || (busy && percent == null);

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-4">
      <div>
        <h2 className="text-3xl font-extrabold text-white">הורדת סרטונים</h2>
        <p className="mt-1 text-sm text-slate-400">YouTube · Instagram · TikTok · Facebook · X</p>
      </div>

      {/* URL input */}
      <form
        className="flex gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void check();
        }}
      >
        <input
          type="url"
          dir="ltr"
          value={url}
          onChange={(e) => onUrlChange(e.target.value)}
          onPaste={onPaste}
          disabled={busy}
          placeholder="הדבק קישור כאן"
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-800/70 px-4 py-3.5 text-left text-base text-slate-100 placeholder:text-right placeholder:text-slate-500 focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!url.trim() || checking || busy}
          className="flex items-center gap-2 rounded-xl border border-slate-600 bg-slate-800 px-6 font-semibold text-slate-100 transition-colors hover:border-accent/50 hover:text-accent-light disabled:cursor-not-allowed disabled:opacity-50"
        >
          {checking ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}
          בדוק
        </button>
      </form>

      {checkError && (
        <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <XCircle className="h-5 w-5 shrink-0" />
          {checkError}
        </div>
      )}

      {/* Video info card */}
      {checking && (
        <div className="flex animate-pulse gap-4 rounded-xl border border-slate-800 bg-slate-800/30 p-4">
          <div className="aspect-video w-48 shrink-0 rounded-lg bg-slate-700" />
          <div className="flex-1 space-y-3 py-2">
            <div className="h-5 w-3/4 rounded bg-slate-700" />
            <div className="h-4 w-1/3 rounded bg-slate-700" />
            <div className="text-xs text-slate-500">בודק את הקישור…</div>
          </div>
        </div>
      )}

      {info && (
        <div className="flex gap-4 rounded-xl border border-slate-800 bg-slate-800/30 p-4">
          <div className="relative aspect-video w-48 shrink-0 overflow-hidden rounded-lg bg-slate-700">
            {info.thumbnail && !thumbFailed ? (
              <img
                src={info.thumbnail}
                alt=""
                referrerPolicy="no-referrer"
                onError={() => setThumbFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-slate-500">
                <Play className="h-10 w-10" />
              </div>
            )}
            {info.duration != null && !info.isPlaylist && (
              <span dir="ltr" className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-xs text-white">
                {formatClock(info.duration)}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <h3 className="line-clamp-2 text-lg font-bold text-white" dir="auto">
              {info.title}
            </h3>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-400">
              {info.uploader && (
                <span className="flex items-center gap-1.5">
                  <User className="h-4 w-4" />
                  <bdi>{info.uploader}</bdi>
                </span>
              )}
              {info.duration != null && (
                <span className="flex items-center gap-1.5">
                  <Clock className="h-4 w-4" />
                  <span dir="ltr">{formatClock(info.duration)}</span>
                </span>
              )}
              {info.isPlaylist && (
                <span className="flex items-center gap-1.5 text-orange-300">
                  <ListVideo className="h-4 w-4" />
                  פלייליסט · {info.playlistCount ?? '?'} סרטונים
                </span>
              )}
              {info.extractor && (
                <span className="rounded bg-slate-700/70 px-2 py-0.5 text-xs text-slate-300">{info.extractor}</span>
              )}
            </div>
            {info.playlistAvailable && (
              <p className="text-xs text-slate-400">
                הקישור שייך גם לפלייליסט — הפעל "פלייליסט" כדי להוריד את כולו.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Options */}
      <div className="grid gap-4 md:grid-cols-2">
        <Field title="איכות">
          <Segmented
            label="איכות"
            value={quality}
            onChange={selectQuality}
            disabled={busy}
            options={QUALITY_OPTIONS.map((o) => ({ id: o.id, label: o.label, hint: sizeHint(info, o.id) }))}
          />
        </Field>
        <Field title="פורמט">
          <Segmented
            label="פורמט"
            value={format}
            onChange={selectFormat}
            disabled={busy}
            options={[
              { id: 'mp4', label: 'MP4 (וידאו)' },
              { id: 'mp3', label: 'MP3 (אודיו)' },
            ]}
          />
        </Field>
        <Field title="פלייליסט">
          <Toggle
            label="פלייליסט"
            checked={playlist}
            onChange={setPlaylist}
            disabled={busy}
            note={playlist ? 'יורדו כל הסרטונים ברשימה' : 'יורד סרטון בודד'}
          />
        </Field>
        <Field title="כתוביות">
          <Toggle
            label="כתוביות"
            checked={subtitles && !audioOnly}
            onChange={setSubtitles}
            disabled={busy || audioOnly || (!!info && !info.isPlaylist && !info.hasSubtitles)}
            note={subtitlesNote}
            noteClassName={subtitlesNoteIsLangs ? 'text-accent-light' : undefined}
          />
        </Field>
      </div>

      {/* Output folder */}
      <Field title="תיקיית פלט">
        <div className="flex items-center gap-3">
          <div
            dir="ltr"
            title={outputDir}
            className="min-w-0 flex-1 truncate rounded-lg border border-slate-700 bg-slate-900/60 px-3 py-2 text-left font-mono text-sm text-slate-300"
          >
            {outputDir || '…'}
          </div>
          <button
            type="button"
            onClick={chooseFolder}
            disabled={busy}
            className="flex shrink-0 items-center gap-2 rounded-lg border border-slate-600 bg-slate-800 px-4 py-2 text-sm font-medium transition-colors hover:border-accent/50 hover:text-accent-light disabled:opacity-50"
          >
            <FolderOpen className="h-4 w-4" />
            בחר תיקייה
          </button>
        </div>
      </Field>

      {/* Download button */}
      <button
        type="button"
        onClick={start}
        disabled={!url.trim() || busy || !outputDir}
        className="flex w-full items-center justify-center gap-3 rounded-xl bg-orange-500 py-4 text-xl font-bold text-white shadow-lg shadow-orange-500/20 transition-colors hover:bg-orange-600 active:bg-orange-700 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 disabled:shadow-none"
      >
        {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <DownloadIcon className="h-6 w-6" />}
        {busy ? 'מוריד…' : 'הורד'}
      </button>

      {/* Progress */}
      {status !== 'idle' && (
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-800/30 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold">
              {status === 'done' && <CheckCircle2 className="h-5 w-5 text-accent-light" />}
              {status === 'error' && <XCircle className="h-5 w-5 text-red-400" />}
              {status === 'cancelled' && <X className="h-5 w-5 text-slate-400" />}
              {busy && <Loader2 className="h-5 w-5 animate-spin text-orange-400" />}
              <span>{statusLabel[status]}</span>
              {progress?.playlistIndex != null && progress.playlistCount != null && busy && (
                <span className="text-sm font-normal text-slate-400">
                  · פריט {progress.playlistIndex} מתוך {progress.playlistCount}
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

          {(busy || status === 'done') && (
            <div className="h-3 overflow-hidden rounded-full bg-slate-700">
              {status === 'done' ? (
                <div className="h-full w-full rounded-full bg-accent transition-colors duration-500" />
              ) : (
                <div
                  className={`h-full rounded-full bg-brand transition-[width,background-color] duration-300 ${indeterminate ? 'animate-pulse' : ''}`}
                  style={{ width: indeterminate ? '100%' : `${percent ?? 0}%`, opacity: indeterminate ? 0.5 : 1 }}
                />
              )}
            </div>
          )}

          {busy && (
            <>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-300">
                <span className="text-lg font-bold text-orange-400" dir="ltr">
                  {percent != null && status === 'downloading' ? `${percent.toFixed(1)}%` : '—'}
                </span>
                <span className="flex items-center gap-1.5">
                  <Gauge className="h-4 w-4 text-slate-400" />
                  מהירות: <span dir="ltr">{status === 'downloading' ? formatSpeed(progress?.speed ?? null) : '—'}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-slate-400" />
                  זמן נותר: <span dir="ltr">{status === 'downloading' ? formatClock(progress?.eta ?? null) : '—'}</span>
                </span>
                {progress?.totalBytes != null && (
                  <span className="text-slate-400" dir="ltr">
                    {formatBytes(progress.downloadedBytes)} / {formatBytes(progress.totalBytes)}
                  </span>
                )}
              </div>
              {progress?.filename && (
                <div className="truncate text-xs text-slate-400" dir="auto" title={progress.filename}>
                  {progress.filename}
                </div>
              )}
            </>
          )}

          {status === 'done' && result && (
            <div className="space-y-3">
              {result.warning && (
                <div className="flex items-center gap-2 text-sm text-amber-300">
                  <AlertTriangle className="h-4 w-4" />
                  {result.warning}
                </div>
              )}
              <div className="text-sm text-slate-300">
                {result.files.length > 1 ? (
                  <>הורדו {result.files.length} קבצים לתיקייה.</>
                ) : (
                  <bdi className="break-all">{baseName(result.outputPath)}</bdi>
                )}
              </div>
              <div className="flex gap-2">
                {result.files.length === 1 && (
                  <button
                    type="button"
                    onClick={() => void api.openFile(result.outputPath)}
                    className="flex items-center gap-1.5 rounded-lg border border-accent px-4 py-2 text-sm font-semibold text-accent-light transition-colors hover:bg-accent/10 hover:text-white"
                  >
                    <Play className="h-4 w-4" />
                    פתח קובץ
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

          {status === 'cancelled' && (
            <div className="text-sm text-slate-400">התהליך נעצר והקבצים החלקיים נמחקו.</div>
          )}
        </div>
      )}

      {/* Raw yt-dlp log */}
      {log.length > 0 && (
        <details className="group rounded-xl border border-slate-800 bg-slate-950/50">
          <summary className="flex cursor-pointer select-none items-center gap-2 px-4 py-2.5 text-sm text-slate-400 hover:text-slate-200">
            <Terminal className="h-4 w-4" />
            לוג טכני (yt-dlp) · {log.length} שורות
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
