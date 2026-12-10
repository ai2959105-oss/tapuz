import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Combine,
  Eraser,
  FileVideo,
  GripVertical,
  ImageDown,
  Plus,
  Scissors,
  SplitSquareHorizontal,
  X,
} from 'lucide-react';
import type { MediaInfo } from '../vite-env';
import Tabs from '../components/Tabs';
import OperationShell from '../components/OperationShell';
import { mediaMeta, SourceInput, sourceBlocker, useSource } from '../components/Source';
import TimeField from '../components/TimeField';
import { MetaLine, Notice, Segmented } from '../components/ui';
import { baseName, describeDuration, formatClock } from '../lib/format';

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

/** Thin timeline showing which ranges are kept / removed. */
function TimelineBar({ duration, ranges }: { duration: number; ranges: { start: number; end: number; tone: 'keep' | 'cut' }[] }) {
  if (!(duration > 0)) return null;
  return (
    <div dir="ltr" className="relative h-2.5 overflow-hidden rounded-full bg-slate-700">
      {ranges.map((r, i) => {
        const left = (Math.max(0, Math.min(r.start, duration)) / duration) * 100;
        const width = (Math.max(0, Math.min(r.end, duration) - Math.min(r.start, duration)) / duration) * 100;
        return (
          <div
            key={i}
            className={`absolute inset-y-0 ${r.tone === 'keep' ? 'bg-orange-500' : 'bg-red-500/80'}`}
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 1: trim a segment
// ---------------------------------------------------------------------------

function TrimTab() {
  const src = useSource();
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const dur = src.info?.duration ?? 0;

  useEffect(() => {
    setStart(0);
    setEnd(src.info?.duration ?? 0);
  }, [src.info]);

  const blocker = sourceBlocker(src) ?? (end <= start ? 'זמן הסיום חייב להיות אחרי זמן ההתחלה' : null);

  return (
    <OperationShell
      input={<SourceInput src={src} />}
      params={
        <>
          <div className="grid gap-6 md:grid-cols-2">
            <TimeField label="התחלה" value={start} onChange={setStart} videoRef={src.ref} max={dur} />
            <TimeField label="סיום" value={end} onChange={setEnd} videoRef={src.ref} max={dur} />
          </div>
          <TimelineBar duration={dur} ranges={[{ start, end, tone: 'keep' }]} />
          <div className="text-sm text-slate-400">
            אורך הקטע: <span dir="ltr" className="font-semibold text-slate-200">{formatClock(Math.max(0, end - start))}</span>
          </div>
        </>
      }
      actionLabel="חתוך"
      actionIcon={Scissors}
      blocker={blocker}
      onRun={(outputDir) => window.tapuz.trim({ input: src.path, outputDir, start, end })}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 2: split into equal parts
// ---------------------------------------------------------------------------

function SplitTab() {
  const src = useSource();
  const [parts, setParts] = useState(3);
  const dur = src.info?.duration ?? 0;
  const clamp = (n: number) => Math.min(20, Math.max(2, Math.round(n) || 2));

  return (
    <OperationShell
      input={<SourceInput src={src} />}
      params={
        <>
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-slate-300">מספר חלקים:</span>
            <button
              type="button"
              onClick={() => setParts((p) => clamp(p - 1))}
              className="h-9 w-9 rounded-lg border border-slate-600 text-lg hover:border-orange-500"
              aria-label="פחות"
            >
              −
            </button>
            <input
              type="number"
              min={2}
              max={20}
              value={parts}
              onChange={(e) => setParts(clamp(Number(e.target.value)))}
              className="w-20 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-center text-lg font-bold focus:border-orange-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setParts((p) => clamp(p + 1))}
              className="h-9 w-9 rounded-lg border border-slate-600 text-lg hover:border-orange-500"
              aria-label="יותר"
            >
              +
            </button>
          </div>
          {dur > 0 && (
            <>
              <TimelineBar
                duration={dur}
                ranges={Array.from({ length: parts }, (_, i) => ({
                  start: (i * dur) / parts + dur * 0.003,
                  end: ((i + 1) * dur) / parts - dur * 0.003,
                  tone: 'keep' as const,
                }))}
              />
              <div className="text-sm text-slate-300">
                כל חלק יהיה כ-<span className="font-semibold text-orange-300">{describeDuration(dur / parts)}</span>
                <span className="ms-2 text-slate-500">
                  (<bdi>{baseName(src.path).replace(/\.[^.]+$/, '')}_part1.mp4</bdi> … <bdi>_part{parts}.mp4</bdi>)
                </span>
              </div>
            </>
          )}
        </>
      }
      actionLabel="פצל"
      actionIcon={SplitSquareHorizontal}
      blocker={sourceBlocker(src)}
      onRun={(outputDir) => window.tapuz.splitEqual({ input: src.path, outputDir, parts })}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 3: delete a middle section
// ---------------------------------------------------------------------------

function DeleteMiddleTab() {
  const src = useSource();
  const [cutStart, setCutStart] = useState(0);
  const [cutEnd, setCutEnd] = useState(0);
  const dur = src.info?.duration ?? 0;

  useEffect(() => {
    const d = src.info?.duration ?? 0;
    setCutStart(Math.round(d / 3));
    setCutEnd(Math.round((2 * d) / 3));
  }, [src.info]);

  const removed = Math.max(0, Math.min(cutEnd, dur) - cutStart);
  const blocker =
    sourceBlocker(src) ??
    (cutEnd <= cutStart
      ? 'סיום הקטע חייב להיות אחרי תחילתו'
      : cutStart >= dur
        ? 'תחילת הקטע אחרי סוף הסרטון'
        : removed >= dur - 0.05
          ? 'לא יישאר אף חלק מהסרטון'
          : null);

  return (
    <OperationShell
      input={<SourceInput src={src} />}
      params={
        <>
          <div className="grid gap-6 md:grid-cols-2">
            <TimeField label="תחילת הקטע למחיקה" value={cutStart} onChange={setCutStart} videoRef={src.ref} max={dur} />
            <TimeField label="סיום הקטע למחיקה" value={cutEnd} onChange={setCutEnd} videoRef={src.ref} max={dur} />
          </div>
          <TimelineBar
            duration={dur}
            ranges={[
              { start: 0, end: dur, tone: 'keep' },
              { start: cutStart, end: cutEnd, tone: 'cut' },
            ]}
          />
          <div className="flex flex-wrap gap-x-6 text-sm text-slate-400">
            <span>
              יימחק: <span dir="ltr" className="font-semibold text-red-300">{formatClock(removed)}</span>
            </span>
            <span>
              אורך התוצאה: <span dir="ltr" className="font-semibold text-slate-200">{formatClock(Math.max(0, dur - removed))}</span>
            </span>
          </div>
        </>
      }
      actionLabel="מחק קטע"
      actionIcon={Eraser}
      blocker={blocker}
      onRun={(outputDir) => window.tapuz.deleteMiddle({ input: src.path, outputDir, cutStart, cutEnd })}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 4: merge videos
// ---------------------------------------------------------------------------

interface MergeItem {
  id: number;
  path: string;
  info?: MediaInfo;
  error?: string;
}

const PRESETS = ['1920×1080', '1280×720'];

function MergeTab() {
  const api = window.tapuz;
  const [items, setItems] = useState<MergeItem[]>([]);
  const [target, setTarget] = useState('');
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const nextId = useRef(1);
  const dragIndex = useRef<number | null>(null);

  const addPaths = (paths: string[]) => {
    const fresh = paths.filter(Boolean).map((p) => ({ id: nextId.current++, path: p }));
    setItems((list) => [...list, ...fresh]);
    for (const it of fresh) {
      void api.probe(it.path).then((r) =>
        setItems((list) =>
          list.map((x) => (x.id === it.id ? { ...x, ...(r.ok ? { info: r.info } : { error: r.error }) } : x)),
        ),
      );
    }
  };

  const move = (from: number, to: number) =>
    setItems((list) => {
      if (from === to || to < 0 || to >= list.length) return list;
      const copy = [...list];
      const [x] = copy.splice(from, 1);
      copy.splice(to, 0, x);
      return copy;
    });

  const resolutions = [
    ...new Set(items.filter((i) => i.info?.width).map((i) => `${i.info!.width}×${i.info!.height}`)),
  ];
  const differ = resolutions.length > 1;
  const targetOptions = [...new Set([...resolutions, ...PRESETS])];
  const effectiveTarget = targetOptions.includes(target) ? target : (resolutions[0] ?? '');
  const total = items.reduce((s, i) => s + (i.info?.duration ?? 0), 0);

  const blocker =
    items.length < 2
      ? 'הוסף לפחות שני סרטונים'
      : items.some((i) => i.error)
        ? 'יש קבצים שלא ניתן לקרוא — הסר אותם מהרשימה'
        : items.some((i) => !i.info)
          ? 'קורא פרטי קבצים…'
          : items.some((i) => !i.info!.hasVideo)
            ? 'אחד הקבצים אינו מכיל וידאו'
            : null;

  const endDrag = () => {
    dragIndex.current = null;
    setOverIndex(null);
    setDropActive(false);
  };

  const onExternalDrop = (e: DragEvent) => {
    e.preventDefault();
    if (dragIndex.current == null && e.dataTransfer.files.length) {
      addPaths([...e.dataTransfer.files].map((f) => api.getPathForFile(f)));
    }
    endDrag();
  };

  const input = (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (dragIndex.current == null) setDropActive(true);
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={onExternalDrop}
      className={`space-y-2 rounded-xl transition-colors ${dropActive ? 'bg-orange-500/10 ring-2 ring-orange-500' : ''}`}
    >
      {items.map((it, idx) => (
        <div
          key={it.id}
          draggable
          onDragStart={(e) => {
            dragIndex.current = idx;
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (dragIndex.current != null) setOverIndex(idx);
          }}
          onDrop={(e) => {
            if (dragIndex.current != null) {
              e.preventDefault();
              e.stopPropagation();
              move(dragIndex.current, idx);
              endDrag();
            }
          }}
          onDragEnd={endDrag}
          className={[
            'flex items-center gap-3 rounded-lg border bg-slate-800/60 px-3 py-2.5 transition-colors',
            overIndex === idx ? 'border-orange-500' : 'border-slate-700',
          ].join(' ')}
        >
          <GripVertical className="h-5 w-5 shrink-0 cursor-grab text-slate-500" aria-label="גרור לשינוי סדר" />
          <span className="w-6 shrink-0 text-center font-bold text-orange-400">{idx + 1}</span>
          <FileVideo className="h-5 w-5 shrink-0 text-slate-400" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium" title={it.path}>
              <bdi>{baseName(it.path)}</bdi>
            </div>
            <div className="text-xs text-slate-400">
              {it.error ? <span className="text-red-400">{it.error}</span> : <MetaLine text={mediaMeta(it.info, !it.info) ?? ''} />}
            </div>
          </div>
          <button type="button" onClick={() => move(idx, idx - 1)} disabled={idx === 0} className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white disabled:opacity-30" aria-label="הזז למעלה">
            <ChevronUp className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => move(idx, idx + 1)} disabled={idx === items.length - 1} className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white disabled:opacity-30" aria-label="הזז למטה">
            <ChevronDown className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setItems((l) => l.filter((x) => x.id !== it.id))} className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white" aria-label="הסר">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}

      <div className="flex items-center justify-center gap-3 rounded-xl border-2 border-dashed border-slate-700 px-4 py-5 text-sm text-slate-400">
        גרור סרטונים לכאן, או
        <button
          type="button"
          onClick={async () => addPaths(await api.selectFiles('video'))}
          className="flex items-center gap-1.5 rounded-lg bg-slate-700 px-4 py-2 font-semibold text-white transition-colors hover:bg-orange-500"
        >
          <Plus className="h-4 w-4" />
          הוסף קבצים
        </button>
      </div>
    </div>
  );

  const params =
    items.length >= 2 ? (
      <>
        <div className="text-sm text-slate-400">
          {items.length} סרטונים · אורך כולל: <span dir="ltr" className="font-semibold text-slate-200">{formatClock(total)}</span>
        </div>
        {differ ? (
          <>
            <Notice tone="warn">
              לסרטונים יש רזולוציות שונות (<bdi dir="ltr">{resolutions.join(', ')}</bdi>). כדי למזג, כולם יותאמו לרזולוציה אחת
              (עם פסים שחורים אם היחס שונה) והקידוד ייקח יותר זמן.
            </Notice>
            <div className="space-y-2">
              <div className="text-sm font-medium text-slate-300">רזולוציה אחידה:</div>
              <Segmented
                label="רזולוציה אחידה"
                value={effectiveTarget}
                onChange={setTarget}
                options={targetOptions.map((r) => ({ id: r, label: r }))}
              />
            </div>
          </>
        ) : (
          <Notice>כל הסרטונים באותה רזולוציה. אם גם הקידוד זהה — המיזוג מהיר וללא איבוד איכות.</Notice>
        )}
      </>
    ) : undefined;

  return (
    <OperationShell
      input={input}
      params={params}
      actionLabel="מזג"
      actionIcon={Combine}
      blocker={blocker}
      onRun={(outputDir) => {
        const [w, h] = effectiveTarget.split('×').map(Number);
        return api.mergeVideos({
          inputs: items.map((i) => i.path),
          outputDir,
          ...(differ && w && h ? { targetWidth: w, targetHeight: h } : {}),
        });
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 5: extract a frame
// ---------------------------------------------------------------------------

function FrameTab() {
  const src = useSource();
  const [time, setTime] = useState(0);
  const [format, setFormat] = useState<'png' | 'jpg'>('png');

  useEffect(() => setTime(0), [src.info]);

  return (
    <OperationShell
      input={<SourceInput src={src} />}
      params={
        <>
          <TimeField label="זמן המסגרת" value={time} onChange={setTime} videoRef={src.ref} max={src.info?.duration} />
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">פורמט:</div>
            <Segmented
              label="פורמט תמונה"
              value={format}
              onChange={setFormat}
              options={[
                { id: 'png', label: 'PNG', hint: 'איכות מלאה' },
                { id: 'jpg', label: 'JPG', hint: 'קובץ קטן' },
              ]}
            />
          </div>
        </>
      }
      actionLabel="חלץ"
      actionIcon={ImageDown}
      blocker={sourceBlocker(src)}
      onRun={(outputDir) => window.tapuz.extractFrame({ input: src.path, outputDir, timestamp: time, format })}
    />
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function Trim() {
  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-4">
      <div>
        <h2 className="text-3xl font-extrabold text-white">חיתוך וחיתוכים</h2>
        <p className="mt-1 text-sm text-slate-400">חיתוך, פיצול, מחיקה, מיזוג וצילום מסך מתוך סרטונים</p>
      </div>
      <Tabs
        tabs={[
          { id: 'trim', label: 'חיתוך קטע', icon: Scissors, content: <TrimTab /> },
          { id: 'split', label: 'פיצול לחלקים', icon: SplitSquareHorizontal, content: <SplitTab /> },
          { id: 'delete', label: 'מחיקת קטע', icon: Eraser, content: <DeleteMiddleTab /> },
          { id: 'merge', label: 'מיזוג סרטונים', icon: Combine, content: <MergeTab /> },
          { id: 'frame', label: 'חילוץ תמונה', icon: ImageDown, content: <FrameTab /> },
        ]}
      />
    </div>
  );
}
