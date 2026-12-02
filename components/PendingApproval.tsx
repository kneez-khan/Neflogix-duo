"use client";
import { useEffect, useState } from "react";
import { Clock, LogOut, RefreshCw, ShieldX } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { LogoWordmark } from "./Logo";

/**
 * Shown instead of the app while the platform Super Admin hasn't approved this business.
 * The server refuses every data route for such sessions anyway; this screen just explains why
 * and checks the real status every 15 seconds.
 */
export function PendingApproval() {
  const { session, logout } = useAuth();
  const [status, setStatus] = useState(session?.business.approval ?? "pending");
  const [reason, setReason] = useState(session?.business.approvalReason ?? null);
  const [checking, setChecking] = useState(false);
  const [lastCheck, setLastCheck] = useState<Date | null>(null);

  async function check() {
    setChecking(true);
    try {
      const res = await fetch("/api/v1/platform/my-status", { headers: session?.token ? { Authorization: `Bearer ${session.token}` } : {}, credentials: "include", cache: "no-store" });
      if (res.status === 401) { void logout("expired"); return; }
      if (res.ok) {
        const d = await res.json() as { approval: "approved" | "pending" | "rejected"; reason: string | null };
        setStatus(d.approval); setReason(d.reason); setLastCheck(new Date());
        if (d.approval === "approved") {
          // Persist the new state into the stored session, then reload so every module picks it up.
          try {
            for (const store of [sessionStorage, localStorage]) {
              const raw = store.getItem("mlg_session"); if (!raw) continue;
              const s = JSON.parse(raw); s.business = { ...s.business, approval: "approved", approvalReason: null }; store.setItem("mlg_session", JSON.stringify(s));
            }
          } catch { /* storage blocked */ }
          window.location.assign("/dashboard");
        }
      }
    } catch { /* offline: try again on next tick */ } finally { setChecking(false); }
  }
  useEffect(() => { void check(); const t = setInterval(check, 15_000); return () => clearInterval(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rejected = status === "rejected";
  return (
    <main className="pa-wrap">
      <div className="pa-card" role="status" aria-live="polite">
        <LogoWordmark height={30} />
        <span className={`pa-ic ${rejected ? "neg" : ""}`}>{rejected ? <ShieldX size={28} /> : <Clock size={28} />}</span>
        <h1>{rejected ? "Your business account wasn't approved" : "Your business account is waiting for approval"}</h1>
        <p>
          {rejected
            ? <>The MarginX platform administrator declined <b>{session?.business.name}</b>.{reason ? <> Reason: <i>“{reason}”</i>.</> : null} Contact support if you think this is a mistake.</>
            : <>Thanks for signing up, {session?.user.name.split(" ")[0]}. Every new business on MarginX is reviewed by the platform administrator before it can use the portal. <b>{session?.business.name}</b> will get full Admin access as soon as it's approved. This page checks automatically.</>}
        </p>
        <ul className="pa-facts">
          <li><span>Business</span><b>{session?.business.name}</b></li>
          <li><span>Account</span><b>{session?.user.email}</b></li>
          <li><span>Status</span><b className={rejected ? "neg" : "warn-t"}>{rejected ? "Rejected" : "Pending approval"}</b></li>
        </ul>
        <div className="pa-actions">
          {!rejected && <button className="btn" onClick={check} disabled={checking}><RefreshCw size={15} className={checking ? "spin" : ""} />{checking ? "Checking…" : "Check now"}</button>}
          <button className="btn ghost" onClick={() => logout("manual")}><LogOut size={15} />Sign out</button>
        </div>
        {lastCheck && !rejected && <small className="faint">Last checked {lastCheck.toLocaleTimeString()}</small>}
      </div>
      <style>{`
        .pa-wrap { min-height: 100vh; display: grid; place-items: center; padding: 24px 16px; background: radial-gradient(120% 90% at 50% 0%, var(--accent-soft), var(--bg) 60%); }
        .pa-card { width: min(520px, 100%); display: grid; justify-items: center; gap: 14px; text-align: center; padding: 32px 28px; border-radius: 20px; background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow-lg); }
        .pa-card h1 { margin: 4px 0 0; font-size: 20px; letter-spacing: -.02em; }
        .pa-card p { margin: 0; color: var(--muted); font-size: 14px; line-height: 1.55; }
        .pa-ic { width: 60px; height: 60px; border-radius: 18px; display: grid; place-items: center; background: var(--warn-soft); color: var(--warn); }
        .pa-ic.neg { background: var(--neg-soft); color: var(--neg); }
        .pa-facts { list-style: none; margin: 4px 0 0; padding: 0; width: 100%; display: grid; gap: 0; border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
        .pa-facts li { display: flex; justify-content: space-between; gap: 12px; padding: 10px 14px; font-size: 13.5px; }
        .pa-facts li + li { border-top: 1px solid var(--border); }
        .pa-facts span { color: var(--muted); }
        .pa-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
        .spin { animation: pa-spin 1s linear infinite; } @keyframes pa-spin { to { transform: rotate(360deg); } }
      `}</style>
    </main>
  );
}
