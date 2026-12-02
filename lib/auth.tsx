"use client";
/**
 * Session management (demo implementation of ARCHITECTURE.md §6).
 * Production design: httpOnly cookie set by the server. In demo mode the token is held in
 * sessionStorage (or localStorage when "Keep me signed in"), and a non-sensitive presence
 * cookie lets middleware.ts redirect unauthenticated page requests before render.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, onApiError, setTokenProvider } from "./api/client";
import { ensureMockSessionUser } from "./mock/server";
import type { Session } from "./types";

const KEY = "mlg_session";
const PRESENCE_COOKIE = "mlg_auth";

function readStored(): Session | null {
  try {
    const raw = sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    return s.expiresAt > Date.now() ? s : null;
  } catch { return null; }
}
function clearStored() {
  try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); } catch { /* ignore */ }
  document.cookie = `${PRESENCE_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
}

interface AuthCtx {
  session: Session | null; ready: boolean;
  login: (email: string, password: string, remember: boolean) => Promise<Session>;
  signup: (input: { name: string; email: string; password: string; role: "admin" | "finance" | "ops" | "viewer"; businessName?: string; remember: boolean }) => Promise<Session>;
  logout: (reason?: "expired" | "manual") => Promise<void>;
}
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const ref = useRef<Session | null>(null);
  ref.current = session;

  useEffect(() => {
    setTokenProvider(() => ref.current?.token ?? null);
    const s = readStored();
    if (s) {
      ensureMockSessionUser(s.user, s.business?.name);
      setSession(s);
      setReady(true);
      return;
    }
    // Recover session seamlessly from httpOnly/Supabase server cookie when client storage is empty (e.g. new tab).
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    fetch("/api/v1/auth/session", { credentials: "include", signal: ctrl.signal, cache: "no-store" })
      .then(async r => (r.ok ? ((await r.json()) as { session: Session | null }).session : null))
      .catch(() => null)
      .then(srv => {
        if (cancelled) return;
        if (srv) {
          ensureMockSessionUser(srv.user, srv.business?.name);
          try { sessionStorage.setItem(KEY, JSON.stringify(srv)); } catch { /* ignore */ }
          document.cookie = `${PRESENCE_COOKIE}=1; Path=/; SameSite=Lax; Max-Age=${Math.floor((srv.expiresAt - Date.now()) / 1000)}`;
          ref.current = srv;
          setSession(srv);
        }
        setReady(true);
      })
      .finally(() => clearTimeout(timer));
    return () => { cancelled = true; ctrl.abort(); clearTimeout(timer); };
  }, []);

  const logout = useCallback(async (reason: "expired" | "manual" = "manual") => {
    if (ref.current && reason === "manual") {
      try { await api.post("/auth/logout", {}, { silent: true }); } catch { /* best effort */ }
      try { await fetch("/api/v1/auth/logout", { method: "POST", credentials: "include" }); } catch { /* best effort */ }
    }
    clearStored(); setSession(null); ref.current = null;
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.assign(reason === "expired" ? `/login?reason=expired&next=${next}` : "/login?reason=signed_out");
  }, []);

  const persistSession = useCallback((s: Session, remember: boolean) => {
    ensureMockSessionUser(s.user, s.business?.name);
    const store = remember ? localStorage : sessionStorage;
    try { store.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked: session stays in memory */ }
    document.cookie = `${PRESENCE_COOKIE}=1; Path=/; SameSite=Lax; Max-Age=${Math.floor((s.expiresAt - Date.now()) / 1000)}`;
    ref.current = s; setSession(s);
  }, []);

  const login = useCallback(async (email: string, password: string, remember: boolean) => {
    // The server decides (real credentials, Super Admin, business approval). The in-browser demo API is
    // signed in too so demo pages work; if only the server accepts the credentials, its session is used.
    let s: Session | null = null; let mockErr: unknown = null;
    try { s = await api.post<Session>("/auth/login", { email, password, remember }); } catch (e) { mockErr = e; }
    try {
      const res = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, remember }),
        credentials: "include",
      });
      if (res.ok) {
        const srv = (await res.json()) as Session;
        if (!s) {
          s = srv;
        } else {
          if (srv.token) s.token = srv.token;
          s.business = { ...s.business, ...srv.business };
          if (srv.user) s.user = { ...s.user, ...srv.user };
        }
      } else if (res.status === 401 && s && (s.user.role === "superadmin")) {
        s = null; mockErr = new ApiError("unauthenticated", "Email or password is incorrect.", 401, "INVALID_CREDENTIALS"); // server is authoritative for the Super Admin
      }
    } catch { /* server unreachable: fall back to the demo session */ }
    if (!s) throw mockErr ?? new ApiError("unauthenticated", "Email or password is incorrect.", 401, "INVALID_CREDENTIALS");
    persistSession(s, remember);
    return s;
  }, [persistSession]);

  const signup = useCallback(async (input: { name: string; email: string; password: string; role: "admin" | "finance" | "ops" | "viewer"; businessName?: string; remember: boolean }) => {
    const stableId = `usr_${Math.random().toString(36).slice(2, 10)}`;
    // Register on server first if available, and in mock backend
    let srvSession: Session | null = null;
    try {
      const res = await fetch("/api/v1/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: stableId, ...input }),
        credentials: "include",
      });
      if (res.ok) {
        srvSession = (await res.json()) as Session;
      } else if (res.status === 409) {
        const err = await res.json();
        throw new ApiError("conflict", err?.error?.message || "Email already exists.", 409, "CONFLICT", err?.error?.fields);
      }
    } catch (e) {
      if (e instanceof ApiError) throw e;
    }

    const s = await api.post<Session>("/auth/signup", { id: srvSession?.user.id ?? stableId, ...input });
    if (srvSession?.token) s.token = srvSession.token;
    if (srvSession?.business) s.business = { ...s.business, ...srvSession.business }; // carries approval: "pending"
    persistSession(s, input.remember);
    return s;
  }, [persistSession]);

  // Global 401 handling → session expired.
  useEffect(() => onApiError((e: ApiError, c) => {
    if (e.status === 401 && !c.path.startsWith("/auth/login") && ref.current) logout("expired");
  }), [logout]);

  // Session expiry timer.
  useEffect(() => {
    if (!session) return;
    const id = setInterval(() => { if (Date.now() >= session.expiresAt) logout("expired"); }, 15_000);
    return () => clearInterval(id);
  }, [session, logout]);

  const value = useMemo(() => ({ session, ready, login, signup, logout }), [session, ready, login, signup, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => { const c = useContext(Ctx); if (!c) throw new Error("useAuth outside AuthProvider"); return c; };
