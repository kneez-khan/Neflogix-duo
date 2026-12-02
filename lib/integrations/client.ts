"use client";
/**
 * Browser client for the Integration Hub. Talks to the REAL server routes (/api/v1/integrations/hub/*),
 * not the in-browser mock API: connections, credentials and sync state live on the server.
 * Auth: the signed "srv.*" session token issued at sign-in (plus the httpOnly cookie). Website API keys
 * and secrets are never sent from the browser; this client only manages them through the portal API.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api/client";
import { useApp } from "@/lib/app-state";

function token(): string | null {
  try {
    const raw = sessionStorage.getItem("mlg_session") ?? localStorage.getItem("mlg_session");
    const s = raw ? JSON.parse(raw) as { token?: string; expiresAt?: number } : null;
    return s?.token && (!s.expiresAt || s.expiresAt > Date.now()) ? s.token : null;
  } catch { return null; }
}

export async function hub<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const t = token(); if (t) headers.Authorization = `Bearer ${t}`;
  let res: Response;
  try {
    res = await fetch(`/api/v1/integrations/hub${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "include", cache: "no-store" });
  } catch {
    throw new ApiError("network", "The MarginX server is unreachable. Check your connection and retry.", 0, "NETWORK_ERROR");
  }
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON */ } // eslint-disable-line @typescript-eslint/no-explicit-any
  if (res.ok) return data as T;
  const e = data?.error ?? {};
  const fields: Record<string, string> = e.fields ?? Object.fromEntries((e.issues ?? []).map((i: { field: string; message: string }) => [i.field, i.message]));
  const kind = res.status === 400 ? "validation" : res.status === 401 ? "unauthenticated" : res.status === 403 ? "forbidden" : res.status === 404 ? "not_found"
    : res.status === 409 ? "conflict" : res.status === 422 ? "business_rule" : res.status === 429 ? "rate_limited" : "server";
  const msg = res.status === 401 ? "Your server session has ended. Sign out and sign in again to manage integrations."
    : res.status >= 500 ? `Something went wrong on the server${e.requestId ? ` (ref ${e.requestId})` : ""}. Please try again.` : e.message || "Request failed.";
  const err = new ApiError(kind, msg, res.status, e.code || "ERROR", fields, e.requestId);
  (err as ApiError & { extra?: unknown }).extra = e;
  throw err;
}

/** GET with loading/error state; optional polling while `poll` is truthy (e.g. while jobs run). */
export function useHub<T>(path: string | null, opts: { poll?: number | false } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [n, setN] = useState(0);
  const first = useRef(true);
  useEffect(() => { first.current = true; }, [path]);
  useEffect(() => {
    if (!path) return;
    let live = true;
    const load = () => {
      if (first.current) setLoading(true);
      hub<T>("GET", path).then(d => { if (live) { setData(d); setError(null); } }).catch(e => { if (live) setError(e); })
        .finally(() => { if (live) { setLoading(false); first.current = false; } });
    };
    load();
    const id = opts.poll ? setInterval(() => { if (document.visibilityState === "visible") load(); }, opts.poll) : undefined;
    return () => { live = false; if (id) clearInterval(id); };
  }, [path, n, opts.poll]);
  return { data, error, loading, retry: useCallback(() => setN(x => x + 1), []), setData };
}

/** Mutation with toasts, mirroring lib/app-state useMutation. */
export function useHubMutation() {
  const { toast } = useApp(); const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(method: string, path: string, body?: unknown, success?: string): Promise<{ ok: true; data: T } | { ok: false; error: ApiError }> => {
    setBusy(true);
    try { const data = await hub<T>(method, path, body); if (success) toast({ kind: "success", title: success }); return { ok: true, data }; }
    catch (e) {
      const err = e as ApiError;
      if (!Object.keys(err.fields ?? {}).length) toast({ kind: "error", title: err.kind === "forbidden" ? "Permission denied" : "Action failed", body: err.message });
      return { ok: false, error: err };
    } finally { setBusy(false); }
  }, [toast]);
  return { run, busy };
}

// ---------------- shared view types (mirror lib/server/integrations/views.ts) ----------------
export type Platform = "shopify" | "woocommerce" | "custom";
export type IntStatus = "pending" | "connected" | "error" | "disconnected" | "requires_setup";
export interface IntegrationView {
  id: string; platform: Platform; name: string; url: string; technology: string | null; description: string | null; status: IntStatus; statusMessage: string | null;
  createdAt: string; lastVerifiedAt: string | null; lastSyncAt: string | null; lastSuccessAt: string | null; credentialsRotatedAt: string | null; disconnectedAt: string | null;
  outboundUrl: string | null; outboundEvents: string[];
  stats: { orders: number; products: number; syncErrors: number; failedRequests24h: number; apiCalls24h: number; pendingJobs: number; webhooksIn24h: number; lastWebhookAt: string | null };
}
export interface JobView {
  id: string; integrationId: string; integrationName?: string; kind: string; status: string; attempts: number; maxAttempts: number; progressTotal: number | null; progressDone: number;
  imported: number; updated: number; skipped: number; failed: number; error: string | null; triggeredBy: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null; runAfter: string;
}
export interface EventView { id: string; integrationId: string; integrationName: string; platform: Platform; direction: "in" | "out"; providerEventId: string; topic: string; status: string; attempts: number; error: string | null; receivedAt: string; processedAt: string | null; nextAttemptAt: string | null }
export interface LogView { id: string; integrationId: string; integrationName: string; jobId: string | null; level: "info" | "warn" | "error" | "security"; message: string; ref: string | null; actor: string | null; createdAt: string }
export interface Credentials { integration_id: string; api_key: string; api_secret: string; shown_once: true }
export interface Availability { shopify: { available: boolean; missing: string[] }; woocommerce: { available: boolean; webhooks: boolean; note: string | null }; custom: { available: boolean }; appUrl: string | null }

export const PLATFORM_LABEL: Record<Platform, string> = { shopify: "Shopify", woocommerce: "WooCommerce", custom: "Custom website" };
export const STATUS_LABEL: Record<IntStatus, string> = { pending: "Waiting for first request", connected: "Connected", error: "Error", disconnected: "Disconnected", requires_setup: "Requires setup" };
export const STATUS_TONE: Record<IntStatus, string> = { pending: "warn", connected: "pos", error: "neg", disconnected: "", requires_setup: "warn" };
export const JOB_TONE: Record<string, string> = { queued: "", running: "info", succeeded: "pos", partial: "warn", failed: "neg", cancelled: "" };
