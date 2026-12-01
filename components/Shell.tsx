"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Bell, Boxes, Building2, CalendarRange, ChevronDown, ChevronRight, FileBarChart, GitCompareArrows, LayoutDashboard, LogOut, Menu,
  Network, PanelLeftClose, PanelLeftOpen, PieChart, Receipt, Search, Settings, ShieldAlert, Truck, Undo2, Users, Wallet, CheckCircle2, AlertCircle, Info, X, MoreHorizontal,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { RANGE_LABEL, useApi, useApp, type RangeKey } from "@/lib/app-state";
import { api, API_MODE } from "@/lib/api/client";
import { canAccessRoute, ROLE_LABEL } from "@/lib/rbac";
import type { Notification } from "@/lib/types";
import { Badge } from "./ui";

type NavItem = { href: string; label: string; icon: typeof Boxes; countKey?: boolean; external?: boolean };
const NAV: { group: string; items: NavItem[] }[] = [
  { group: "Operations", items: [
    { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
    { href: "/orders", label: "Orders", icon: Boxes },
    { href: "/couriers", label: "Couriers", icon: Truck },
    { href: "/settlements", label: "Settlements", icon: Wallet },
    { href: "/reconciliation", label: "Reconciliation", icon: GitCompareArrows },
    { href: "/returns", label: "Returns & RTO", icon: Undo2 },
  ] },
  { group: "Finance", items: [
    { href: "/expenses", label: "Expenses", icon: Receipt },
    { href: "/profit", label: "Profit & Margins", icon: PieChart },
    { href: "/discrepancies", label: "Discrepancies", icon: ShieldAlert, countKey: true },
    { href: "/reports", label: "Reports", icon: FileBarChart },
  ] },
  { group: "Workspace", items: [
    { href: "/team", label: "Team & Roles", icon: Users },
    { href: "/architecture", label: "Architecture", icon: Network, external: true },
    { href: "/settings", label: "Settings", icon: Settings },
  ] },
];
const ALL = NAV.flatMap(g => g.items);

function usePopover() {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
  }, [open]);
  return { open, setOpen, ref };
}

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname(); const router = useRouter();
  const { session, logout } = useAuth(); const { range, setRange, toasts, dismiss } = useApp();
  const role = session?.user.role;
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => { try { setCollapsed(localStorage.getItem("mlg_collapsed") === "1"); } catch { /* ignore */ } }, []);
  useEffect(() => setDrawer(false), [pathname]);
  const toggleCollapsed = () => setCollapsed(c => { try { localStorage.setItem("mlg_collapsed", c ? "0" : "1"); } catch { /* ignore */ } return !c; });

  const disc = useApi<{ status: string }[]>("/discrepancies");
  const openCount = disc.data?.filter(d => d.status === "Open").length ?? 0;
  const current = ALL.find(i => pathname.startsWith(i.href));
  const group = NAV.find(g => g.items.some(i => i === current))?.group;

  return (
    <div className={`shell ${collapsed ? "collapsed" : ""} ${drawer ? "drawer-open" : ""}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <span className="brand-mark"><ShieldAlert size={17} /></span>
          <span className="brand-text">Margin Leak Guard<small>COD reconciliation</small></span>
          <button className="btn ghost sm icon mobile-only" style={{ marginLeft: "auto" }} onClick={() => setDrawer(false)} aria-label="Close menu"><X size={18} /></button>
        </div>
        <nav className="nav">
          {NAV.map(g => {
            const items = g.items.filter(i => i.external || canAccessRoute(role, i.href));
            if (!items.length) return null;
            return <div key={g.group}>
              <div className="nav-label">{g.group}</div>
              {items.map(i => {
                const active = pathname.startsWith(i.href); const Icon = i.icon;
                const inner = <><Icon size={18} /><span>{i.label}</span>{i.countKey && openCount > 0 && <span className="count">{openCount}</span>}</>;
                return i.external
                  ? <a key={i.href} href={i.href} className="nav-item" title={i.label}>{inner}</a>
                  : <Link key={i.href} href={i.href} className={`nav-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} title={i.label}>{inner}</Link>;
              })}
            </div>;
          })}
        </nav>
        <div className="sidebar-foot">
          {API_MODE === "mock" && <div className="demo-pill" title="Data comes from the in-browser mock API"><Info size={14} style={{ flex: "none", marginTop: 1 }} /><span className="sf-text">Demo mode: sample data, mock API</span></div>}
          <button className="btn ghost sm collapse-btn desktop-only" style={{ width: "100%", marginTop: 8 }} onClick={toggleCollapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <PanelLeftOpen size={16} /> : <><PanelLeftClose size={16} /><span className="sf-text">Collapse</span></>}
          </button>
        </div>
      </aside>
      {drawer && <div className="scrim mobile-only" onClick={() => setDrawer(false)} />}

      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon mobile-only" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu size={20} /></button>
          <div className="crumbs">
            <span className="desktop-only">{group ?? "Workspace"}</span><ChevronRight size={14} className="desktop-only" />
            <b>{current?.label ?? (pathname === "/unauthorized" ? "Access denied" : "")}</b>
          </div>
          <div className="top-actions">
            <GlobalSearch />
            <RangePicker range={range} setRange={setRange} />
            <Notifications onGo={href => router.push(href)} />
            <Profile name={session?.user.name ?? ""} email={session?.user.email ?? ""} role={role ? ROLE_LABEL[role] : ""} business={session?.business.name ?? ""} onLogout={() => logout("manual")} />
          </div>
        </header>
        <main className="content" id="main">{children}</main>
      </div>

      <nav className="bottom-nav" aria-label="Quick navigation">
        {["/dashboard", "/orders", "/reconciliation", "/discrepancies"].filter(h => canAccessRoute(role, h)).map(h => {
          const i = ALL.find(x => x.href === h)!; const Icon = i.icon;
          return <Link key={h} href={h} className={pathname.startsWith(h) ? "active" : ""}><Icon size={20} />{i.label.split(" ")[0]}</Link>;
        })}
        <button onClick={() => setDrawer(true)}><MoreHorizontal size={20} />More</button>
      </nav>

      <div className="toasts" aria-live="polite">
        {toasts.map(t => <div key={t.id} className={`toast ${t.kind}`} role={t.kind === "error" ? "alert" : "status"}>
          <span className="t-ic">{t.kind === "success" ? <CheckCircle2 size={18} /> : t.kind === "error" ? <AlertCircle size={18} /> : <Info size={18} />}</span>
          <div style={{ flex: 1 }}><b>{t.title}</b>{t.body && <div className="muted">{t.body}</div>}</div>
          <button className="btn ghost sm icon" onClick={() => dismiss(t.id)} aria-label="Dismiss"><X size={14} /></button>
        </div>)}
      </div>
    </div>
  );
}

function GlobalSearch() {
  const router = useRouter(); const { open, setOpen, ref } = usePopover();
  const [q, setQ] = useState(""); const [res, setRes] = useState<{ id: string; orderNo: string; customer: string; tracking: string; status: string }[]>([]);
  const [mobile, setMobile] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); inputRef.current?.focus(); } };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setRes([]); return; }
    const t = setTimeout(() => api.get<any[]>("/orders", { silent: true }).then(all => {
      const s = q.toLowerCase();
      setRes(all.filter(o => o.orderNo.toLowerCase().includes(s) || o.tracking.toLowerCase().includes(s) || o.customer.toLowerCase().includes(s)).slice(0, 6)); setOpen(true);
    }).catch(() => setRes([])), 200);
    return () => clearTimeout(t);
  }, [q, setOpen]);
  const go = (href: string) => { setOpen(false); setQ(""); setMobile(false); router.push(href); };
  return (
    <div className="pop-wrap" ref={ref}>
      <button className="btn ghost icon mobile-only" aria-label="Search" onClick={() => { setMobile(m => !m); setTimeout(() => inputRef.current?.focus(), 0); }}><Search size={19} /></button>
      <div className={`search global ${mobile ? "" : "desktop-only"}`} style={mobile ? { position: "fixed", left: 12, right: 12, top: 72, width: "auto", zIndex: 60 } : undefined}>
        <Search size={16} />
        <input ref={inputRef} value={q} onChange={e => setQ(e.target.value)} onFocus={() => res.length && setOpen(true)} placeholder="Search orders, tracking, customers" aria-label="Global search"
          onKeyDown={e => { if (e.key === "Enter" && q.trim()) go(`/orders?q=${encodeURIComponent(q.trim())}`); }} style={mobile ? { background: "var(--surface)", boxShadow: "var(--shadow-lg)" } : undefined} />
        <kbd className="desktop-only">Ctrl K</kbd>
        {open && q.trim().length >= 2 && <div className="popover" style={{ left: 0, right: 0 }} role="listbox">
          {res.length ? res.map(o => <button key={o.id} className="menu-item" onClick={() => go(`/orders?id=${o.id}`)}>
            <Boxes size={15} /><span style={{ flex: 1 }}><b>{o.orderNo}</b> <span className="muted">· {o.customer}</span><br /><span className="mono faint">{o.tracking}</span></span><span className="faint" style={{ fontSize: 12 }}>{o.status}</span></button>)
            : <div className="menu-head muted">No orders match “{q}”.</div>}
          {res.length > 0 && <><div className="menu-sep" /><button className="menu-item" onClick={() => go(`/orders?q=${encodeURIComponent(q)}`)}>See all results in Orders →</button></>}
        </div>}
      </div>
    </div>
  );
}

function RangePicker({ range, setRange }: { range: RangeKey; setRange: (r: RangeKey) => void }) {
  const { open, setOpen, ref } = usePopover();
  return (
    <div className="pop-wrap" ref={ref}>
      <button className="btn" onClick={() => setOpen(o => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Date range: ${RANGE_LABEL[range]}`}>
        <CalendarRange size={16} /><span className="hide-sm">{RANGE_LABEL[range]}</span><ChevronDown size={14} className="hide-sm" />
      </button>
      {open && <div className="popover" role="listbox">
        <div className="menu-head faint" style={{ fontSize: 12 }}>Order date · as of 30 Nov 2026</div>
        {(Object.keys(RANGE_LABEL) as RangeKey[]).map(k => <button key={k} className="menu-item" role="option" aria-selected={k === range} onClick={() => { setRange(k); setOpen(false); }}>
          {RANGE_LABEL[k]}{k === range && <CheckCircle2 size={15} style={{ marginLeft: "auto", color: "var(--accent)" }} />}</button>)}
      </div>}
    </div>
  );
}

function Notifications({ onGo }: { onGo: (href: string) => void }) {
  const { open, setOpen, ref } = usePopover();
  const { data, retry, error } = useApi<Notification[]>("/notifications");
  const unread = data?.filter(n => !n.read).length ?? 0;
  const markAll = async () => { try { await api.post("/notifications/read"); } finally { retry(); } };
  return (
    <div className="pop-wrap" ref={ref}>
      <button className="btn ghost icon" style={{ position: "relative" }} onClick={() => setOpen(o => !o)} aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} aria-expanded={open}>
        <Bell size={19} />{unread > 0 && <span className="dot-badge" />}
      </button>
      {open && <div className="popover" style={{ width: "min(380px, calc(100vw - 24px))", right: -40 }}>
        <div className="menu-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><b>Alerts</b>
          {unread > 0 && <button className="btn ghost sm" onClick={markAll}>Mark all read</button>}</div>
        <div className="menu-sep" />
        {error ? <div className="menu-head muted">Couldn’t load alerts. {error.message}</div>
          : !data?.length ? <div className="menu-head muted">You’re all caught up.</div>
          : data.map(n => <button key={n.id} className="menu-item" style={{ alignItems: "flex-start" }} onClick={() => { setOpen(false); onGo(n.href); }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, flex: "none", background: n.read ? "transparent" : "var(--accent)" }} />
            <span style={{ flex: 1 }}><b style={{ fontSize: 13 }}>{n.title}</b> <Badge tone={n.severity === "High" ? "neg" : "warn"}>{n.severity}</Badge><br /><span className="muted" style={{ fontSize: 12.5 }}>{n.body}</span></span>
          </button>)}
      </div>}
    </div>
  );
}

function Profile({ name, email, role, business, onLogout }: { name: string; email: string; role: string; business: string; onLogout: () => void }) {
  const { open, setOpen, ref } = usePopover(); const router = useRouter();
  const initials = name.split(" ").map(s => s[0]).join("").slice(0, 2);
  return (
    <div className="pop-wrap" ref={ref}>
      <button className="btn ghost" style={{ padding: "0 6px", gap: 10 }} onClick={() => setOpen(o => !o)} aria-label="Account menu" aria-expanded={open}>
        <span style={{ width: 32, height: 32, borderRadius: "50%", background: "var(--accent-soft)", color: "var(--accent)", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12.5 }}>{initials}</span>
        <span className="desktop-only hide-sm" style={{ textAlign: "left", lineHeight: 1.2 }}><b style={{ fontSize: 13 }}>{name}</b><br /><span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>{role}</span></span>
      </button>
      {open && <div className="popover" style={{ width: 260 }}>
        <div className="menu-head"><b>{name}</b><div className="muted" style={{ fontSize: 12.5 }}>{email}</div></div>
        <div className="menu-head" style={{ display: "flex", gap: 8, alignItems: "center", paddingTop: 0 }}><Building2 size={14} className="muted" /><span style={{ fontSize: 13 }}>{business}</span></div>
        <div className="menu-head" style={{ paddingTop: 0 }}><Badge tone="accent">{role}</Badge></div>
        <div className="menu-sep" />
        <button className="menu-item" onClick={() => { setOpen(false); router.push("/settings"); }}><Settings size={15} />Account settings</button>
        <button className="menu-item" onClick={onLogout}><LogOut size={15} />Sign out</button>
      </div>}
    </div>
  );
}
