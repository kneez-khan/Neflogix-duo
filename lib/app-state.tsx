"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { DEMO_TODAY } from "./mock/data";
import { api, ApiError, request } from "./api/client";

// ---------------- Date range ----------------
export type RangeKey = "7d" | "30d" | "90d" | "all";
export const RANGE_LABEL: Record<RangeKey, string> = { "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", all: "All time" };
const minus = (d: number) => new Date(Date.parse(DEMO_TODAY) - d * 86_400_000).toISOString().slice(0, 10);
export const rangeQuery = (r: RangeKey) => r === "all" ? "" : `from=${minus(r === "7d" ? 6 : r === "30d" ? 29 : 89)}&to=${DEMO_TODAY}`;

// ---------------- Toasts ----------------
export interface Toast { id: number; kind: "success" | "error" | "info"; title: string; body?: string }

interface AppCtx {
  range: RangeKey; setRange: (r: RangeKey) => void;
  toasts: Toast[]; toast: (t: Omit<Toast, "id">) => void; dismiss: (id: number) => void;
  refreshKey: number; bump: () => void;
}
const Ctx = createContext<AppCtx | null>(null);

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const [range, setRangeState] = useState<RangeKey>("90d");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [refreshKey, setRefresh] = useState(0);
  useEffect(() => { try { const r = localStorage.getItem("mlg_range") as RangeKey; if (r && r in RANGE_LABEL) setRangeState(r); } catch { /* ignore */ } }, []);
  const setRange = useCallback((r: RangeKey) => { setRangeState(r); try { localStorage.setItem("mlg_range", r); } catch { /* ignore */ } }, []);
  const dismiss = useCallback((id: number) => setToasts(t => t.filter(x => x.id !== id)), []);
  const toast = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts(x => [...x.slice(-3), { ...t, id }]);
    setTimeout(() => dismiss(id), 5000);
  }, [dismiss]);
  const bump = useCallback(() => setRefresh(k => k + 1), []);
  const value = useMemo(() => ({ range, setRange, toasts, toast, dismiss, refreshKey, bump }), [range, setRange, toasts, toast, dismiss, refreshKey, bump]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useApp = () => { const c = useContext(Ctx); if (!c) throw new Error("useApp outside provider"); return c; };

// ---------------- Data hook ----------------
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const { refreshKey } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true; setLoading(true); setError(null);
    api.get<T>(path).then(d => { if (live) setData(d); }).catch(e => { if (live) setError(e); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, n, refreshKey, ...deps]);
  return { data, error, loading, retry: () => setN(x => x + 1), setData };
}

/** Mutation helper: runs the request, shows toast on success / non-field errors. */
export function useMutation() {
  const { toast, bump } = useApp();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(method: "POST" | "PATCH", path: string, body: unknown, success?: string): Promise<{ ok: true; data: T } | { ok: false; error: ApiError }> => {
    setBusy(true);
    try {
      const data = await request<T>(method, path, body);
      if (success) toast({ kind: "success", title: success });
      bump();
      return { ok: true, data };
    } catch (e) {
      const err = e as ApiError;
      if (!Object.keys(err.fields ?? {}).length && err.status !== 401) toast({ kind: "error", title: err.kind === "forbidden" ? "Permission denied" : "Action failed", body: err.message });
      return { ok: false, error: err };
    } finally { setBusy(false); }
  }, [toast, bump]);
  return { run, busy };
}
