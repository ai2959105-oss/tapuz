import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  AlertCircle,
  Captions,
  CheckCircle2,
  Clapperboard,
  Clock,
  Download as DownloadIcon,
  FileDown,
  FolderOpen,
  Loader2,
  Music,
  Pencil,
  Pin,
  RefreshCw,
  Save,
  Subtitles as SubtitlesIcon,
  Trash2,
  X,
} from 'lucide-react';
import Tabs from '../components/Tabs';
import OperationShell, { transcribeEvents } from '../components/OperationShell';
import FilePicker from '../components/FilePicker';
import { SourceInput, sourceBlocker, useSource } from '../components/Source';
import { Field, Notice, Segmented, Toggle } from '../components/ui';
import { useWhisperModels, type WhisperModels } from '../hooks/useWhisperModels';
import { baseName, describeDuration, formatBytes, pauseAllMedia } from '../lib/format';
import {
  DEFAULT_STYLE,
  estimateSeconds,
  MODEL_INFO,
  overlayTextStyle,
  parseCues,
  parseSRT,
  PREVIEW_BURN_STYLE,
  previewStyles,
  splitLongCues,
  type Cue,
} from '../lib/subtitles';
import type { SubFormat, SubLanguage, SubtitleStyle, WhisperModel } from '../vite-env';

const MODELS: WhisperModel[] = ['tiny', 'base', 'small', 'medium', 'large'];

/** "הצמד לוידאו": tab 1 hands the video + its edited SRT (a temp file) to the burn-in tab. */
interface Handoff {
  video: string;
  srt: string;
  /** New on every click, so pressing again after more edits re-applies */
  id: number;
}

// ---------------------------------------------------------------------------
// Model picker
// ---------------------------------------------------------------------------

function ModelPicker({ models, value, onChange, disabled }: {
  models: WhisperModels;
  value: WhisperModel;
  onChange: (m: WhisperModel) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="מודל תמלול" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {MODELS.map((m) => {
        const info = MODEL_INFO[m];
        const installed = models.installed.includes(m);
        const dl = models.downloads[m];
        const err = models.errors[m];
        const active = value === m;
        const pct = dl?.progress?.percent ?? null;
        return (
          <div
            key={m}
            className={[
              'rounded-lg border px-3 py-2.5 transition-colors',
              active && installed ? 'border-orange-500 bg-orange-500/15' : 'border-slate-700 bg-slate-800/60',
            ].join(' ')}
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled || !installed}
                onClick={() => onChange(m)}
                title={installed ? undefined : 'המודל לא הותקן — הורד אותו קודם'}
                className="min-w-0 flex-1 text-start disabled:cursor-not-allowed"
              >
                <div className={`flex items-center gap-1.5 font-semibold ${installed ? (active ? 'text-orange-300' : 'text-slate-100') : 'text-slate-500'}`}>
                  {installed && (
                    <span
                      className="h-2 w-2 shrink-0 rounded-full bg-accent shadow-[0_0_6px] shadow-accent/70"
                      title="מותקן"
                      aria-label="מותקן"
                    />
                  )}
                  {info.label}
                  <span className="ms-2 text-xs font-normal text-slate-400">{info.hint}</span>
                </div>
                <div className="text-[11px] text-slate-500">
                  <bdi dir="ltr">~{info.factor}×</bdi> מאורך הקובץ ·{' '}
                  <bdi dir="ltr">{formatBytes((models.sizes[m] ?? 0) * 1024 * 1024)}</bdi>
                </div>
              </button>
              {installed ? (
                m !== 'base' &&
                !active && (
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm(`למחוק את המודל ${info.label}?`)) void models.remove(m);
                    }}
                    disabled={disabled}
                    title="מחק מודל"
                    aria-label={`מחק את המודל ${info.label}`}
                    className="rounded p-1 text-slate-500 hover:bg-slate-700 hover:text-red-300 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )
              ) : dl ? (
                <button
                  type="button"
                  onClick={() => void models.cancel(m)}
                  disabled={!dl.jobId}
                  title="בטל הורדה"
                  aria-label="בטל הורדה"
                  className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-red-300 disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void models.download(m)}
                  className="flex shrink-0 items-center gap-1 rounded-md bg-slate-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-orange-500"
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  הורד
                </button>
              )}
            </div>
            {dl && (
              <div className="mt-2 space-y-1">
                <div className="h-1.5 overflow-hidden rounded-full bg-slate-700">
                  <div
                    className={`h-full rounded-full bg-orange-500 transition-[width] duration-300 ${pct == null ? 'w-full animate-pulse opacity-50' : ''}`}
                    style={pct == null ? undefined : { width: `${pct}%` }}
                  />
                </div>
                <div dir="ltr" className="flex justify-between text-[10px] text-slate-400">
                  <span>{pct != null ? `${pct.toFixed(0)}%` : '…'}</span>
                  <span>
                    {formatBytes(dl.progress?.downloadedBytes ?? 0)}
                    {dl.progress?.totalBytes ? ` / ${formatBytes(dl.progress.totalBytes)}` : ''}
                    {dl.progress?.speed ? ` · ${formatBytes(dl.progress.speed)}/s` : ''}
                  </span>
                </div>
              </div>
            )}
            {err && <div className="mt-1 text-xs text-red-300">{err}</div>}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared: where the picture sits inside a <video> (object-fit: contain letterboxes it)
// ---------------------------------------------------------------------------

type PicRect = { top: number; left: number; width: number; height: number };

/** `whole`: no video track (audio file) → the whole element is the "picture". */
function usePictureRect(ref: RefObject<HTMLVideoElement | null>, key: unknown, whole = false): PicRect | null {
  const [rect, setRect] = useState<PicRect | null>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const measure = () => {
      const W = v.clientWidth;
      const H = v.clientHeight;
      if (!W || !H) return;
      if (!v.videoWidth || !v.videoHeight) {
        if (whole) setRect({ left: 0, top: 0, width: W, height: H });
        return;
      }
      const s = Math.min(W / v.videoWidth, H / v.videoHeight);
      const width = v.videoWidth * s;
      const height = v.videoHeight * s;
      setRect({ left: (W - width) / 2, top: (H - height) / 2, width, height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(v);
    v.addEventListener('loadedmetadata', measure);
    return () => {
      ro.disconnect();
      v.removeEventListener('loadedmetadata', measure);
    };
  }, [ref, key, whole]);
  return rect;
}

// ---------------------------------------------------------------------------
// Tab 1 result: live preview + SRT editor
// ---------------------------------------------------------------------------

/** Height of Chromium's native media controls — the subtitle steps above them while they show. */
const CONTROLS_LIFT = 44;

/**
 * The cue at the playhead, drawn over the picture. Its own component so the per-frame time updates
 * (requestAnimationFrame while playing — timeupdate alone fires only ~4×/s) re-render just this.
 */
function CueOverlay({ videoRef, cues, rect, hover }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  cues: Cue[];
  rect: PicRect;
  hover: boolean;
}) {
  const [time, setTime] = useState(0);
  const [paused, setPaused] = useState(true);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let raf = 0;
    const tick = () => {
      setTime(v.currentTime);
      if (!v.paused) raf = requestAnimationFrame(tick);
    };
    const onPlay = () => {
      setPaused(false);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setPaused(true);
      setTime(v.currentTime);
    };
    const onTime = () => setTime(v.currentTime);
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('ended', onPause);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('seeked', onTime);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('ended', onPause);
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('seeked', onTime);
    };
  }, [videoRef]);

  const cue = cues.find((c) => time >= c.start && time < c.end);
  if (!cue) return null;
  const lift = paused || hover ? CONTROLS_LIFT : 0;
  return (
    <div className="pointer-events-none absolute overflow-hidden" style={rect}>
      <div
        data-testid="cue-overlay"
        className="absolute"
        style={{
          bottom: `calc(8% + ${lift}px)`,
          left: '50%',
          transform: 'translateX(-50%)',
          width: 'max-content',
          maxWidth: '92%',
          transition: 'bottom 150ms ease-out',
          ...overlayTextStyle(rect.height),
        }}
      >
        {cue.text.split('\n').map((line, i) => (
          // Each line picks its own direction from its letters (Hebrew/Arabic → RTL)
          <div key={i} dir="auto" style={{ unicodeBidi: 'plaintext' }}>
            {line}
          </div>
        ))}
      </div>
    </div>
  );
}

function LivePreview({ source, hasVideo, initialSrt, warning, onBurn, onRestart }: {
  source: string;
  hasVideo: boolean;
  initialSrt: string;
  warning?: string;
  onBurn: (srtPath: string) => void;
  onRestart: () => void;
}) {
  const api = window.tapuz;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [text, setText] = useState(initialSrt);
  const [savedText, setSavedText] = useState<string | null>(null);
  const [busy, setBusy] = useState<'burn' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState(false);
  const hoverTimer = useRef<number>();
  const rect = usePictureRect(videoRef, failed, true);

  // Re-parse on every keystroke (no debounce); an invalid edit keeps showing the last valid cues
  const parsed = useMemo(() => parseSRT(text), [text]);
  const lastGood = useRef<Cue[]>([]);
  if (parsed.ok) lastGood.current = parsed.cues;

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  // Chromium hides the controls ~2.5 s after the mouse stops moving
  const poke = () => {
    setHover(true);
    clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setHover(false), 2500);
  };

  const burn = async () => {
    setBusy('burn');
    setError(null);
    const r = await api.saveSubtitleTemp(text, source);
    setBusy(null);
    if (r.ok) onBurn(r.path);
    else setError(r.error);
  };

  const download = async () => {
    setBusy('save');
    setError(null);
    const r = await api.saveSubtitleAs(text, source);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    if (r.path) {
      setSavedText(text);
      setToast(r.path);
    }
  };

  const restart = () => {
    if (text !== (savedText ?? initialSrt) && !confirm('לחזור למסך התמלול? העריכות שלא נשמרו יאבדו.')) return;
    onRestart();
  };

  return (
    <div className="space-y-4">
      {warning && <Notice tone="warn">{warning}</Notice>}

      <Field title={<span className="flex items-center gap-2"><Clapperboard className="h-4 w-4" /> תצוגה מקדימה</span>}>
        {failed ? (
          <Notice>אין תצוגה מקדימה לפורמט הזה — אפשר עדיין לערוך, להצמיד לווידאו ולהוריד את הכתוביות.</Notice>
        ) : (
          <div
            className="relative w-full overflow-hidden rounded-lg bg-black"
            style={{ height: 'min(56vh, 504px)' }}
            onMouseMove={poke}
            onMouseLeave={() => {
              clearTimeout(hoverTimer.current);
              setHover(false);
            }}
          >
            {!hasVideo && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-700">
                <Music className="h-16 w-16" />
                <bdi className="max-w-[80%] truncate text-sm">{baseName(source)}</bdi>
              </div>
            )}
            <video
              ref={videoRef}
              src={api.mediaUrl(source)}
              controls
              // The overlay lives outside the <video>, so native fullscreen / picture-in-picture would lose it
              controlsList="nofullscreen nodownload noremoteplayback"
              disablePictureInPicture
              preload="metadata"
              dir="ltr"
              onError={() => setFailed(true)}
              className="absolute inset-0 h-full w-full"
            />
            {rect && <CueOverlay videoRef={videoRef} cues={lastGood.current} rect={rect} hover={hover} />}
          </div>
        )}
      </Field>

      <Field
        title={
          <span className="flex items-center gap-2">
            <Pencil className="h-4 w-4" /> עריכת הכתוביות (SRT)
            {!parsed.ok && (
              <span role="alert" title={parsed.error} className="flex items-center gap-1 text-xs font-normal text-red-400">
                <AlertCircle className="h-4 w-4" />
                {parsed.error}
              </span>
            )}
          </span>
        }
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          dir="auto"
          spellCheck={false}
          aria-label="תוכן קובץ הכתוביות"
          aria-invalid={!parsed.ok}
          className={`h-72 w-full resize-y rounded-lg border bg-slate-950/60 p-3 font-mono text-sm leading-relaxed text-slate-100 focus:outline-none ${
            parsed.ok ? 'border-slate-700 focus:border-orange-500' : 'border-red-500/70'
          }`}
          style={{ unicodeBidi: 'plaintext' }}
        />
        <p className="mt-1 text-xs text-slate-500">
          {parsed.ok ? `${parsed.cues.length} כתוביות · ` : ''}כל שינוי מופיע מיד בתצוגה המקדימה
        </p>
      </Field>

      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={burn}
          disabled={!!busy || !parsed.ok || !hasVideo}
          className="flex items-center justify-center gap-2 rounded-xl bg-orange-500 py-3 text-base font-bold text-white shadow-lg shadow-orange-500/20 hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 disabled:shadow-none"
        >
          {busy === 'burn' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Pin className="h-5 w-5" />}
          הצמד לוידאו (burn-in)
        </button>
        <button
          type="button"
          onClick={download}
          disabled={!!busy || !parsed.ok}
          className="flex items-center justify-center gap-2 rounded-xl border border-slate-600 py-3 text-base font-bold text-slate-100 transition-colors hover:border-accent/50 hover:text-accent-light disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === 'save' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Save className="h-5 w-5" />}
          הורד SRT בלבד
        </button>
      </div>
      {(!parsed.ok || !hasVideo) && (
        <p className="text-center text-xs text-slate-500">
          {!parsed.ok ? 'תקן את השגיאה בכתוביות כדי לשמור' : 'זה קובץ אודיו — אין וידאו להצמיד אליו כתוביות, אבל אפשר להוריד SRT'}
        </p>
      )}

      <button
        type="button"
        onClick={restart}
        className="flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:border-slate-500 hover:text-white"
      >
        <RefreshCw className="h-4 w-4" />
        תמלל מחדש
      </button>

      {toast && (
        <div
          role="status"
          className="fixed bottom-14 left-1/2 z-50 flex max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-xl border border-accent/60 bg-surface-elevated px-4 py-3 text-sm shadow-2xl shadow-accent/10 ring-1 ring-accent/20"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0 text-accent-light" />
          <span className="min-w-0 truncate">
            נשמר ל-
            <bdi dir="ltr" className="font-mono text-xs text-slate-300" title={toast}>
              {toast}
            </bdi>
          </span>
          <button
            type="button"
            onClick={() => void api.showInFolder(toast)}
            className="flex shrink-0 items-center gap-1 rounded-md bg-slate-700 px-2.5 py-1 text-xs font-semibold hover:bg-orange-500"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            פתח בתיקייה
          </button>
          <button type="button" onClick={() => setToast(null)} aria-label="סגור" className="shrink-0 text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tabs 1 & 3: transcribe
// ---------------------------------------------------------------------------

function TranscribeTab({ models, editor, onBurn }: {
  models: WhisperModels;
  /** true → live preview + editor after transcribing (tab 1); false → just save the file (tab 3) */
  editor: boolean;
  onBurn?: (h: Omit<Handoff, 'id'>) => void;
}) {
  const src = useSource();
  const [model, setModel] = useState<WhisperModel>('base');
  const [language, setLanguage] = useState<SubLanguage>('he');
  const [translate, setTranslate] = useState(false);
  const [format, setFormat] = useState<SubFormat>('srt');
  const [result, setResult] = useState<{ source: string; hasVideo: boolean; srt: string; warning?: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const running = useRef<{ source: string; hasVideo: boolean } | null>(null);

  // If the chosen model isn't installed (e.g. deleted), fall back to an installed one
  useEffect(() => {
    if (models.loaded && !models.installed.includes(model) && models.installed.length) {
      setModel(models.installed.includes('base') ? 'base' : models.installed[0]);
    }
  }, [models.loaded, models.installed, model]);

  const installed = models.installed.includes(model);
  const blocker =
    sourceBlocker(src, false) ??
    (src.info && !src.info.hasAudio ? 'לקובץ אין ערוץ שמע — אין מה לתמלל' : null) ??
    (!models.loaded ? 'טוען רשימת מודלים…' : !installed ? 'המודל שנבחר אינו מותקן — הורד אותו קודם' : null);

  const duration = src.info?.duration ?? 0;
  const estimate = duration > 0 ? estimateSeconds(duration, model) : null;

  if (result) {
    return (
      <LivePreview
        source={result.source}
        hasVideo={result.hasVideo}
        initialSrt={result.srt}
        warning={result.warning}
        onBurn={(srt) => onBurn?.({ video: result.source, srt })}
        onRestart={() => setResult(null)}
      />
    );
  }

  return (
    <OperationShell
      events={transcribeEvents(window.tapuz)}
      logLabel="whisper"
      input={<SourceInput src={src} label="קובץ וידאו או אודיו" kind="media" />}
      params={
        <>
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">מודל:</div>
            <ModelPicker models={models} value={model} onChange={setModel} />
            {models.loaded && models.installed.length === 0 && (
              <Notice tone="warn">אין אף מודל מותקן. הורד את מודל Base (כ-142MB) כדי להתחיל.</Notice>
            )}
          </div>
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">שפת הדיבור בקובץ:</div>
            <Segmented
              label="שפת מקור"
              value={language}
              onChange={(l) => {
                setLanguage(l);
                if (l === 'en') setTranslate(false);
              }}
              options={[
                { id: 'he', label: 'עברית' },
                { id: 'ar', label: 'ערבית' },
                { id: 'en', label: 'אנגלית' },
                { id: 'auto', label: 'זיהוי אוטומטי' },
              ]}
            />
            {language === 'auto' && (
              <Notice tone="warn">
                זיהוי אוטומטי עלול לטעות בעברית ובערבית, במיוחד במודלים Tiny ו-Base. אם אתם יודעים מה השפה — עדיף לבחור אותה
                ידנית.
              </Notice>
            )}
          </div>
          <Toggle
            label="תרגם לאנגלית"
            checked={translate}
            onChange={setTranslate}
            disabled={language === 'en'}
            text="תרגם לאנגלית"
            note={language === 'en' ? 'הקובץ כבר באנגלית' : translate ? 'הכתוביות ייכתבו באנגלית' : 'הכתוביות יהיו בשפת המקור'}
          />
          {translate && (model === 'tiny' || model === 'base') && (
            <Notice tone="warn">
              במודלים Tiny ו-Base התרגום לאנגלית לעיתים קרובות שגוי ואף ממציא משפטים שלא נאמרו. לתרגום אמין בחרו מודל Small
              ומעלה.
            </Notice>
          )}
          {!editor && (
            <div className="space-y-2">
              <div className="text-sm font-medium text-slate-300">פורמט פלט:</div>
              <Segmented
                label="פורמט פלט"
                value={format}
                onChange={setFormat}
                options={[
                  { id: 'srt', label: 'SRT', hint: 'נפוץ, לכל נגן' },
                  { id: 'vtt', label: 'VTT', hint: 'לאתרים' },
                  { id: 'txt', label: 'TXT', hint: 'טקסט בלבד' },
                ]}
              />
            </div>
          )}
        </>
      }
      beforeAction={
        estimate != null && (
          <div className="flex items-center gap-3 rounded-xl border border-orange-500/40 bg-orange-500/10 px-4 py-3">
            <Clock className="h-6 w-6 shrink-0 text-orange-400" />
            <div>
              <div className="font-bold text-orange-200">זמן משוער: ~{describeDuration(estimate)}</div>
              <div className="text-xs text-orange-200/70">
                ({src.info?.hasVideo ? 'סרטון' : 'הקלטה'} של {describeDuration(duration)}, מודל {MODEL_INFO[model].label}) · תמלול
                איטי בהרבה מהמרה רגילה — אפשר להמשיך לעבוד בעמודים אחרים בינתיים
              </div>
            </div>
          </div>
        )
      }
      actionLabel={editor ? 'צור כתוביות' : 'ייצא קובץ כתוביות'}
      actionIcon={editor ? Captions : FileDown}
      blocker={blocker}
      hideOutputDir={editor}
      onRun={(outputDir) => {
        setLoadError(null);
        running.current = { source: src.path, hasVideo: !!src.info?.hasVideo };
        // Tab 1 transcribes into a temp folder: nothing is saved until "הורד SRT" / "הצמד לוידאו"
        return window.tapuz.transcribe({
          input: src.path,
          outputDir,
          model,
          language,
          translate,
          format: editor ? 'srt' : format,
          scratch: editor,
        });
      }}
      onDone={(e) => {
        const run = running.current;
        if (!editor || !run) return;
        void window.tapuz.readTextFile(e.outputPath).then((r) => {
          if (!r.ok) return setLoadError(r.error);
          setResult({ ...run, srt: splitLongCues(r.content), warning: e.warning });
        });
      }}
      afterResult={loadError ? <Notice tone="error">{loadError}</Notice> : null}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 2: burn in
// ---------------------------------------------------------------------------

/** Heebo ships in bin/fonts (the app's own font); the rest are standard Windows fonts. */
const FONTS = ['Heebo', 'Arial', 'Tahoma', 'Segoe UI', 'Times New Roman'];

/** Video + a CSS overlay of the cue at the playhead (first cue when nothing is showing). */
function BurnPreview({ path, cues, style }: { path: string; cues: Cue[]; style: SubtitleStyle }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [path]);
  const rect = usePictureRect(ref, `${path}|${failed}`);

  if (failed) {
    return <Notice>אין תצוגה מקדימה לפורמט הווידאו הזה — השילוב עצמו יעבוד כרגיל.</Notice>;
  }

  const cue = cues.find((c) => time >= c.start && time <= c.end) ?? cues[0];
  const sample = cue?.text ?? 'כך ייראו הכתוביות בסרטון';
  const css = rect ? previewStyles(style, rect.height) : null;

  return (
    <div className="relative">
      <video
        ref={ref}
        key={path}
        src={window.tapuz.mediaUrl(path)}
        controls
        preload="metadata"
        dir="ltr"
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onError={() => setFailed(true)}
        className="max-h-96 w-full rounded-lg bg-black"
      />
      {rect && css && (
        <div className="pointer-events-none absolute overflow-hidden" style={rect}>
          <div style={css.wrap}>
            <span style={css.text}>{sample}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function ColorField({ label, value, onChange, disabled }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`flex items-center gap-2 text-sm ${disabled ? 'opacity-50' : ''}`}>
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        disabled={disabled}
        aria-label={label}
        className="h-9 w-12 cursor-pointer rounded border border-slate-600 bg-transparent disabled:cursor-not-allowed"
      />
      <span className="font-medium text-slate-300">{label}</span>
      <bdi dir="ltr" className="font-mono text-xs text-slate-500">
        {value}
      </bdi>
    </label>
  );
}

function BurnTab({ handoff }: { handoff: Handoff | null }) {
  const video = useSource();
  const [srt, setSrt] = useState('');
  const [cues, setCues] = useState<Cue[]>([]);
  const [srtError, setSrtError] = useState<string | null>(null);
  const [style, setStyle] = useState<SubtitleStyle>(DEFAULT_STYLE);
  const set = <K extends keyof SubtitleStyle>(k: K, v: SubtitleStyle[K]) => setStyle((s) => ({ ...s, [k]: v }));
  const setVideo = video.setPath;

  // "הצמד לוידאו" in tab 1: same video, the edited SRT, and the look of the live preview
  useEffect(() => {
    if (!handoff) return;
    setVideo(handoff.video);
    setSrt(handoff.srt);
    setStyle(PREVIEW_BURN_STYLE);
  }, [handoff, setVideo]);

  useEffect(() => {
    setCues([]);
    setSrtError(null);
    if (!srt) return;
    let alive = true;
    void window.tapuz.readTextFile(srt).then((r) => {
      if (!alive) return;
      if (!r.ok) return setSrtError(r.error);
      const c = parseCues(r.content);
      setCues(c);
      if (!c.length) setSrtError('לא נמצאו כתוביות בקובץ');
    });
    return () => {
      alive = false;
    };
  }, [srt]);

  const blocker = sourceBlocker(video) ?? (!srt ? 'בחר קובץ כתוביות' : srtError);

  const preview = !!video.path && !video.error && !!video.info?.hasVideo;

  return (
    <OperationShell
      input={
        <>
          <div className="text-xs font-semibold text-slate-400">סרטון</div>
          <SourceInput src={video} preview={false} />
          <div className="pt-2 text-xs font-semibold text-slate-400">קובץ כתוביות</div>
          {handoff && srt === handoff.srt && (
            <p className="text-xs text-orange-300/80">✓ הכתוביות שערכת בטאב "יצירת כתוביות" — לא צריך לבחור קובץ</p>
          )}
          <FilePicker
            label="קובץ SRT"
            kind="subtitles"
            value={srt}
            onChange={setSrt}
            meta={cues.length ? `${cues.length} שורות כתוביות` : null}
            error={srtError}
          />
        </>
      }
      params={
        <>
          {preview && <BurnPreview path={video.path} cues={cues} style={style} />}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-300">גודל פונט</span>
              <span dir="ltr" className="font-bold text-orange-400">{style.fontSize}</span>
            </div>
            <input
              type="range"
              dir="ltr"
              min={16}
              max={48}
              step={1}
              value={style.fontSize}
              onChange={(e) => set('fontSize', Number(e.target.value))}
              className="w-full accent-orange-500"
              aria-label="גודל פונט"
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <ColorField label="צבע טקסט" value={style.fontColor} onChange={(v) => set('fontColor', v)} />
            <ColorField label="צבע רקע" value={style.bgColor} onChange={(v) => set('bgColor', v)} disabled={style.transparentBg} />
            <Toggle label="מודגש" checked={!!style.bold} onChange={(v) => set('bold', v)} text="מודגש" />
            <Toggle
              label="רקע שקוף"
              checked={!!style.transparentBg}
              onChange={(v) => set('transparentBg', v)}
              text="רקע שקוף"
              note={style.transparentBg ? 'טקסט עם קו מתאר שחור' : null}
            />
          </div>
          {!style.transparentBg && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-slate-300">אטימות הרקע</span>
                <span dir="ltr" className="font-bold text-orange-400">{Math.round((style.bgOpacity ?? 0.6) * 100)}%</span>
              </div>
              <input
                type="range"
                dir="ltr"
                min={10}
                max={100}
                step={5}
                value={Math.round((style.bgOpacity ?? 0.6) * 100)}
                onChange={(e) => set('bgOpacity', Number(e.target.value) / 100)}
                className="w-full accent-orange-500"
                aria-label="אטימות הרקע"
              />
            </div>
          )}
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">מיקום:</div>
            <Segmented
              label="מיקום הכתוביות"
              value={style.position}
              onChange={(v) => set('position', v)}
              options={[
                { id: 'top', label: 'עליון' },
                { id: 'middle', label: 'אמצע' },
                { id: 'bottom', label: 'תחתון' },
              ]}
            />
          </div>
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">גופן:</div>
            <Segmented label="גופן" value={style.fontName} onChange={(v) => set('fontName', v)} options={FONTS.map((f) => ({ id: f, label: f }))} />
          </div>
          <p className="text-xs text-slate-500">
            הכתוביות נצרבות לתוך התמונה ויופיעו בכל נגן, אבל לא ניתן יהיה לכבות או לערוך אותן. הסרטון מקודד מחדש — זה לוקח זמן
            דומה להמרה.
          </p>
        </>
      }
      actionLabel="שלב כתוביות בווידאו"
      actionIcon={SubtitlesIcon}
      blocker={blocker}
      onRun={(outputDir) => window.tapuz.burnSubtitles({ video: video.path, srt, outputDir, style })}
    />
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function Subtitles() {
  const models = useWhisperModels();
  const [tab, setTab] = useState('create');
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const handoffId = useRef(0);

  const burnNow = (h: Omit<Handoff, 'id'>) => {
    setHandoff({ ...h, id: ++handoffId.current });
    pauseAllMedia();
    setTab('burn');
    // The button sits at the bottom of a long tab — show the burn tab from its top
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  return (
    <div ref={top} className="mx-auto max-w-4xl space-y-5 pb-4">
      <div>
        <h2 className="text-3xl font-extrabold text-white">כתוביות אוטומטיות</h2>
        <p className="mt-1 text-sm text-slate-400">
          תמלול דיבור לכתוביות במחשב שלך (whisper) — בלי אינטרנט ובלי להעלות קבצים לשום מקום
        </p>
      </div>
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          {
            id: 'create',
            label: 'יצירת כתוביות',
            icon: Captions,
            content: <TranscribeTab models={models} editor onBurn={burnNow} />,
          },
          { id: 'burn', label: 'שילוב בווידאו', icon: SubtitlesIcon, content: <BurnTab handoff={handoff} /> },
          { id: 'export', label: 'ייצוא SRT בלבד', icon: FolderOpen, content: <TranscribeTab models={models} editor={false} /> },
        ]}
      />
    </div>
  );
}
