"use client";
/**
 * Guided tour of the whole portal. Spotlights each feature in place (sidebar + top bar)
 * and explains it. Steps whose target isn't rendered for the current role are skipped.
 * Starts automatically on a user's first sign-in; restart any time via `mx:tour` event
 * (profile menu → "Take the product tour", or the What's new sheet).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";

interface Step { target?: string; group?: string; title: string; body: string }
const nav = (href: string) => `.sidebar [data-tour="${href}"]`;

export const TOUR: Step[] = [
  { title: "Welcome to MarginX", body: "A short tour of every part of the portal: what each section does and when to use it. Only sections your role can open are shown. Use ← → or Enter, and press Esc to stop any time." },

  { target: nav("/dashboard"), group: "Operations", title: "Overview", body: "Your daily health check: expected vs received COD, courier deductions, net profit, delivery and return counts, courier performance and the biggest open leaks." },
  { target: nav("/orders"), group: "Operations", title: "Orders", body: "Every store order with customer, courier, tracking number and COD amount. Add a single order with New order, import many from a CSV, or search, filter and export. Open an order to see its expected courier charges, reconciliation result and ScanProof evidence." },
  { target: nav("/couriers"), group: "Operations", title: "Couriers", body: "Your courier partners with their rate cards, delivery and RTO rates, open exceptions and COD still pending. Admin and Finance can edit rate cards." },
  { target: nav("/settlements"), group: "Operations", title: "Settlements", body: "Courier payout batches: what each courier remitted, the deductions taken, and whether every line matched. Import a new settlement file here." },
  { target: nav("/reconciliation"), group: "Operations", title: "Reconciliation", body: "Compares what each courier should have paid (from the rate card) with what they actually paid, order by order. Run it again after importing new files." },
  { target: nav("/returns"), group: "Operations", title: "Returns & RTO", body: "Returned parcels with their return fees, damage costs and total loss per order." },

  { target: nav("/expenses"), group: "Finance", title: "Expenses", body: "Record packaging, warehouse, marketing, software and damage costs so profit reflects what you really spend." },
  { target: nav("/profit"), group: "Finance", title: "Profit & Margins", body: "True profit after product cost, courier charges, returns, expenses and leaks, broken down by product, courier and city." },
  { target: nav("/discrepancies"), group: "Finance", title: "Discrepancies", body: "Every variance reconciliation found: underpayments, missing settlements, overcharged fees, weight disputes. Review, dispute, recover or write off. The badge counts open cases." },
  { target: nav("/reports"), group: "Finance", title: "Reports", body: "Ready-made CSV exports for your accountant or for courier disputes." },

  { target: nav("/scanproof"), group: "ScanProof", title: "ScanProof overview", body: "Parcel accountability: QR labels, scans and photo evidence from packing to delivery. Shows proof completion, missing evidence, duplicate scans, disputes and evidence waiting for review." },
  { target: nav("/scanproof/scan"), group: "ScanProof", title: "Live Scanner", body: "Pick your checkpoint (packing, handover, delivery, return), scan the label with the phone camera or a handheld scanner, then record photos. Invalid, revoked, duplicate and wrong-courier scans are caught and logged." },
  { target: nav("/scanproof/parcels"), group: "ScanProof", title: "Parcels", body: "Every parcel with a QR code: lifecycle stage, photos, review state and evidence gaps. Open one for its evidence, timeline, scans and QR versions." },
  { target: nav("/scanproof/qr"), group: "ScanProof", title: "QR Generator", body: "Issue a QR code for one order. The code holds only a random token, never customer or COD data. Download it, print a label, regenerate a damaged one, or revoke it." },
  { target: nav("/scanproof/qr/bulk"), group: "ScanProof", title: "Bulk QR & Labels", body: "Select many orders, generate their QR codes in one go, and print A4 sheets (21 labels) or 100 × 150 mm thermal labels." },
  { target: nav("/scanproof/gallery"), group: "ScanProof", title: "Proof Gallery", body: "All evidence photos, filterable by stage, courier and review state. Click a photo to see who took it, when, and its tamper-check fingerprint." },
  { target: nav("/scanproof/timeline"), group: "ScanProof", title: "Activity Timeline", body: "Pick a parcel to see every status change, scan, upload and review in order, with who did it and when." },
  { target: nav("/scanproof/disputes"), group: "ScanProof", title: "Evidence Center", body: "Open a dispute and the parcel's photos, scans, staff activity and COD reconciliation are attached automatically. Assign it, add notes, resolve it, and export an evidence report." },
  { target: nav("/scanproof/history"), group: "ScanProof", title: "Scan History", body: "Every scan attempt, accepted or rejected, with staff member, time and device. Export it to CSV for audits." },
  { target: nav("/scanproof/analytics"), group: "ScanProof", title: "Scan Analytics", body: "Scan acceptance rate, proof completion per stage, evidence gaps by courier, and work by each staff member." },
  { target: nav("/scanproof/settings"), group: "ScanProof", title: "ScanProof Settings", body: "Auto-generate QR codes on import, the duplicate-scan window, minimum photos per stage, manual entry and evidence link expiry." },

  { target: nav("/integrations"), group: "Integrations", title: "Integration Dashboard", body: "Live health of every connected store: imported orders, successful and failed syncs, running jobs with progress, recent webhook events and errors you can retry. Filter by website, status and date." },
  { target: nav("/integrations/connect"), group: "Integrations", title: "Connect Website", body: "A step-by-step wizard for Shopify, WooCommerce or your own website. Nothing shows as connected until MarginX has verified a real request from the store or website." },
  { target: nav("/integrations/websites"), group: "Integrations", title: "Connected Websites", body: "A card for each connection showing status, last sync, orders synced and errors. Open one to sync now, test the connection, read the developer guide, map your website's field names, or view logs." },
  { target: nav("/integrations/credentials"), group: "Integrations", title: "API Credentials", body: "API keys for custom websites. The secret is shown only once when it's created; after that, only the key prefix is visible. Rotate keys with a grace period, or revoke one at once if it leaks." },
  { target: nav("/integrations/webhooks"), group: "Integrations", title: "Webhook Management", body: "Signed events coming in from Shopify and WooCommerce, and the events MarginX sends to your website. Duplicates are processed only once, and failed deliveries are retried automatically or with one click." },
  { target: nav("/integrations/history"), group: "Integrations", title: "Sync History", body: "Every import, whether initial, scheduled, manual, webhook or bulk, with how many orders were new, updated, unchanged or failed. Failed syncs retry automatically, and you can also retry them by hand." },
  { target: nav("/integrations/settings"), group: "Integrations", title: "Integration Settings", body: "Sync schedule, import window, rate limit and request-signature rules, plus what this server can connect to right now (for example, whether Shopify still needs setup)." },
  { group: "Integrations", title: "How imported orders are counted", body: "Website orders appear in Orders as Pending, In Transit or Cancelled. They become Delivered, and their COD counts as received, only when a courier settlement proves it. Cost is never taken from the selling price." },

  { target: nav("/team"), group: "Workspace", title: "Team & Roles", body: "Invite teammates and set their role: Admin, Finance, Operations, Viewer, Warehouse Staff or Courier Staff (tied to one courier company)." },
  { target: nav("/audit"), group: "Workspace", title: "Audit Log", body: "An append-only record of every sign-in, change, permission denial and rejected scan: who, what and when." },
  { target: nav("/settings"), group: "Workspace", title: "Settings", body: "Business details and reconciliation rules, your account, notification sound and alert preferences." },

  { target: ".topbar .search.global", group: "Top bar", title: "Global search", body: "Find any order by number, tracking ID or customer name. Press Ctrl K from anywhere." },
  { target: ".topbar .range-btn", group: "Top bar", title: "Date range", body: "Sets the period for the numbers on finance pages, from the last 7 days to all time." },
  { target: ".topbar .tb-icon", group: "Top bar", title: "Theme", body: "Switch between light, dark, or your system's setting." },
  { target: ".topbar .bell", group: "Top bar", title: "Notifications", body: "Alerts by priority. Critical ones also pop up and play a sound until someone acknowledges them." },
  { target: ".topbar .profile-btn", group: "Top bar", title: "Your account", body: "Account settings, sign out, What's new, and this tour. Open it again from here any time." },
  { target: ".arch-fab", title: "MarginX AI", body: "Ask questions about your data in English or Roman Urdu, e.g. “Which courier owes us the most this month?”" },

  { group: "App", title: "Install MarginX as an app", body: "In Chrome or Edge, use Install in the address bar or the “Install the MarginX app” bar at the bottom of the screen. On iPhone: Share → Add to Home Screen. It opens in its own window, with shortcuts to the Scanner, Orders and Discrepancies." },
  { group: "App", title: "Works with a weak connection", body: "Pages you've opened load even when you're offline. If a page was never opened, you'll see a clear offline screen instead of an error. Live data and uploads still need a connection, and nothing financial is cached." },
  { group: "App", title: "New versions, one tap", body: "When a new version of MarginX is released, a bar appears at the bottom: “A new version of MarginX is ready”. Tap What's new to read the changes, or Update now to switch. Nothing changes until you tap it." },

  { title: "You're all set", body: "Restart this tour any time from your profile menu → Take the product tour." },
];

const PAD = 6, GAP = 14, CARD_W = 340;
const visible = (el: Element | null): el is HTMLElement => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
const isMobile = () => window.matchMedia("(max-width: 760px)").matches;

export function ProductTour({ userId }: { userId?: string }) {
  const [active, setActive] = useState(false);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const doneKey = userId ? `mx_tour_done_${userId}` : null;

  // Only steps the current user can actually see (nav is already filtered by role).
  const [steps, setSteps] = useState<Step[]>(TOUR);
  const start = useCallback(() => {
    // Sidebar lives in a drawer on phones: open it so nav targets are visible.
    if (isMobile()) window.dispatchEvent(new Event("mx:drawer-open"));
    requestAnimationFrame(() => {
      setSteps(TOUR.filter(s => !s.target || visible(document.querySelector(s.target)) || (isMobile() && s.target.startsWith(".sidebar") && document.querySelector(s.target))));
      setI(0); setActive(true);
    });
  }, []);
  const finish = useCallback(() => {
    setActive(false); setRect(null);
    if (doneKey) try { localStorage.setItem(doneKey, "1"); } catch { /* */ }
    if (isMobile()) window.dispatchEvent(new Event("mx:drawer-close"));
  }, [doneKey]);

  useEffect(() => { const h = () => start(); window.addEventListener("mx:tour", h); return () => window.removeEventListener("mx:tour", h); }, [start]);
  useEffect(() => {
    if (!doneKey) return; let done = "1"; try { done = localStorage.getItem(doneKey) ?? ""; } catch { /* */ }
    if (!done) { const t = setTimeout(start, 900); return () => clearTimeout(t); }
  }, [doneKey, start]);

  const step = steps[i];
  const el = useMemo(() => (active && step?.target ? document.querySelector<HTMLElement>(step.target) : null), [active, step]);

  // Keep the spotlight glued to the target through scrolls, resizes and layout shifts.
  useLayoutEffect(() => {
    if (!active) return;
    if (!el) { setRect(null); return; }
    if (step.target?.startsWith(".sidebar") && isMobile()) window.dispatchEvent(new Event("mx:drawer-open"));
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    let raf = 0; let last = "";
    const loop = () => { const r = el.getBoundingClientRect(); const k = `${r.x}|${r.y}|${r.width}|${r.height}`; if (k !== last) { last = k; setRect(r); } raf = requestAnimationFrame(loop); };
    loop(); return () => cancelAnimationFrame(raf);
  }, [active, el, step]);

  const next = useCallback(() => (i < steps.length - 1 ? setI(i + 1) : finish()), [i, steps.length, finish]);
  const back = useCallback(() => setI(x => Math.max(0, x - 1)), []);
  useEffect(() => {
    if (!active) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") finish(); else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); next(); } else if (e.key === "ArrowLeft") back(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [active, next, back, finish]);

  if (!active || !step) return null;

  // Place the card beside the target (right, then below/above, then left), clamped to the viewport.
  const vw = window.innerWidth, vh = window.innerHeight; const w = Math.min(CARD_W, vw - 24);
  let style: React.CSSProperties = { width: w, left: (vw - w) / 2, top: vh / 2, transform: "translateY(-50%)" };
  let side = "center";
  if (rect && !isMobile()) {
    const est = 210;
    if (rect.right + GAP + w < vw - 12) { side = "right"; style = { width: w, left: rect.right + GAP, top: clamp(rect.top + rect.height / 2 - 40, 12, vh - est - 12) }; }
    else if (rect.bottom + GAP + est < vh) { side = "below"; style = { width: w, left: clamp(rect.left + rect.width / 2 - w / 2, 12, vw - w - 12), top: rect.bottom + GAP }; }
    else if (rect.top - GAP - est > 0) { side = "above"; style = { width: w, left: clamp(rect.left + rect.width / 2 - w / 2, 12, vw - w - 12), bottom: vh - rect.top + GAP }; }
    else { side = "left"; style = { width: w, left: Math.max(12, rect.left - GAP - w), top: clamp(rect.top, 12, vh - est - 12) }; }
  } else if (isMobile()) { style = { left: 12, right: 12, bottom: 12, width: "auto" }; side = "sheet"; }

  const pct = ((i + 1) / steps.length) * 100;
  return (
    <div className="tour" aria-live="polite">
      {/* Click-catcher: dims everything except the spotlight. */}
      <div className="tour-block" onClick={next} />
      {rect ? <div className="tour-spot" style={{ left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }} />
        : <div className="tour-dim" />}
      <div className={`tour-card side-${side}`} style={style} role="dialog" aria-modal="true" aria-labelledby="tour-t" aria-describedby="tour-b">
        <div className="tour-prog"><i style={{ width: `${pct}%` }} /></div>
        <div className="tour-top">
          <span className="tour-kicker">{step.group ?? "Tour"} <em>{i + 1} / {steps.length}</em></span>
          <button className="tour-x" onClick={finish} aria-label="End tour"><X size={14} /></button>
        </div>
        <h3 id="tour-t">{step.title}</h3>
        <p id="tour-b">{step.body}</p>
        <div className="tour-foot">
          {i === 0 ? <button className="tour-btn ghost" onClick={finish}>Skip tour</button>
            : <button className="tour-btn ghost" onClick={back}><ArrowLeft size={14} />Back</button>}
          <button className="tour-btn primary" onClick={next} autoFocus>{i === 0 ? "Start tour" : i === steps.length - 1 ? "Finish" : <>Next<ArrowRight size={14} /></>}</button>
        </div>
      </div>
    </div>
  );
}
const clamp = (n: number, a: number, b: number) => Math.min(Math.max(n, a), Math.max(a, b));
