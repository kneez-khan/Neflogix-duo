"use client";
/**
 * PWA lifecycle UI, pinned to the bottom of the screen:
 *  1. "New version available": a new service worker is waiting; Update activates it and reloads.
 *  2. "Install MarginX": the browser offers installation (or iOS needs Share → Add to Home Screen).
 *  3. "What's new": shown once after updating to a version with release notes.
 */
import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, RefreshCw, Share, Sparkles, X } from "lucide-react";
import { APP_VERSION, LATEST } from "@/lib/release";

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
const K_SEEN = "mx_seen_version", K_INSTALL_SNOOZE = "mx_install_snooze";
const CHECK_EVERY = 30 * 60_000;
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

export function PwaManager() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [install, setInstall] = useState<BIPEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [notes, setNotes] = useState<"bar" | "sheet" | null>(null);
  const [updating, setUpdating] = useState(false);
  const reloading = useRef(false);

  // Register the worker and watch for updates (production only: dev rebuilds would nag constantly).
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const track = (reg: ServiceWorkerRegistration) => {
      if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const sw = reg.installing; if (!sw) return;
        sw.addEventListener("statechange", () => { if (sw.state === "installed" && navigator.serviceWorker.controller) setWaiting(sw); });
      });
    };
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(reg => {
      track(reg);
      const check = () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); };
      timer = setInterval(check, CHECK_EVERY);
      document.addEventListener("visibilitychange", check);
      window.addEventListener("online", check);
    }).catch(() => { /* unsupported or blocked: app works without it */ });
    const onCtrl = () => { if (reloading.current) return; reloading.current = true; window.location.reload(); };
    navigator.serviceWorker.addEventListener("controllerchange", onCtrl);
    return () => { if (timer) clearInterval(timer); navigator.serviceWorker.removeEventListener("controllerchange", onCtrl); };
  }, []);

  // Install prompt.
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone;
    if (standalone) return;
    const snoozed = Number(get(K_INSTALL_SNOOZE) ?? 0) > Date.now();
    const onBip = (e: Event) => { e.preventDefault(); if (!snoozed) setInstall(e as BIPEvent); };
    const onInstalled = () => setInstall(null);
    window.addEventListener("beforeinstallprompt", onBip); window.addEventListener("appinstalled", onInstalled);
    const ua = navigator.userAgent;
    if (!snoozed && /iphone|ipad|ipod/i.test(ua) && /safari/i.test(ua) && !/crios|fxios/i.test(ua)) { const t = setTimeout(() => setIos(true), 4000); return () => clearTimeout(t); }
    return () => { window.removeEventListener("beforeinstallprompt", onBip); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  // Opened on demand from the profile menu.
  useEffect(() => { const h = () => setNotes("sheet"); window.addEventListener("mx:whats-new", h); return () => window.removeEventListener("mx:whats-new", h); }, []);

  // What's new: once per version, but not on someone's very first visit.
  useEffect(() => {
    const seen = get(K_SEEN);
    if (seen && seen !== APP_VERSION && LATEST?.version === APP_VERSION) setNotes("bar");
    if (!seen || seen === APP_VERSION) put(K_SEEN, APP_VERSION);
  }, []);

  const update = () => { if (!waiting) return; setUpdating(true); put(K_SEEN, get(K_SEEN) ?? APP_VERSION); waiting.postMessage("SKIP_WAITING"); setTimeout(() => window.location.reload(), 4000); };
  const snoozeInstall = () => { put(K_INSTALL_SNOOZE, String(Date.now() + 14 * 86_400_000)); setInstall(null); setIos(false); };
  const doInstall = async () => { if (!install) return; await install.prompt(); const r = await install.userChoice; if (r.outcome !== "accepted") snoozeInstall(); setInstall(null); };
  const closeNotes = () => { put(K_SEEN, APP_VERSION); setNotes(null); };

  // One bar at a time: an update beats release notes, which beat install.
  let bar: React.ReactNode = null;
  if (waiting) bar = (
    <div className="pwa-bar" role="status">
      <span className="pwa-ic accent"><RefreshCw size={15} className={updating ? "spin" : ""} /></span>
      <div className="pwa-txt"><b>A new version of MarginX is ready</b><span>Includes the latest features and fixes. It takes a second.</span></div>
      <div className="pwa-acts">
        <button className="pwa-btn" onClick={() => setNotes("sheet")}>What’s new</button>
        <button className="pwa-btn primary" onClick={update} disabled={updating}>{updating ? "Updating…" : "Update now"}</button>
      </div>
    </div>);
  else if (notes === "bar") bar = (
    <div className="pwa-bar" role="status">
      <span className="pwa-ic accent"><Sparkles size={15} /></span>
      <div className="pwa-txt"><b>Updated to v{APP_VERSION}</b><span>{LATEST.title}</span></div>
      <div className="pwa-acts">
        <button className="pwa-btn primary" onClick={() => setNotes("sheet")}>See what’s new</button>
        <button className="pwa-x" onClick={closeNotes} aria-label="Dismiss"><X size={15} /></button>
      </div>
    </div>);
  else if (install || ios) bar = (
    <div className="pwa-bar pwa-install" role="dialog" aria-labelledby="pwa-install-t">
      <img className="pwa-logo" src="/icons/icon-192.png" alt="" width={44} height={44} />
      <div className="pwa-txt">
        <b id="pwa-install-t">Install MarginX <span className="pwa-free">Free</span></b>
        {ios
          ? <span>Tap <Share size={12} style={{ verticalAlign: "-2px" }} /> <b>Share</b>, then <b>Add to Home Screen</b>.</span>
          : <span className="pwa-perks"><i>Opens in one tap</i><i>Its own window</i><i>Works offline</i></span>}
      </div>
      <div className="pwa-acts">
        <button className="pwa-btn" onClick={snoozeInstall}>Not now</button>
        {install && <button className="pwa-btn accent" onClick={doInstall}><ArrowDownToLine size={14} />Install</button>}
      </div>
    </div>);

  return <>
    {bar && <div className="pwa-dock">{bar}</div>}
    {notes === "sheet" && <WhatsNew onClose={() => { closeNotes(); }} onUpdate={waiting ? update : undefined} updating={updating} />}
  </>;
}

function WhatsNew({ onClose, onUpdate, updating }: { onClose: () => void; onUpdate?: () => void; updating: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="pwa-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="pwa-sheet" role="dialog" aria-modal="true" aria-labelledby="wn-title">
        <div className="pwa-sheet-head">
          <div><span className="pwa-ver">v{LATEST.version} · {new Date(LATEST.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
            <h2 id="wn-title">{LATEST.title}</h2></div>
          <button className="pwa-x" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <ul className="pwa-notes">
          {LATEST.items.map((it, i) => <li key={i}><span className={`pwa-tag t-${it.tag.toLowerCase()}`}>{it.tag}</span><span>{it.text}</span></li>)}
        </ul>
        <div className="pwa-sheet-foot">
          <button className="pwa-btn" onClick={() => { onClose(); window.dispatchEvent(new Event("mx:tour")); }}>Take the tour</button>
          {onUpdate ? <button className="pwa-btn primary" onClick={onUpdate} disabled={updating}>{updating ? "Updating…" : "Update now"}</button>
            : <button className="pwa-btn primary" onClick={onClose}>Got it</button>}
        </div>
      </div>
    </div>
  );
}
