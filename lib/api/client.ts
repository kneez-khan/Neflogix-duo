/**
 * Centralised API client — base URL, request/response interceptors, timeout, error normalisation.
 *
 * Transport:
 *  - NEXT_PUBLIC_API_MODE=live → real fetch() to NEXT_PUBLIC_API_BASE_URL (/api/v1 by default).
 *  - otherwise (default)      → in-browser mock server (lib/mock/server.ts), DEMONSTRATION DATA.
 * Both paths go through the SAME interceptor pipeline.
 * No secrets live here: only NEXT_PUBLIC_* values are read, and the session token is per-user.
 */
import { handle } from "../mock/server";

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "/api/v1";
export const API_MODE: "live" | "mock" = process.env.NEXT_PUBLIC_API_MODE === "live" ? "live" : "mock";
const TIMEOUT_MS = 30_000; // evidence uploads can be several MB

export type ApiErrorKind = "validation" | "unauthenticated" | "forbidden" | "not_found" | "conflict" | "rate_limited" | "server" | "network" | "timeout" | "business_rule";

export class ApiError extends Error {
  constructor(
    public kind: ApiErrorKind, message: string, public status: number,
    public code: string, public fields: Record<string, string> = {}, public requestId?: string, public retryAfter?: number,
  ) { super(message); }
}

export interface RequestConfig { method: string; path: string; body?: unknown; headers: Record<string, string>; meta: { requestId: string; startedAt: number; silent?: boolean } }
type RequestInterceptor = (c: RequestConfig) => RequestConfig;
type ErrorListener = (e: ApiError, c: RequestConfig) => void;

const requestInterceptors: RequestInterceptor[] = [];
const errorListeners: ErrorListener[] = [];
export const onRequest = (fn: RequestInterceptor) => { requestInterceptors.push(fn); return () => { requestInterceptors.splice(requestInterceptors.indexOf(fn), 1); }; };
export const onApiError = (fn: ErrorListener) => { errorListeners.push(fn); return () => { errorListeners.splice(errorListeners.indexOf(fn), 1); }; };

// ---- token provider (set by the auth layer) ----
let tokenProvider: () => string | null = () => null;
export const setTokenProvider = (fn: () => string | null) => { tokenProvider = fn; };

// ---- default REQUEST interceptor: headers, auth, metadata ----
onRequest(c => {
  c.headers["Accept"] = "application/json";
  if (c.body !== undefined) c.headers["Content-Type"] = "application/json";
  c.headers["X-Request-Id"] = c.meta.requestId;
  c.headers["X-Client"] = "mlg-web/0.3";
  const t = tokenProvider();
  if (t) c.headers["Authorization"] = `Bearer ${t}`;
  return c;
});

// ---- demo network conditions (Settings → Developer) ----
export type DemoCondition = "normal" | "slow" | "server_error" | "offline" | "rate_limited" | "empty";
export const getDemoCondition = (): DemoCondition => { try { return (localStorage.getItem("mlg_demo_condition") as DemoCondition) || "normal"; } catch { return "normal"; } };
export const setDemoCondition = (c: DemoCondition) => { try { localStorage.setItem("mlg_demo_condition", c); } catch { /* storage unavailable */ } };

async function mockTransport(c: RequestConfig, signal: AbortSignal): Promise<{ status: number; body: any; headers: Record<string, string> }> {
  const cond = c.path.startsWith("/auth/") ? "normal" : getDemoCondition();
  const delay = cond === "slow" ? 2500 : 250 + Math.random() * 350;
  await new Promise<void>((res, rej) => { const t = setTimeout(res, delay); signal.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("aborted", "AbortError")); }); });
  if (cond === "offline") throw new TypeError("Failed to fetch");
  if (cond === "server_error") return { status: 500, body: { error: { code: "INTERNAL", message: "Unexpected error", requestId: c.meta.requestId } }, headers: {} };
  if (cond === "rate_limited") return { status: 429, body: { error: { code: "RATE_LIMITED", message: "Too many requests" } }, headers: { "retry-after": "30" } };
  const token = c.headers["Authorization"]?.replace(/^Bearer /, "");
  const r = await handle(c.method, c.path, c.body, token);
  if (cond === "empty" && c.method === "GET" && r.status === 200 && Array.isArray(r.body)) return { status: 200, body: [], headers: {} };
  return { status: r.status, body: structuredClone(r.body), headers: r.headers ?? {} };
}

async function liveTransport(c: RequestConfig, signal: AbortSignal) {
  const res = await fetch(API_BASE_URL + c.path, { method: c.method, headers: c.headers, body: c.body === undefined ? undefined : JSON.stringify(c.body), signal, credentials: "include" });
  const text = await res.text();
  let body: any = null; try { body = text ? JSON.parse(text) : null; } catch { body = { error: { message: text } }; }
  return { status: res.status, body, headers: Object.fromEntries(res.headers.entries()) };
}

// ---- RESPONSE interceptor: map every failure to a friendly ApiError ----
function toApiError(status: number, body: any, headers: Record<string, string>): ApiError {
  const e = body?.error ?? {}; const fields = e.fields ?? {}; const rid = e.requestId;
  switch (true) {
    case status === 400: return new ApiError("validation", e.message || "Some fields need attention.", 400, e.code || "VALIDATION_ERROR", fields, rid);
    case status === 401: return new ApiError("unauthenticated", e.code === "INVALID_CREDENTIALS" ? e.message : "Your session has ended. Please sign in again.", 401, e.code || "UNAUTHENTICATED", fields, rid);
    case status === 403: return new ApiError("forbidden", e.message || "You don't have permission to do this.", 403, e.code || "FORBIDDEN", fields, rid);
    case status === 404: return new ApiError("not_found", e.message || "We couldn't find what you were looking for.", 404, e.code || "NOT_FOUND", fields, rid);
    case status === 409: return new ApiError("conflict", e.message || "This record already exists.", 409, e.code || "CONFLICT", fields, rid);
    case status === 422: return new ApiError("business_rule", e.message || "This action isn't allowed right now.", 422, e.code || "BUSINESS_RULE", fields, rid);
    case status === 429: { const ra = Number(headers["retry-after"] ?? 30); return new ApiError("rate_limited", `Too many requests. Please wait ${ra} seconds and try again.`, 429, "RATE_LIMITED", {}, rid, ra); }
    default: return new ApiError("server", "Something went wrong on our side. Please try again — if it keeps happening, contact support" + (rid ? ` (ref ${rid})` : "") + ".", status, e.code || "SERVER_ERROR", {}, rid);
  }
}

export async function request<T>(method: string, path: string, body?: unknown, opts: { silent?: boolean } = {}): Promise<T> {
  let c: RequestConfig = { method, path, body, headers: {}, meta: { requestId: `web_${Math.random().toString(36).slice(2, 10)}`, startedAt: Date.now(), silent: opts.silent } };
  for (const i of requestInterceptors) c = i(c);
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await (API_MODE === "live" ? liveTransport(c, ctrl.signal) : mockTransport(c, ctrl.signal));
    if (res.status >= 200 && res.status < 300) return res.body as T;
    throw toApiError(res.status, res.body, res.headers);
  } catch (raw) {
    const e = raw instanceof ApiError ? raw
      : (raw as Error)?.name === "AbortError" ? new ApiError("timeout", "The request took too long. Check your connection and try again.", 0, "TIMEOUT")
      : new ApiError("network", "You appear to be offline or the server is unreachable. Check your connection and retry.", 0, "NETWORK_ERROR");
    errorListeners.forEach(l => l(e, c));
    throw e;
  } finally { clearTimeout(timer); }
}

export const api = {
  get: <T,>(p: string, o?: { silent?: boolean }) => request<T>("GET", p, undefined, o),
  post: <T,>(p: string, b?: unknown, o?: { silent?: boolean }) => request<T>("POST", p, b ?? {}, o),
  patch: <T,>(p: string, b: unknown) => request<T>("PATCH", p, b),
};
