import { useState } from 'react';
import { FileAudio, FileVideo2, Minimize2, MonitorPlay, RefreshCw, Shrink } from 'lucide-react';
import type { MediaInfo, VideoFormat } from '../vite-env';
import Tabs from '../components/Tabs';
import OperationShell from '../components/OperationShell';
import { SourceInput, sourceBlocker, useSource } from '../components/Source';
import { MetaLine, Notice, Segmented, Toggle } from '../components/ui';
import { codecLabel, extLabel, formatBytes } from '../lib/format';

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

/** "MP4 · H.264 · 720×1280 · 30fps · AAC" */
function describeFile(path: string, info: MediaInfo): string {
  return [
    extLabel(path),
    info.hasVideo ? codecLabel(info.vcodec) : null,
    info.width && info.height ? `${info.width}×${info.height}` : null,
    info.fps ? `${Math.round(info.fps * 100) / 100}fps` : null,
    info.hasAudio ? codecLabel(info.acodec) : 'ללא שמע',
  ]
    .filter(Boolean)
    .join(' · ');
}

function CurrentFile({ path, info, extra }: { path: string; info: MediaInfo | null; extra?: string | null }) {
  if (!info) return null;
  return (
    <div className="rounded-lg bg-slate-900/60 px-4 py-2.5 text-sm text-slate-300">
      <span className="text-slate-400">קובץ נוכחי: </span>
      <MetaLine text={describeFile(path, info)} />
      {extra && <span className="ms-3 font-semibold text-orange-300">{extra}</span>}
    </div>
  );
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

// ---------------------------------------------------------------------------
// Tab 1: video format
// ---------------------------------------------------------------------------

/** Mirrors videoFormatPlan() in electron/services/convertEffects.ts */
function willCopy(info: MediaInfo, f: VideoFormat): boolean {
  const v = info.vcodec ?? '';
  const a = info.acodec ?? '';
  const audioOk = (codecs: string[]) => !info.hasAudio || codecs.includes(a);
  switch (f) {
    case 'mp4':
    case 'mov':
      return ['h264', 'hevc'].includes(v) && audioOk(['aac', 'mp3']);
    case 'mkv':
      return true;
    case 'webm':
      return ['vp8', 'vp9', 'av1'].includes(v) && audioOk(['opus', 'vorbis']);
    case 'avi':
      return v === 'mpeg4' && audioOk(['mp3']);
  }
}

const VIDEO_FORMATS: { id: VideoFormat; label: string; hint: string }[] = [
  { id: 'mp4', label: 'MP4', hint: 'מומלץ' },
  { id: 'mov', label: 'MOV', hint: 'Apple' },
  { id: 'avi', label: 'AVI', hint: 'נגנים ישנים' },
  { id: 'mkv', label: 'MKV', hint: 'גמיש' },
  { id: 'webm', label: 'WEBM', hint: 'לאתרים' },
];

function VideoFormatTab() {
  const src = useSource();
  const [format, setFormat] = useState<VideoFormat>('mp4');
  const same = !!src.path && extLabel(src.path).toLowerCase() === format;

  return (
    <OperationShell
      input={
        <>
          <SourceInput src={src} />
          <CurrentFile path={src.path} info={src.info} />
        </>
      }
      params={
        <>
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">פורמט יעד:</div>
            <Segmented label="פורמט יעד" value={format} onChange={setFormat} options={VIDEO_FORMATS} />
          </div>
          <Notice>מומלץ MP4 לתאימות מלאה עם Windows, טלפונים ורשתות חברתיות.</Notice>
          {src.info?.hasVideo &&
            (willCopy(src.info, format) ? (
              <p className="text-sm text-accent-light">✓ המרה מהירה — ללא קידוד מחדש וללא איבוד איכות.</p>
            ) : (
              <p className="text-sm text-amber-300">
                ההמרה דורשת קידוד מחדש{format === 'webm' ? ' (WEBM איטי במיוחד)' : ''} — עשויה לקחת זמן.
              </p>
            ))}
          {same && <p className="text-xs text-slate-500">הקובץ כבר בפורמט הזה — ייווצר עותק חדש.</p>}
        </>
      }
      actionLabel="המר"
      actionIcon={RefreshCw}
      blocker={sourceBlocker(src)}
      onRun={(outputDir) => window.tapuz.convertVideoFormat({ input: src.path, outputDir, format })}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 2: audio format
// ---------------------------------------------------------------------------

type AudioFormat = 'mp3' | 'wav' | 'm4a';
type Bitrate = '128' | '192' | '320';

function AudioFormatTab() {
  const src = useSource();
  const [format, setFormat] = useState<AudioFormat>('mp3');
  const [bitrate, setBitrate] = useState<Bitrate>('192');

  const blocker = sourceBlocker(src, false) ?? (src.info && !src.info.hasAudio ? 'לקובץ אין ערוץ שמע' : null);

  return (
    <OperationShell
      input={
        <>
          <SourceInput src={src} label="קובץ אודיו או וידאו" kind="media" />
          <CurrentFile path={src.path} info={src.info} />
          {src.info?.hasVideo && <p className="text-xs text-slate-400">זה קובץ וידאו — האודיו יחולץ ממנו אוטומטית.</p>}
        </>
      }
      params={
        <>
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">פורמט יעד:</div>
            <Segmented
              label="פורמט אודיו"
              value={format}
              onChange={setFormat}
              options={[
                { id: 'mp3', label: 'MP3', hint: 'נפוץ' },
                { id: 'wav', label: 'WAV', hint: 'ללא דחיסה' },
                { id: 'm4a', label: 'M4A', hint: 'AAC' },
              ]}
            />
          </div>
          {format !== 'wav' && (
            <div className="space-y-2">
              <div className="text-sm font-medium text-slate-300">איכות:</div>
              <Segmented
                label="איכות"
                value={bitrate}
                onChange={setBitrate}
                options={[
                  { id: '128', label: '128 kbps', hint: 'דיבור' },
                  { id: '192', label: '192 kbps', hint: 'מומלץ' },
                  { id: '320', label: '320 kbps', hint: 'מוזיקה' },
                ]}
              />
            </div>
          )}
        </>
      }
      actionLabel="המר"
      actionIcon={RefreshCw}
      blocker={blocker}
      onRun={(outputDir) =>
        window.tapuz.convertAudioFormat({ input: src.path, outputDir, format, ...(format !== 'wav' ? { bitrate } : {}) })
      }
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 3: compress
// ---------------------------------------------------------------------------

type Level = 'high' | 'medium' | 'low';
/** Rough expected size ratio per level (CRF 23 / 28 / 32) for a typical, not-yet-compressed video */
const LEVELS: { id: Level; label: string; crf: number; ratio: number; desc: string }[] = [
  { id: 'high', label: 'גבוהה', crf: 23, ratio: 0.7, desc: 'איכות מקסימלית' },
  { id: 'medium', label: 'בינונית', crf: 28, ratio: 0.4, desc: 'מומלץ' },
  { id: 'low', label: 'נמוכה', crf: 32, ratio: 0.2, desc: 'נפח מינימלי' },
];

function CompressTab() {
  const src = useSource();
  const [level, setLevel] = useState<Level>('medium');
  const size = src.info?.size ?? 0;
  const chosen = LEVELS.find((l) => l.id === level)!;

  return (
    <OperationShell
      input={
        <>
          <SourceInput src={src} />
          <CurrentFile path={src.path} info={src.info} extra={size ? `נפח: ${formatBytes(size)}` : null} />
        </>
      }
      params={
        <>
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">רמת איכות:</div>
            <Segmented
              label="רמת דחיסה"
              value={level}
              onChange={setLevel}
              options={LEVELS.map((l) => ({
                id: l.id,
                label: `${l.label} (${l.desc})`,
                hint: `CRF ${l.crf} · הקטנה ~${Math.round((1 - l.ratio) * 100)}%`,
              }))}
            />
          </div>
          {size > 0 && (
            <div className="text-sm text-slate-300">
              נפח משוער לאחר דחיסה:{' '}
              <bdi dir="ltr" className="font-semibold text-orange-300">
                ~{formatBytes(size * chosen.ratio)}
              </bdi>
            </div>
          )}
          <p className="text-xs text-slate-500">
            הערכה בלבד. אם הקובץ כבר דחוס (למשל הורד מיוטיוב או נשלח בוואטסאפ) החיסכון יהיה קטן יותר — וייתכן שלא יהיה בכלל.
          </p>
        </>
      }
      actionLabel="דחוס"
      actionIcon={Shrink}
      blocker={sourceBlocker(src)}
      onRun={(outputDir) => window.tapuz.compressVideo({ input: src.path, outputDir, quality: level })}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 4: resolution
// ---------------------------------------------------------------------------

type Res = '1080' | '720' | '480' | '360';
const RESOLUTIONS: Res[] = ['1080', '720', '480', '360'];

/** Output size — mirrors changeResolution() in electron/services/convertEffects.ts */
function outputSize(info: MediaInfo | null, res: Res, keepAspect: boolean): string | null {
  const short = Number(res);
  if (!keepAspect) return `${even((short * 16) / 9)}×${short}`;
  if (!info?.width || !info.height) return null;
  const landscape = info.width >= info.height;
  return landscape
    ? `${even((info.width * short) / info.height)}×${short}`
    : `${short}×${even((info.height * short) / info.width)}`;
}

function ResolutionTab() {
  const src = useSource();
  const [res, setRes] = useState<Res>('720');
  const [keepAspect, setKeepAspect] = useState(true);
  const srcShort = src.info?.width && src.info.height ? Math.min(src.info.width, src.info.height) : null;
  const upscale = srcShort != null && Number(res) > srcShort;

  return (
    <OperationShell
      input={
        <>
          <SourceInput src={src} />
          {src.info?.width && (
            <div className="rounded-lg bg-slate-900/60 px-4 py-2.5 text-sm text-slate-300">
              <span className="text-slate-400">רזולוציה נוכחית: </span>
              <bdi dir="ltr" className="font-semibold">
                {src.info.width}×{src.info.height}
              </bdi>
            </div>
          )}
        </>
      }
      params={
        <>
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">רזולוציית יעד:</div>
            <Segmented
              label="רזולוציית יעד"
              value={res}
              onChange={setRes}
              options={RESOLUTIONS.map((r) => ({ id: r, label: `${r}p`, hint: outputSize(src.info, r, keepAspect) }))}
            />
          </div>
          <Toggle
            label="שמור יחס תצוגה"
            checked={keepAspect}
            onChange={setKeepAspect}
            text="שמור יחס תצוגה"
            note={keepAspect ? 'התמונה תוקטן/תוגדל באותו יחס' : 'מסגרת 16:9 סטנדרטית, עם פסים שחורים במידת הצורך'}
          />
          <Notice tone={upscale ? 'warn' : 'info'}>
            {upscale
              ? `המקור הוא ${srcShort}p — הגדלה ל-${res}p תגדיל את הקובץ אבל לא תשפר את האיכות.`
              : 'רזולוציה גבוהה מהמקור לא תשפר איכות.'}
          </Notice>
        </>
      }
      actionLabel="שנה רזולוציה"
      actionIcon={MonitorPlay}
      blocker={sourceBlocker(src)}
      onRun={(outputDir) => window.tapuz.changeResolution({ input: src.path, outputDir, resolution: res, keepAspect })}
    />
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function Convert() {
  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-4">
      <div>
        <h2 className="text-3xl font-extrabold text-white">המרה ופורמטים</h2>
        <p className="mt-1 text-sm text-slate-400">המרת פורמט, דחיסה ושינוי רזולוציה</p>
      </div>
      <Tabs
        tabs={[
          { id: 'video', label: 'פורמט וידאו', icon: FileVideo2, content: <VideoFormatTab /> },
          { id: 'audio', label: 'פורמט אודיו', icon: FileAudio, content: <AudioFormatTab /> },
          { id: 'compress', label: 'דחיסה', icon: Minimize2, content: <CompressTab /> },
          { id: 'resolution', label: 'רזולוציה', icon: MonitorPlay, content: <ResolutionTab /> },
        ]}
      />
    </div>
  );
}
