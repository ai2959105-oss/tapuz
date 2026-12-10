import { useState } from 'react';
import { Music, Replace, VolumeX } from 'lucide-react';
import Tabs from '../components/Tabs';
import OperationShell from '../components/OperationShell';
import { SourceInput, sourceBlocker, useSource } from '../components/Source';
import { Notice, Segmented, Toggle } from '../components/ui';

// ---------------------------------------------------------------------------
// Tab 1: extract audio
// ---------------------------------------------------------------------------

type AudioFormat = 'mp3' | 'wav' | 'm4a';
type Bitrate = 128 | 192 | 320;

function ExtractAudioTab() {
  const src = useSource();
  const [format, setFormat] = useState<AudioFormat>('mp3');
  const [bitrate, setBitrate] = useState<Bitrate>(192);

  const blocker = sourceBlocker(src, false) ?? (src.info && !src.info.hasAudio ? 'לקובץ אין ערוץ שמע' : null);

  return (
    <OperationShell
      input={<SourceInput src={src} />}
      params={
        <>
          <div className="space-y-2">
            <div className="text-sm font-medium text-slate-300">פורמט:</div>
            <Segmented
              label="פורמט אודיו"
              value={format}
              onChange={setFormat}
              options={[
                { id: 'mp3', label: 'MP3', hint: 'נפוץ, קובץ קטן' },
                { id: 'wav', label: 'WAV', hint: 'ללא דחיסה' },
                { id: 'm4a', label: 'M4A', hint: 'AAC, איכותי' },
              ]}
            />
          </div>
          {format === 'mp3' && (
            <div className="space-y-2">
              <div className="text-sm font-medium text-slate-300">איכות:</div>
              <Segmented
                label="איכות MP3"
                value={bitrate}
                onChange={setBitrate}
                options={[
                  { id: 128, label: '128 kbps', hint: 'דיבור' },
                  { id: 192, label: '192 kbps', hint: 'מומלץ' },
                  { id: 320, label: '320 kbps', hint: 'מוזיקה' },
                ]}
              />
            </div>
          )}
        </>
      }
      actionLabel="חלץ אודיו"
      actionIcon={Music}
      blocker={blocker}
      onRun={(outputDir) =>
        window.tapuz.extractAudio({ input: src.path, outputDir, format, ...(format === 'mp3' ? { bitrate } : {}) })
      }
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 2: remove audio
// ---------------------------------------------------------------------------

function RemoveAudioTab() {
  const src = useSource();
  const blocker = sourceBlocker(src) ?? (src.info && !src.info.hasAudio ? 'לסרטון הזה כבר אין שמע' : null);

  return (
    <OperationShell
      input={<SourceInput src={src} />}
      params={<Notice>ייווצר עותק שקט של הסרטון. הווידאו מועתק כמו שהוא — בלי איבוד איכות, ותוך שניות.</Notice>}
      actionLabel="הסר אודיו"
      actionIcon={VolumeX}
      blocker={blocker}
      onRun={(outputDir) => window.tapuz.removeAudio({ input: src.path, outputDir })}
    />
  );
}

// ---------------------------------------------------------------------------
// Tab 3: replace audio
// ---------------------------------------------------------------------------

function ReplaceAudioTab() {
  const video = useSource();
  const audio = useSource();
  const [keepOriginal, setKeepOriginal] = useState(false);
  const [volume, setVolume] = useState(50);

  const blocker =
    sourceBlocker(video) ??
    (!audio.path
      ? 'בחר קובץ אודיו חדש'
      : (audio.error ?? (!audio.info ? 'קורא פרטי קובץ…' : !audio.info.hasAudio ? 'בקובץ האודיו אין שמע' : null)));

  const originalSilent = video.info && !video.info.hasAudio;

  return (
    <OperationShell
      input={
        <>
          <div className="text-xs font-semibold text-slate-400">סרטון</div>
          <SourceInput src={video} />
          <div className="pt-2 text-xs font-semibold text-slate-400">אודיו חדש</div>
          <SourceInput src={audio} label="קובץ אודיו" kind="audio" />
        </>
      }
      params={
        <>
          <Toggle
            label="השאר גם את הסאונד המקורי"
            checked={keepOriginal}
            onChange={setKeepOriginal}
            text="השאר גם את הסאונד המקורי"
            note={keepOriginal ? 'המוזיקה תתערבב עם הסאונד של הסרטון' : 'הסאונד המקורי יוחלף לגמרי'}
          />
          {keepOriginal && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-slate-300">עוצמת המוזיקה</span>
                <span dir="ltr" className="font-bold text-orange-400">{volume}%</span>
              </div>
              <input
                type="range"
                dir="ltr"
                min={0}
                max={100}
                step={5}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="w-full accent-orange-500"
                aria-label="עוצמת המוזיקה"
              />
              {originalSilent && <Notice tone="warn">לסרטון הזה אין סאונד מקורי — יישמע רק האודיו החדש.</Notice>}
            </div>
          )}
          <p className="text-xs text-slate-500">
            אורך התוצאה כאורך הסרטון: אודיו ארוך יותר ייחתך, אודיו קצר יותר ייגמר לפני סוף הסרטון.
          </p>
        </>
      }
      actionLabel="החלף אודיו"
      actionIcon={Replace}
      blocker={blocker}
      onRun={(outputDir) =>
        window.tapuz.replaceAudio({
          input: video.path,
          audioInput: audio.path,
          outputDir,
          keepOriginalAudio: keepOriginal,
          musicVolume: volume / 100,
        })
      }
    />
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function Audio() {
  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-4">
      <div>
        <h2 className="text-3xl font-extrabold text-white">אודיו</h2>
        <p className="mt-1 text-sm text-slate-400">חילוץ, הסרה והחלפה של הסאונד בסרטונים</p>
      </div>
      <Tabs
        tabs={[
          { id: 'extract', label: 'חילוץ אודיו', icon: Music, content: <ExtractAudioTab /> },
          { id: 'remove', label: 'הסרת אודיו', icon: VolumeX, content: <RemoveAudioTab /> },
          { id: 'replace', label: 'החלפת אודיו', icon: Replace, content: <ReplaceAudioTab /> },
        ]}
      />
    </div>
  );
}
