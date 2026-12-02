"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Bell, Boxes, Building2, CalendarRange, ChevronDown, ChevronRight, FileBarChart, GitCompareArrows, LayoutDashboard, LogOut, Menu,
  Network, ScrollText, PanelLeftClose, PanelLeftOpen, PieChart, Receipt, Search, Settings, ShieldAlert, Truck, Undo2, Users, Wallet, CheckCircle2, AlertCircle, Info, X, MoreHorizontal,
  QrCode, ScanLine, Layers, Package, Activity, Images, Gavel, History, BarChart3, SlidersHorizontal, ShieldCheck, Compass, Sparkles, ArrowUpRight,
  Plug, PlugZap, Globe, KeyRound, Webhook, RefreshCcw, Cog,
  Crown, ClipboardCheck,
} from "lucide-react";
import { APP_VERSION } from "@/lib/release";
import { useAuth } from "@/lib/auth";
import { RANGE_LABEL, useApi, useApp, type RangeKey } from "@/lib/app-state";
import { api, API_MODE } from "@/lib/api/client";
import { canAccessRoute, ROLE_LABEL } from "@/lib/rbac";
import type { Notification } from "@/lib/types";
import { Badge } from "./ui";
import { LogoMark, LogoWordmark } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { NotificationCenter } from "./NotificationCenter";
import { PortalChatbot } from "./chatbot/PortalChatbot";
import "@/app/sidebar.css";
import { ProductTour } from "./ProductTour";

type NavItem = { href: string; label: string; icon: typeof Boxes; countKey?: boolean; external?: boolean };
const NAV: { group: string; items: NavItem[] }[] = [
  { group: "Platform", items: [
    { href: "/platform", label: "Business Approvals", icon: ClipboardCheck },
    { href: "/platform/audit", label: "Platform Audit", icon: Crown },
  ] },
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
  { group: "ScanProof", items: [
    { href: "/scanproof", label: "ScanProof Overview", icon: ShieldCheck },
    { href: "/scanproof/scan", label: "Live Scanner", icon: ScanLine },
    { href: "/scanproof/parcels", label: "Parcels", icon: Package },
    { href: "/scanproof/qr", label: "QR Generator", icon: QrCode },
    { href: "/scanproof/qr/bulk", label: "Bulk QR & Labels", icon: Layers },
    { href: "/scanproof/gallery", label: "Proof Gallery", icon: Images },
    { href: "/scanproof/timeline", label: "Activity Timeline", icon: Activity },
    { href: "/scanproof/disputes", label: "Evidence Center", icon: Gavel },
    { href: "/scanproof/history", label: "Scan History", icon: History },
    { href: "/scanproof/analytics", label: "Scan Analytics", icon: BarChart3 },
    { href: "/scanproof/settings", label: "ScanProof Settings", icon: SlidersHorizontal },
  ] },
  { group: "Integrations", items: [
    { href: "/integrations", label: "Integration Dashboard", icon: Plug },
    { href: "/integrations/connect", label: "Connect Website", icon: PlugZap },
    { href: "/integrations/websites", label: "Connected Websites", icon: Globe },
    { href: "/integrations/credentials", label: "API Credentials", icon: KeyRound },
    { href: "/integrations/webhooks", label: "Webhook Management", icon: Webhook },
    { href: "/integrations/history", label: "Sync History", icon: RefreshCcw },
    { href: "/integrations/settings", label: "Integration Settings", icon: Cog },
  ] },
  { group: "Workspace", items: [
    { href: "/team", label: "Team & Roles", icon: Users },
    { href: "/audit", label: "Audit Log", icon: ScrollText },
    { href: "/architecture", label: "Architecture", icon: Network, external: true },
    { href: "/settings", label: "Settings", icon: Settings },
  ] },
];
const ALL = NAV.flatMap(g => g.items);
/** Longest nav href that prefixes the path (so /scanproof/qr/bulk doesn't also light up /scanproof). */
const activeHref = (pathname: string) => ALL.filter(i => !i.external && (pathname === i.href || pathname.startsWith(i.href + "/"))).sort((a, b) => b.href.length - a.href.length)[0]?.href;
const STAFF_ONLY = (r?: string) => r === "warehouse" || r === "courier";
const GROUP_KEY = "mx_nav_groups";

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
  // The product tour opens/closes the mobile drawer so it can spotlight nav items.
  useEffect(() => {
    const o = () => setDrawer(true), c = () => setDrawer(false);
    window.addEventListener("mx:drawer-open", o); window.addEventListener("mx:drawer-close", c);
    return () => { window.removeEventListener("mx:drawer-open", o); window.removeEventListener("mx:drawer-close", c); };
  }, []);
  // Group open/closed state persists; the group of the current page is always open.
  const [closedGroups, setClosedGroups] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);
  const [tourAll, setTourAll] = useState(false);
  useEffect(() => { try { setClosedGroups(JSON.parse(localStorage.getItem(GROUP_KEY) ?? "[]")); } catch { /* ignore */ } }, []);
  const toggleGroup = (g: string) => setClosedGroups(c => { const n = c.includes(g) ? c.filter(x => x !== g) : [...c, g]; try { localStorage.setItem(GROUP_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  useEffect(() => {
    // The product tour needs every item visible; "/" focuses the nav filter.
    const t = () => { setTourAll(true); setTimeout(() => setTourAll(false), 120_000); };
    const k = (e: KeyboardEvent) => { const el = e.target as HTMLElement; if (e.key === "/" && !/input|textarea|select/i.test(el.tagName) && !el.isContentEditable) { e.preventDefault(); if (collapsed) setCollapsed(false); filterRef.current?.focus(); } };
    window.addEventListener("mx:tour", t); window.addEventListener("keydown", k);
    return () => { window.removeEventListener("mx:tour", t); window.removeEventListener("keydown", k); };
  }, [collapsed]);
  const initials = (session?.user.name ?? "").split(" ").map(x => x[0]).join("").slice(0, 2);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => { const f = () => setScrolled(window.scrollY > 4); f(); window.addEventListener("scroll", f, { passive: true }); return () => window.removeEventListener("scroll", f); }, []);
  const toggleCollapsed = () => setCollapsed(c => { try { localStorage.setItem("mlg_collapsed", c ? "0" : "1"); } catch { /* ignore */ } return !c; });

  const disc = useApi<{ status: string }[]>(canAccessRoute(role, "/discrepancies") ? "/discrepancies" : null);
  const openCount = disc.data?.filter(d => d.status === "Open").length ?? 0;
  const here = activeHref(pathname);
  const current = ALL.find(i => i.href === here);
  const group = NAV.find(g => g.items.some(i => i === current))?.group;

  return (
    <div className={`shell ${collapsed ? "collapsed" : ""} ${drawer ? "drawer-open" : ""}`}>
      <aside className="sidebar sb" aria-label="Main navigation">
        <div className="brand">
          <span className="brand-icon"><LogoMark size={26} /></span>
          <span className="brand-text"><LogoWordmark height={26} /><small>COD reconciliation</small></span>
          <button className="btn ghost sm icon mobile-only" style={{ marginLeft: "auto" }} onClick={() => setDrawer(false)} aria-label="Close menu"><X size={18} /></button>
        </div>

        <div className="sb-top">
          {canAccessRoute(role, "/scanproof/scan") && <Link href="/scanproof/scan" className={`sb-cta ${here === "/scanproof/scan" ? "on" : ""}`} data-label="Scan parcel" aria-label="Scan parcel">
            <ScanLine size={17} /><span className="sb-txt">Scan parcel</span></Link>}
          <label className="sb-filter">
            <Search size={15} aria-hidden="true" />
            <input ref={filterRef} value={filter} onChange={e => setFilter(e.target.value)} placeholder="Jump to…" aria-label="Filter menu"
              onKeyDown={e => {
                if (e.key === "Escape") { setFilter(""); (e.target as HTMLInputElement).blur(); }
                if (e.key === "Enter") { const first = ALL.find(i => !i.external && canAccessRoute(role, i.href) && i.label.toLowerCase().includes(filter.trim().toLowerCase())); if (first && filter.trim()) { router.push(first.href); setFilter(""); (e.target as HTMLInputElement).blur(); } }
              }} />
            {filter ? <button type="button" className="sb-clear" onClick={() => setFilter("")} aria-label="Clear filter"><X size={13} /></button> : <kbd className="desktop-only">/</kbd>}
          </label>
        </div>

        <nav className="nav">
          {NAV.map(g => {
            const q = filter.trim().toLowerCase();
            const items = g.items.filter(i => (i.external || canAccessRoute(role, i.href)) && (!q || i.label.toLowerCase().includes(q) || g.group.toLowerCase().includes(q)));
            if (!items.length) return null;
            const hasActive = items.some(i => i.href === here);
            const open = !!q || tourAll || hasActive || !closedGroups.includes(g.group);
            const gid = `nav-g-${g.group.toLowerCase()}`;
            return <div key={g.group} className={`sb-group ${open ? "open" : ""}`}>
              <button type="button" className="nav-label sb-ghead" onClick={() => toggleGroup(g.group)} aria-expanded={open} aria-controls={gid} disabled={hasActive && !q}
                title={hasActive ? "Contains the current page" : open ? "Collapse section" : "Expand section"}>
                <span>{g.group}</span>
                {!open && <span className="sb-gcount">{items.length}</span>}
                <ChevronDown size={14} className="sb-chev" aria-hidden="true" />
              </button>
              <div className="sb-items" id={gid} hidden={!open}>
                {items.map(i => {
                  const active = i.href === here; const Icon = i.icon;
                  const inner = <><span className="sb-ic"><Icon size={18} /></span><span className="sb-txt">{i.label}</span>{i.countKey && openCount > 0 && <span className="count" aria-label={`${openCount} open`}>{openCount}</span>}</>;
                  return i.external
                    ? <a key={i.href} href={i.href} className="nav-item" title={i.label} data-label={i.label} data-tour={i.href}>{inner}<ArrowUpRight size={13} className="sb-ext" aria-hidden="true" /></a>
                    : <Link key={i.href} href={i.href} className={`nav-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} title={i.label} data-label={i.label} data-tour={i.href}>{inner}</Link>;
                })}
              </div>
            </div>;
          })}
          {filter.trim() && !NAV.some(g => g.items.some(i => (i.external || canAccessRoute(role, i.href)) && (i.label.toLowerCase().includes(filter.trim().toLowerCase()) || g.group.toLowerCase().includes(filter.trim().toLowerCase())))) &&
            <p className="sb-empty">Nothing matches “{filter}”.</p>}
        </nav>

        <div className="sidebar-foot sb-foot">
          {API_MODE === "mock" && <div className="demo-pill" data-label="Demo mode: sample data" title="Data comes from the in-browser mock API"><Info size={14} style={{ flex: "none", marginTop: 1 }} /><span className="sf-text">Demo mode · sample data</span></div>}
          <div className="sb-user">
            <span className="sb-avatar" aria-hidden="true">{initials}</span>
            <span className="sb-who sf-text"><b>{session?.user.name}</b><small>{role ? ROLE_LABEL[role] : ""}</small></span>
            <span className="mobile-only" style={{ marginLeft: "auto" }}><ThemeToggle /></span>
            <button className="sb-icon-btn collapse-btn desktop-only" onClick={toggleCollapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
              {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </div>
        </div>
      </aside>
      {drawer && <div className="scrim mobile-only" onClick={() => setDrawer(false)} />}

      <div className="main">
        <header className={`topbar ${scrolled ? "is-scrolled" : ""}`}>
          <button className="btn ghost icon mobile-only" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu size={20} /></button>
          <nav className="crumbs" aria-label="Breadcrumb">
            {current && <span className="crumb-icon desktop-only" aria-hidden="true"><current.icon size={18} /></span>}
            <span className="crumb-text">
              <span className="crumb-group desktop-only">{group ?? "Workspace"}<ChevronRight size={11} aria-hidden="true" /></span>
              <b aria-current="page">{current?.label ?? (pathname === "/unauthorized" ? "Access denied" : "")}</b>
            </span>
          </nav>
          {!STAFF_ONLY(role) && <div className="tb-center"><GlobalSearch /></div>}
          <div className="top-actions">
            <div className="tb-cluster">
              {!STAFF_ONLY(role) && !pathname.startsWith("/scanproof") && <><RangePicker range={range} setRange={setRange} /><span className="tb-sep desktop-only" aria-hidden /></>}
              <ThemeToggle compact />
              <NotificationCenter />
            </div>
            <Profile name={session?.user.name ?? ""} email={session?.user.email ?? ""} role={role ? ROLE_LABEL[role] : ""} business={session?.business.name ?? ""} onLogout={() => logout("manual")} />
          </div>
        </header>
        <main className="content" id="main">{children}</main>
      </div>
      <ProductTour userId={session?.user.id} />

      <nav className="bottom-nav" aria-label="Quick navigation">
        {(STAFF_ONLY(role) ? ["/scanproof/scan", "/scanproof/parcels", "/scanproof/history", "/scanproof/gallery"] : ["/dashboard", "/orders", "/scanproof/scan", "/discrepancies"]).filter(h => canAccessRoute(role, h)).map(h => {
          const i = ALL.find(x => x.href === h)!; const Icon = i.icon;
          return <Link key={h} href={h} className={here === h ? "active" : ""}><Icon size={20} />{h === "/scanproof/scan" ? "Scan" : i.label.split(" ")[0]}</Link>;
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

      <PortalChatbot />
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
      <button className="btn range-btn" onClick={() => setOpen(o => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Date range: ${RANGE_LABEL[range]}`}>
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

function Profile({ name, email, role, business, onLogout }: { name: string; email: string; role: string; business: string; onLogout: () => void }) {
  const { open, setOpen, ref } = usePopover(); const router = useRouter();
  const initials = name.split(" ").map(s => s[0]).join("").slice(0, 2);
  return (
    <div className="pop-wrap" ref={ref}>
      <button className="profile-btn" onClick={() => setOpen(o => !o)} aria-label="Account menu" aria-expanded={open}>
        <span className="avatar">{initials}</span>
        <span className="profile-meta desktop-only hide-sm"><b>{name}</b><span className="role-chip">{role}</span></span>
        <ChevronDown size={14} className="profile-caret desktop-only hide-sm" />
      </button>
      {open && <div className="popover" style={{ width: 260 }}>
        <div className="menu-head"><b>{name}</b><div className="muted" style={{ fontSize: 12.5 }}>{email}</div></div>
        <div className="menu-head" style={{ display: "flex", gap: 8, alignItems: "center", paddingTop: 0 }}><Building2 size={14} className="muted" /><span style={{ fontSize: 13 }}>{business}</span></div>
        <div className="menu-head" style={{ paddingTop: 0 }}><Badge tone="accent">{role}</Badge></div>
        <div className="menu-sep" />
        <button className="menu-item" onClick={() => { setOpen(false); router.push("/settings"); }}><Settings size={15} />Account settings</button>
        <button className="menu-item" onClick={() => { setOpen(false); window.dispatchEvent(new Event("mx:tour")); }}><Compass size={15} />Take the product tour</button>
        <button className="menu-item" onClick={() => { setOpen(false); window.dispatchEvent(new Event("mx:whats-new")); }}><Sparkles size={15} />What’s new <span className="faint" style={{ marginLeft: "auto", fontSize: 11.5 }}>v{APP_VERSION}</span></button>
        <button className="menu-item" onClick={onLogout}><LogOut size={15} />Sign out</button>
      </div>}
    </div>
  );
}
