"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellRing, CheckCheck, ChevronRight, FileWarning, GitCompareArrows, QrCode, Settings, ShieldAlert, Users, Volume2, VolumeX, Wallet, X, Info } from "lucide-react";
import { api } from "@/lib/api/client";
import { useApp } from "@/lib/app-state";
import { getPrefs, onPrefs, playAlert, primeAudio, speakAlert, stopSpeaking, PRIORITIES, PRIORITY_TONE, RANK, setPrefs, type AlertPrefs } from "@/lib/alerts";
import type { Notification, NotificationCategory, Priority } from "@/lib/types";

const CAT_ICON: Record<NotificationCategory, React.ReactNode> = {
  Discrepancy: <FileWarning size={16} />, Settlement: <Wallet size={16} />, Security: <ShieldAlert size={16} />,
  Reconciliation: <GitCompareArrows size={16} />, Team: <Users size={16} />, System: <Info size={16} />, ScanProof: <QrCode size={16} />,
};
const POLL_MS = 15_000;
const POP_MS: Record<Priority, number | null> = { Critical: null, High: 12_000, Medium: 8_000, Low: 5_000 };

function ago(iso: string) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}
const PBadge = ({ p }: { p: Priority }) => <span className={`prio prio-${PRIORITY_TONE[p]}`}><i />{p}</span>;

export function NotificationCenter() {
  const router = useRouter(); const { refreshKey } = useApp();
  const [items, setItems] = useState<Notification[] | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Priority | "All">("All");
  const [pops, setPops] = useState<Notification[]>([]);
  const [prefs, setP] = useState<AlertPrefs>(() => (typeof window === "undefined" ? { sound: true } as AlertPrefs : getPrefs()));
  const seen = useRef<Set<string> | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => { primeAudio(); setP(getPrefs()); return onPrefs(setP); }, []);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (open && wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", h); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
  }, [open]);

  const dismissPop = useCallback((id: string) => setPops(p => p.filter(x => x.id !== id)), []);

  const poll = useCallback(async () => {
    try {
      const list = await api.get<Notification[]>("/notifications", { silent: true }); setErr(false); setItems(list);
      if (!seen.current) { seen.current = new Set(list.map(n => n.id)); return; } // first load: no sounds for history
      const fresh = list.filter(n => !seen.current!.has(n.id) && !n.read);
      list.forEach(n => seen.current!.add(n.id));
      if (!fresh.length) return;
      const p = getPrefs();
      const top = fresh.reduce((a, b) => RANK[b.priority] > RANK[a.priority] ? b : a);
      playAlert(top.priority);
      speakAlert(fresh.map(n => ({ priority: n.priority, title: n.title, body: n.body })));
      const toPop = fresh.filter(n => RANK[n.priority] >= RANK[p.popupMin]).sort((a, b) => RANK[b.priority] - RANK[a.priority]);
      if (toPop.length) setPops(cur => [...toPop, ...cur].slice(0, 4));
    } catch { setErr(true); }
  }, []);

  useEffect(() => { void poll(); const id = setInterval(poll, POLL_MS); return () => clearInterval(id); }, [poll]);
  useEffect(() => { if (seen.current) void poll(); }, [refreshKey, poll]);

  // Auto-dismiss pop-ups by priority (Critical stays until acknowledged).
  useEffect(() => {
    const timers = pops.map(n => POP_MS[n.priority] ? setTimeout(() => dismissPop(n.id), POP_MS[n.priority]!) : null);
    return () => timers.forEach(t => t && clearTimeout(t));
  }, [pops, dismissPop]);

  const unread = (items ?? []).filter(n => !n.read);
  const topUnread = unread.reduce<Priority | null>((a, n) => !a || RANK[n.priority] > RANK[a] ? n.priority : a, null);
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s/, "");
    document.title = unread.length ? `(${unread.length}) ${base}` : base;
  }, [unread.length]);

  const counts = useMemo(() => Object.fromEntries(PRIORITIES.map(p => [p, unread.filter(n => n.priority === p).length])) as Record<Priority, number>, [unread]);
  const shown = (items ?? []).filter(n => filter === "All" || n.priority === filter);

  const markRead = async (ids?: string[]) => {
    setItems(cur => cur?.map(n => !ids || ids.includes(n.id) ? { ...n, read: true } : n) ?? cur);
    try { await api.post("/notifications/read", ids ? { ids } : {}, { silent: true }); } catch { void poll(); }
  };
  const go = (n: Notification) => { stopSpeaking(); void markRead([n.id]); dismissPop(n.id); setOpen(false); router.push(n.href); };

  return (
    <>
      <div className="pop-wrap" ref={wrap}>
        <button className={`btn ghost icon bell ${topUnread ? `bell-${PRIORITY_TONE[topUnread]}` : ""}`} onClick={() => setOpen(o => !o)} aria-expanded={open}
          aria-label={`Notifications${unread.length ? `, ${unread.length} unread${topUnread ? `, highest priority ${topUnread}` : ""}` : ""}`}>
          {topUnread === "Critical" ? <BellRing size={19} /> : <Bell size={19} />}
          {unread.length > 0 && <span className="bell-count">{unread.length > 9 ? "9+" : unread.length}</span>}
        </button>
        {open && <div className="popover ncenter" role="dialog" aria-label="Notifications">
          <div className="nc-head">
            <div className="nc-head-txt"><b>Notifications</b><span>{unread.length ? `${unread.length} unread` : "All caught up"}</span></div>
            <div className="nc-tools">
              <button className="nc-tool" onClick={() => { if (prefs.sound) stopSpeaking(); setPrefs({ sound: !prefs.sound }); }} aria-pressed={prefs.sound} title={prefs.sound ? "Mute alert sounds" : "Unmute alert sounds"} aria-label={prefs.sound ? "Mute alert sounds" : "Unmute alert sounds"}>
                {prefs.sound ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>
              <button className="nc-tool" onClick={() => markRead()} disabled={!unread.length} title="Mark all as read" aria-label="Mark all as read"><CheckCheck size={16} /></button>
              <button className="nc-tool" onClick={() => setOpen(false)} title="Close" aria-label="Close notifications"><X size={16} /></button>
            </div>
          </div>
          <div className="nc-filters" role="tablist" aria-label="Filter by priority">
            {(["All", ...PRIORITIES] as const).map(p => <button key={p} role="tab" aria-selected={filter === p} className={`nc-chip ${p !== "All" ? `chip-${PRIORITY_TONE[p]}` : ""}`} onClick={() => setFilter(p)}>
              {p}{p === "All" ? (unread.length ? <em>{unread.length}</em> : null) : counts[p] ? <em>{counts[p]}</em> : null}</button>)}
          </div>
          <div className="nc-list">
            {err && !items ? <div className="nc-empty"><b>Couldn’t load notifications</b><button className="nc-link" onClick={poll}>Try again</button></div>
              : !items ? <div className="nc-skel">{[0, 1, 2].map(i => <div key={i}><span /><span><i /><i /></span></div>)}</div>
              : !shown.length ? <div className="nc-empty"><b>Nothing here</b><span>No {filter === "All" ? "" : filter.toLowerCase() + "-priority "}notifications.</span></div>
              : (() => {
                const list = shown.slice(0, 40);
                const groups: [string, Notification[]][] = [["New", list.filter(n => !n.read)], ["Earlier", list.filter(n => n.read)]];
                return groups.filter(([, g]) => g.length).map(([label, g]) => <section key={label} className="nc-group">
                  <div className="nc-group-label">{label}</div>
                  {g.map(n => <button key={n.id} className={`nc-item p-${PRIORITY_TONE[n.priority]} ${n.read ? "read" : "unread"}`} onClick={() => go(n)}>
                    <span className="nc-ic">{CAT_ICON[n.category] ?? <Info size={16} />}</span>
                    <span className="nc-body">
                      <span className="nc-meta"><span className="nc-prio">{n.priority}</span><span>{n.category}</span><span>{ago(n.at)}</span></span>
                      <span className="nc-title">{n.title}</span>
                      <span className="nc-text">{n.body}</span>
                    </span>
                    {!n.read ? <span className="nc-dot" aria-label="Unread" /> : <ChevronRight size={15} className="nc-go" />}
                  </button>)}
                </section>);
              })()}
          </div>
          <div className="nc-foot">
            <button className="nc-link" onClick={() => { setOpen(false); router.push("/settings?tab=notifications"); }}><Settings size={14} />Alert settings</button>
            <span className="nc-sound">{prefs.sound ? `Sound on · ${prefs.soundMin} and above` : "Sound muted"}</span>
          </div>
        </div>}
      </div>

      <div className="alert-pops" aria-live="assertive">
        {pops.map(n => <div key={n.id} className={`alert-pop p-${PRIORITY_TONE[n.priority]}`} role={RANK[n.priority] >= 3 ? "alert" : "status"}>
          <div className="ap-top">
            <span className="ap-ic">{n.priority === "Critical" ? <BellRing size={15} /> : CAT_ICON[n.category]}</span>
            <span className="nc-meta"><span className="nc-prio">{n.priority}</span><span>{n.category}</span><span>{ago(n.at)}</span></span>
            <button className="ap-x" onClick={() => dismissPop(n.id)} aria-label="Close"><X size={14} /></button>
          </div>
          <div className="ap-body">
            <b className="ap-title">{n.title}</b>
            <div className="ap-text">{n.body}</div>
          </div>
          <div className="ap-actions">
            <button className="ap-btn" onClick={() => { stopSpeaking(); void markRead([n.id]); dismissPop(n.id); }}>{n.priority === "Critical" ? "Acknowledge" : "Dismiss"}</button>
            <button className="ap-btn primary" onClick={() => go(n)}>View details<ChevronRight size={14} /></button>
          </div>
          {POP_MS[n.priority] && <span className="ap-timer" style={{ animationDuration: `${POP_MS[n.priority]}ms` }} />}
        </div>)}
      </div>
    </>
  );
}
