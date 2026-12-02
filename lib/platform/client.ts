"use client";
/** Browser client for the Super Admin platform API (/api/v1/platform). */
import { ApiError } from "@/lib/api/client";

function token(): string | null {
  try { const raw = sessionStorage.getItem("mlg_session") ?? localStorage.getItem("mlg_session"); return raw ? (JSON.parse(raw) as { token?: string }).token ?? null : null; } catch { return null; }
}
export async function platform<T>(method: string, path: string, body?: unknown): Promise<T> {
  const t = token();
  let res: Response;
  try {
    res = await fetch(`/api/v1/platform${path}`, { method, credentials: "include", cache: "no-store",
      headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(t ? { Authorization: `Bearer ${t}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError("network", "The MarginX server is unreachable.", 0, "NETWORK_ERROR"); }
  const data = await res.json().catch(() => null);
  if (res.ok) return data as T;
  const e = data?.error ?? {};
  throw new ApiError(res.status === 403 ? "forbidden" : res.status === 400 ? "validation" : res.status === 401 ? "unauthenticated" : res.status === 404 ? "not_found" : "server",
    e.message ?? "Request failed.", res.status, e.code ?? "ERROR", e.fields ?? {}, e.requestId);
}
export interface ApprovalRow { businessKey: string; businessName: string; ownerUserId: string; ownerName: string; ownerEmail: string; status: "pending" | "approved" | "rejected"; reason: string | null; requestedAt: string; decidedAt: string | null; decidedBy: string | null }
export interface PlatformAuditRow { id: string; at: string; actor: string; action: string; target: string; detail: string | null; ip: string | null }
