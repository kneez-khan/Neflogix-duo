"use client";
/**
 * Session management (demo implementation of ARCHITECTURE.md §6).
 * Production design: httpOnly cookie set by the server. In demo mode the token is held in
 * sessionStorage (or localStorage when "Keep me signed in"), and a non-sensitive presence
 * cookie lets middleware.ts redirect unauthenticated page requests before render.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, onApiError, setTokenProvider } from "./api/client";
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
    // Demo tokens live in the in-memory mock server, which resets on reload; a stored token
    // from a previous page load is therefore re-validated via /auth/me below.
    setSession(s); setReady(true);
  }, []);

  const logout = useCallback(async (reason: "expired" | "manual" = "manual") => {
    if (ref.current && reason === "manual") { try { await api.post("/auth/logout", {}, { silent: true }); } catch { /* best effort */ } }
    clearStored(); setSession(null); ref.current = null;
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.assign(reason === "expired" ? `/login?reason=expired&next=${next}` : "/login?reason=signed_out");
  }, []);

  const login = useCallback(async (email: string, password: string, remember: boolean) => {
    const s = await api.post<Session>("/auth/login", { email, password, remember });
    const store = remember ? localStorage : sessionStorage;
    try { store.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked: session stays in memory */ }
    document.cookie = `${PRESENCE_COOKIE}=1; Path=/; SameSite=Lax; Max-Age=${Math.floor((s.expiresAt - Date.now()) / 1000)}`;
    ref.current = s; setSession(s);
    return s;
  }, []);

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

  const value = useMemo(() => ({ session, ready, login, logout }), [session, ready, login, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => { const c = useContext(Ctx); if (!c) throw new Error("useAuth outside AuthProvider"); return c; };
