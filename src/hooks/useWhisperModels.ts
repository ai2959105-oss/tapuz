import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModelProgress, WhisperModel } from '../vite-env';

export interface ModelDownloadState {
  jobId: string | null; // null while the request is starting
  progress: ModelProgress | null;
}

/** Installed whisper models + in-flight downloads. One instance per page, shared by its tabs. */
export function useWhisperModels() {
  const api = window.tapuz;
  const [installed, setInstalled] = useState<WhisperModel[]>([]);
  const [sizes, setSizes] = useState<Partial<Record<WhisperModel, number>>>({});
  const [loaded, setLoaded] = useState(false);
  const [downloads, setDownloads] = useState<Partial<Record<WhisperModel, ModelDownloadState>>>({});
  const [errors, setErrors] = useState<Partial<Record<WhisperModel, string>>>({});
  const jobs = useRef(new Map<string, WhisperModel>());

  const refresh = useCallback(async () => {
    const r = await api.listModels();
    setInstalled(r.installed);
    setSizes(r.sizes);
    setLoaded(true);
  }, [api]);

  useEffect(() => {
    void refresh();
    const clear = (m: WhisperModel) =>
      setDownloads((d) => {
        const next = { ...d };
        delete next[m];
        return next;
      });
    const offs = [
      api.onModelProgress((e) => {
        if (!jobs.current.has(e.jobId)) return;
        setDownloads((d) => ({ ...d, [e.model]: { jobId: e.jobId, progress: e } }));
      }),
      api.onModelDone((e) => {
        if (!jobs.current.delete(e.jobId)) return;
        clear(e.model);
        void refresh();
      }),
      api.onModelError((e) => {
        if (!jobs.current.delete(e.jobId)) return;
        clear(e.model);
        if (!e.cancelled) setErrors((x) => ({ ...x, [e.model]: e.error }));
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [api, refresh]);

  const download = async (m: WhisperModel) => {
    setErrors((x) => ({ ...x, [m]: undefined }));
    setDownloads((d) => ({ ...d, [m]: { jobId: null, progress: null } }));
    const r = await api.downloadModel(m);
    if (r.ok) {
      jobs.current.set(r.jobId, m);
      setDownloads((d) => ({ ...d, [m]: { jobId: r.jobId, progress: d[m]?.progress ?? null } }));
    } else {
      setDownloads((d) => {
        const next = { ...d };
        delete next[m];
        return next;
      });
      setErrors((x) => ({ ...x, [m]: r.error }));
    }
  };

  const cancel = async (m: WhisperModel) => {
    const id = downloads[m]?.jobId;
    if (id) await api.cancelModelDownload(id);
  };

  const remove = async (m: WhisperModel) => {
    const r = await api.deleteModel(m);
    if (!r.ok) setErrors((x) => ({ ...x, [m]: r.error }));
    await refresh();
  };

  return { installed, sizes, loaded, downloads, errors, download, cancel, remove };
}
export type WhisperModels = ReturnType<typeof useWhisperModels>;
