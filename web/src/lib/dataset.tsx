import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type DatasetInfo } from "./api";
import { readStorage, writeStorage } from "./storage";

export const DEFAULT_DATASET_ID = "sample-daily";
const ACTIVE_KEY = "active-dataset";
const UPLOAD_KEY = "uploaded-dataset";

interface DatasetState {
  samples: DatasetInfo[];
  upload: DatasetInfo | null;
  active: DatasetInfo | null;
  activeId: string;
  isLoading: boolean;
  error: Error | null;
  notice: string | null;
  setActive: (id: string) => void;
  registerUpload: (info: DatasetInfo) => void;
  /** Call when the API reports the active dataset no longer exists (expired upload). */
  handleMissing: (err: unknown) => boolean;
  dismissNotice: () => void;
}

const DatasetContext = createContext<DatasetState | null>(null);

function liveUpload(): DatasetInfo | null {
  const u = readStorage<DatasetInfo>(UPLOAD_KEY);
  if (!u || !u.expires_at) return null;
  return new Date(u.expires_at).getTime() > Date.now() ? u : null;
}

export function useDatasetsQuery() {
  return useQuery({ queryKey: ["datasets"], queryFn: api.datasets, staleTime: Infinity });
}

export function DatasetProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const datasets = useDatasetsQuery();
  const [upload, setUpload] = useState<DatasetInfo | null>(liveUpload);
  const [activeId, setActiveId] = useState<string>(() => readStorage<string>(ACTIVE_KEY) ?? DEFAULT_DATASET_ID);
  const [notice, setNotice] = useState<string | null>(null);

  const samples = useMemo(() => datasets.data?.datasets ?? [], [datasets.data]);

  const setActive = useCallback((id: string) => {
    setActiveId(id);
    writeStorage(ACTIVE_KEY, id);
  }, []);

  const registerUpload = useCallback(
    (info: DatasetInfo) => {
      setUpload(info);
      writeStorage(UPLOAD_KEY, info);
      setActive(info.dataset_id);
      setNotice(null);
    },
    [setActive],
  );

  const dropUpload = useCallback(
    (message: string) => {
      if (upload) qc.removeQueries({ predicate: (q) => q.queryKey.includes(upload.dataset_id) });
      setUpload(null);
      writeStorage(UPLOAD_KEY, null);
      setActive(DEFAULT_DATASET_ID);
      setNotice(message);
    },
    [qc, setActive, upload],
  );

  // Expire the upload on schedule rather than waiting for a 404.
  useEffect(() => {
    if (!upload?.expires_at) return;
    const ms = new Date(upload.expires_at).getTime() - Date.now();
    const t = setTimeout(
      () => dropUpload("Your uploaded dataset expired (uploads are kept for one hour). Showing the sample data."),
      Math.max(ms, 0),
    );
    return () => clearTimeout(t);
  }, [upload, dropUpload]);

  const handleMissing = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 404 && upload && activeId === upload.dataset_id) {
        dropUpload("Your uploaded dataset is no longer on the server (it expired or the server restarted). Showing the sample data.");
        return true;
      }
      return false;
    },
    [activeId, dropUpload, upload],
  );

  const active = useMemo(() => {
    if (upload && upload.dataset_id === activeId) return upload;
    return samples.find((d) => d.dataset_id === activeId) ?? samples.find((d) => d.dataset_id === DEFAULT_DATASET_ID) ?? null;
  }, [activeId, samples, upload]);

  const value: DatasetState = {
    samples,
    upload,
    active,
    activeId: active?.dataset_id ?? activeId,
    isLoading: datasets.isLoading,
    error: datasets.error,
    notice,
    setActive,
    registerUpload,
    handleMissing,
    dismissNotice: () => setNotice(null),
  };
  return <DatasetContext.Provider value={value}>{children}</DatasetContext.Provider>;
}

export function useDataset() {
  const ctx = useContext(DatasetContext);
  if (!ctx) throw new Error("useDataset must be used inside DatasetProvider");
  return ctx;
}
