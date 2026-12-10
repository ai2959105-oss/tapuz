import { useEffect, useState } from 'react';
import { Crop, FlipHorizontal2, Gauge, RotateCw } from 'lucide-react';
import Tabs from '../components/Tabs';
import OperationShell from '../components/OperationShell';
import { SourceInput, sourceBlocker, useSource } from '../components/Source';
import TransformPreview from '../components/TransformPreview';
import CropEditor from '../components/CropEditor';
import { Segmented, Toggle } from '../components/ui';
import { evenSize, presetRect, setField, type Rect } from '../lib/crop';
import { formatMinSec } from '../lib/format';

// ---------------------------------------------------------------------------
// Tab 1: speed
// ---------------------------------------------------------------------------

const SPEED_PRESETS = [0.5, 0.75, 1, 1.5, 2];
// The slider is logarithmic: 0.25× … 1× … 4× sit at equal distances
const toSlider = (speed: number) => Math.log2(speed);
const fromSlider = (v: number) => Math.round(2 ** v * 100) / 100;

function SpeedTab() {
  const src = useSource();
  const [speed, setSpeed] = useState(1);
  const [changeAudio, setChangeAudio] = useState(true);
  const dur = src.info?.duration ?? 0;

  const blocker = sourceBlocker(src) ?? (speed === 1 ? 'בחר מהירות שונה מ-1×' : null);

  return (
    <OperationShell
      input={<SourceInput src={src} />}
      params={
        <>
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium text-slate-300">מהירות</span>
            <span dir="ltr" className="text-2xl font-extrabold text-orange-400">
              {speed}×
            </span>
          </div>
          <div dir="ltr" className="space-y-1">
            <input
              type="range"
              min={-2}
              max={2}
              step={0.01}
              value={toSlider(speed)}
              onChange={(e) => setSpeed(fromSlider(Number(e.target.value)))}
              className="w-full accent-orange-500"
              aria-label="מהירות"
            />
            <div className="flex justify-between text-xs text-slate-500">
              <span>0.25× · איטי מאוד</span>
              <span>1×</span>
              <span>מהיר מאוד · 4×</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {SPEED_PRESETS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSpeed(s)}
                className={[
                  'rounded-lg border px-3 py-1.5 text-sm font-semibold transition-colors',
                  s === speed
                    ? 'border-orange-500 bg-orange-500/15 text-orange-300'
                    : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-slate-500',
                ].join(' ')}
              >
                <bdi dir="ltr">{s}×</bdi>
              </button>
            ))}
          </div>
          {dur > 0 && (
            <div className="text-sm text-slate-300">
              אורך חדש יהיה: <span className="font-semibold text-orange-300">{formatMinSec(dur / speed)}</span>
              <span className="ms-2 text-slate-500">(במקום {formatMinSec(dur)})</span>
            </div>
          )}
          <Toggle
            label="שנה גם אודיו"
            checked={changeAudio}
            onChange={setChangeAudio}
            text="שנה גם אודיו"
            note={changeAudio ? 'הסאונד יואץ/יואט בלי לשנות את גובה הצליל' : 'הסרטון יישמר ללא שמע'}
            disabled={!!src.info && !src.info.hasAudio}
          />
        </>
      }
      actionLabel="החל מהירות"
      actionIcon={Gauge}
      blocker={blocker}
      onRun={(outputDir) => window.tapuz.changeSpeed({ input: src.path, outputDir, speed, changeAudio })}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 2: rotate
// ---------------------------------------------------------------------------

function RotateTab() {
  const src = useSource();
  const [degrees, setDegrees] = useState<90 | 180 | 270>(90);
  const quarter = degrees !== 180;
  const w = src.info?.width;
  const h = src.info?.height;

  return (
    <OperationShell
      input={
        <>
          <SourceInput src={src} preview={false} />
          <TransformPreview path={src.path} info={src.info} rotate={degrees} />
        </>
      }
      params={
        <>
          <Segmented
            label="זווית סיבוב"
            value={degrees}
            onChange={setDegrees}
            options={[
              { id: 90, label: '90° ימינה', hint: 'עם כיוון השעון' },
              { id: 180, label: '180°', hint: 'הפוך' },
              { id: 270, label: '90° שמאלה', hint: 'נגד כיוון השעון' },
            ]}
          />
          {w && h && (
            <div className="text-sm text-slate-400">
              גודל התוצאה:{' '}
              <bdi dir="ltr" className="font-semibold text-slate-200">
                {quarter ? `${h}×${w}` : `${w}×${h}`}
              </bdi>
            </div>
          )}
        </>
      }
      actionLabel="סובב"
      actionIcon={RotateCw}
      blocker={sourceBlocker(src)}
      onRun={(outputDir) => window.tapuz.rotateVideo({ input: src.path, outputDir, degrees })}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 3: flip
// ---------------------------------------------------------------------------

function FlipTab() {
  const src = useSource();
  const [direction, setDirection] = useState<'horizontal' | 'vertical'>('horizontal');

  return (
    <OperationShell
      input={
        <>
          <SourceInput src={src} preview={false} />
          <TransformPreview
            path={src.path}
            info={src.info}
            flipH={direction === 'horizontal'}
            flipV={direction === 'vertical'}
          />
        </>
      }
      params={
        <Segmented
          label="כיוון היפוך"
          value={direction}
          onChange={setDirection}
          options={[
            { id: 'horizontal', label: 'אופקי', hint: 'מראה — ימין↔שמאל' },
            { id: 'vertical', label: 'אנכי', hint: 'למעלה↔למטה' },
          ]}
        />
      }
      actionLabel="הפוך"
      actionIcon={FlipHorizontal2}
      blocker={sourceBlocker(src)}
      onRun={(outputDir) => window.tapuz.flipVideo({ input: src.path, outputDir, direction })}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 4: crop
// ---------------------------------------------------------------------------

const ASPECTS: { id: string; label: string; value: number | null }[] = [
  { id: 'free', label: 'חופשי', value: null },
  { id: '1:1', label: '1:1', value: 1 },
  { id: '16:9', label: '16:9', value: 16 / 9 },
  { id: '9:16', label: '9:16', value: 9 / 16 },
  { id: '4:3', label: '4:3', value: 4 / 3 },
];

const FIELDS: { key: keyof Rect; label: string }[] = [
  { key: 'x', label: 'X' },
  { key: 'y', label: 'Y' },
  { key: 'w', label: 'רוחב' },
  { key: 'h', label: 'גובה' },
];

function CropTab() {
  const src = useSource();
  const W = src.info?.width ?? 0;
  const H = src.info?.height ?? 0;
  const [aspectId, setAspectId] = useState('free');
  const [rect, setRect] = useState<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  const aspect = ASPECTS.find((a) => a.id === aspectId)?.value ?? null;

  // New file → start with a centered 80% selection
  useEffect(() => {
    if (W && H) {
      setAspectId('free');
      setRect({ x: Math.round(W * 0.1), y: Math.round(H * 0.1), w: Math.round(W * 0.8), h: Math.round(H * 0.8) });
    }
  }, [W, H]);

  const chooseAspect = (id: string) => {
    setAspectId(id);
    setRect(presetRect(ASPECTS.find((a) => a.id === id)?.value ?? null, W, H));
  };

  const out = evenSize(rect);
  const blocker = sourceBlocker(src) ?? (out.w < 16 || out.h < 16 ? 'אזור החיתוך קטן מדי' : null);

  return (
    <OperationShell
      input={
        <>
          <SourceInput src={src} preview={false} />
          {W > 0 && H > 0 && (
            <CropEditor path={src.path} width={W} height={H} rect={rect} aspect={aspect} onChange={setRect} />
          )}
        </>
      }
      params={
        W > 0 ? (
          <>
            <div className="space-y-2">
              <div className="text-sm font-medium text-slate-300">יחס:</div>
              <Segmented
                label="יחס חיתוך"
                value={aspectId}
                onChange={chooseAspect}
                options={ASPECTS.map((a) => ({ id: a.id, label: a.label }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {FIELDS.map((f) => (
                <label key={f.key} className="space-y-1">
                  <span className="text-xs text-slate-400">{f.label}</span>
                  <input
                    type="number"
                    dir="ltr"
                    min={0}
                    value={rect[f.key]}
                    onChange={(e) => setRect(setField(rect, f.key, Number(e.target.value), aspect, W, H))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-center font-mono text-sm focus:border-orange-500 focus:outline-none"
                  />
                </label>
              ))}
            </div>
            <div className="text-sm text-slate-400">
              גודל התוצאה:{' '}
              <bdi dir="ltr" className="font-semibold text-slate-200">
                {out.w}×{out.h}
              </bdi>
              <span className="ms-2 text-slate-500">
                (מתוך <bdi dir="ltr">{W}×{H}</bdi>)
              </span>
            </div>
          </>
        ) : undefined
      }
      actionLabel="חתוך"
      actionIcon={Crop}
      blocker={blocker}
      onRun={(outputDir) =>
        window.tapuz.cropVideo({ input: src.path, outputDir, x: rect.x, y: rect.y, width: rect.w, height: rect.h })
      }
    />
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function Effects() {
  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-4">
      <div>
        <h2 className="text-3xl font-extrabold text-white">אפקטים חזותיים</h2>
        <p className="mt-1 text-sm text-slate-400">מהירות, סיבוב, היפוך וחיתוך מסגרת</p>
      </div>
      <Tabs
        tabs={[
          { id: 'speed', label: 'מהירות', icon: Gauge, content: <SpeedTab /> },
          { id: 'rotate', label: 'סיבוב', icon: RotateCw, content: <RotateTab /> },
          { id: 'flip', label: 'היפוך', icon: FlipHorizontal2, content: <FlipTab /> },
          { id: 'crop', label: 'חיתוך מסגרת', icon: Crop, content: <CropTab /> },
        ]}
      />
    </div>
  );
}
