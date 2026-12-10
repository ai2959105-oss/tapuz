import { useRef, useState } from 'react';
import type { FileKind, MediaInfo } from '../vite-env';
import FilePicker from './FilePicker';
import MediaPreview from './MediaPreview';
import { useMediaInfo } from '../hooks/useMediaInfo';
import { formatClock } from '../lib/format';

/** A single source file for an operation tab: picker + ffprobe info + preview. */

type MediaEl = HTMLVideoElement & HTMLAudioElement;

export function mediaMeta(info: MediaInfo | null | undefined, loading?: boolean): string | null {
  if (loading) return 'קורא פרטי קובץ…';
  if (!info) return null;
  return [
    formatClock(info.duration),
    info.width && info.height ? `${info.width}×${info.height}` : null,
    info.hasAudio ? null : 'ללא שמע',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Selected file + its ffprobe info + a ref to its preview element. */
export function useSource() {
  const [path, setPath] = useState('');
  const { info, error, loading } = useMediaInfo(path);
  const ref = useRef<MediaEl>(null);
  return { path, setPath, info, error, loading, ref };
}
export type Source = ReturnType<typeof useSource>;

export function SourceInput({
  src,
  label = 'סרטון',
  kind = 'video',
  preview = true,
}: {
  src: Source;
  label?: string;
  kind?: FileKind;
  /** false → the tab renders its own preview */
  preview?: boolean;
}) {
  // 'media' (audio or video) previews as whatever the file turns out to contain
  const previewKind =
    kind === 'media' ? (src.info?.hasVideo ? 'video' : src.info ? 'audio' : null) : kind === 'subtitles' ? null : kind;
  return (
    <>
      <FilePicker
        label={label}
        kind={kind}
        value={src.path}
        onChange={src.setPath}
        meta={mediaMeta(src.info, src.loading)}
        error={src.error}
      />
      {preview && src.path && !src.error && previewKind && <MediaPreview ref={src.ref} path={src.path} kind={previewKind} />}
    </>
  );
}

/** Common "why can't I run yet" for a single video source. */
export function sourceBlocker(src: Source, needVideo = true): string | null {
  if (!src.path) return 'בחר קובץ כדי להתחיל';
  if (src.error) return src.error;
  if (src.loading || !src.info) return 'קורא פרטי קובץ…';
  if (needVideo && !src.info.hasVideo) return 'הקובץ אינו מכיל וידאו';
  return null;
}

