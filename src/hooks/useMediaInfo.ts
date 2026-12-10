import { useEffect, useState } from 'react';
import type { MediaInfo } from '../vite-env';

/** ffprobe info (duration, resolution, streams) for a local file; re-runs when the path changes. */
export function useMediaInfo(path: string) {
  const [info, setInfo] = useState<MediaInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setInfo(null);
    setError(null);
    if (!path) {
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    void window.tapuz.probe(path).then((r) => {
      if (!alive) return;
      setLoading(false);
      if (r.ok) setInfo(r.info);
      else setError(r.error);
    });
    return () => {
      alive = false;
    };
  }, [path]);

  return { info, error, loading };
}
