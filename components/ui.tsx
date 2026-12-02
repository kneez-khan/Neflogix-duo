"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Inbox, Lock, RefreshCw, Search, WifiOff, X } from "lucide-react";
import type { ApiError } from "@/lib/api/client";

// ---------------- Button ----------------
export function Button({ variant = "", size = "", loading, icon, children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "" | "primary" | "danger" | "ghost"; size?: "" | "sm"; loading?: boolean; icon?: React.ReactNode }) {
  return (
    <button {...p} className={`btn ${variant} ${size} ${!children ? "icon" : ""} ${p.className ?? ""}`} disabled={p.disabled || loading} aria-busy={loading || undefined}>
      {loading ? <span className="spinner" aria-hidden /> : icon}{children}
    </button>
  );
}

// ---------------- Badge ----------------
export function Badge({ tone = "", dot, children }: { tone?: string; dot?: boolean; children: React.ReactNode }) {
  return <span className={`badge ${tone ? "b-" + tone : ""}`}>{dot && <i />}{children}</span>;
}
export const STATUS_TONE: Record<string, string> = {
  Delivered: "pos", "In Transit": "info", Pending: "", Returned: "warn", Cancelled: "",
  Reconciled: "pos", "Partially matched": "warn", "Under review": "info",
  Open: "neg", Disputed: "violet", Accepted: "", Recovered: "pos", "Written off": "",
  Active: "pos", Invited: "info", Deactivated: "",
  High: "neg", Medium: "warn", Low: "",
  MATCHED: "pos", PENDING: "", MISSING_SETTLEMENT: "neg", SHORT_REMITTANCE: "neg", EXCESS_REMITTANCE: "info",
  OVERCHARGED_FEE: "warn", WEIGHT_DISPUTE: "warn", UNEXPLAINED_DEDUCTION: "warn", DUPLICATE_SETTLEMENT: "neg", STATUS_MISMATCH: "violet", UNKNOWN_SHIPMENT: "violet",
};
export const StatusBadge = ({ s, label }: { s: string; label?: string }) => <Badge tone={STATUS_TONE[s] ?? ""} dot>{label ?? s}</Badge>;

// ---------------- Card ----------------
export function Card({ title, sub, actions, children, pad = true, className = "" }: { title?: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; pad?: boolean; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && <div className="card-h"><div>{title && <h3>{title}</h3>}{sub && <p>{sub}</p>}</div>{actions}</div>}
      {pad ? <div className="card-b">{children}</div> : children}
    </section>
  );
}

export function Kpi({ label, value, sub, icon, tone, hl }: { label: string; value: React.ReactNode; sub?: React.ReactNode; icon?: React.ReactNode; tone?: "pos" | "neg"; hl?: boolean }) {
  return (
    <div className={`card kpi ${hl ? "hl" : ""}`}>
      <div className="kpi-label"><span>{label}</span>{icon && <span className="kpi-ic" aria-hidden="true">{icon}</span>}</div>
      <div className={`kpi-value ${tone ?? ""}`} title={typeof value === "string" ? value : undefined}>{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

// ---------------- Form fields ----------------
export function Field({ label, error, hint, children, className = "", htmlFor }: { label: string; error?: string; hint?: string; children: React.ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={`field ${className}`}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {error ? <div className="error" id={htmlFor ? `${htmlFor}-err` : undefined} role="alert"><AlertCircle size={14} style={{ flex: "none", marginTop: 2 }} />{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function useForm<T extends Record<string, string>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const bind = (k: keyof T & string) => ({
    id: k, name: k, value: values[k],
    "aria-invalid": errors[k] ? true : undefined, "aria-describedby": errors[k] ? `${k}-err` : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      setValues(v => ({ ...v, [k]: e.target.value }));
      if (errors[k]) setErrors(({ [k]: _, ...rest }) => rest);
    },
  });
  return { values, setValues, errors, setErrors, bind, reset: () => { setValues(initial); setErrors({}); } };
}

// ---------------- Modal & Drawer ----------------
function useEscape(onClose: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h); const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", h); document.body.style.overflow = prev; };
  }, [onClose]);
}
export function Modal({ title, sub, onClose, children, footer, size = "" }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; size?: "" | "lg" }) {
  useEscape(onClose);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("input,select,textarea,button:not(.modal-x)")?.focus(); }, []);
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-h">
          <div className="modal-title-wrap"><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
          <div className="modal-x-wrap">
            <kbd className="modal-esc" aria-hidden="true">ESC</kbd>
            <Button variant="ghost" size="sm" className="modal-x" onClick={onClose} aria-label="Close" icon={<X size={17} />} />
          </div>
        </div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>
  );
}
export function Drawer({ title, sub, onClose, children, footer }: { title: string; sub?: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEscape(onClose);
  return (
    <div className="overlay drawer-overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-h">
          <div className="modal-title-wrap"><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
          <div className="modal-x-wrap">
            <kbd className="modal-esc" aria-hidden="true">ESC</kbd>
            <Button variant="ghost" size="sm" className="modal-x" onClick={onClose} aria-label="Close" icon={<X size={17} />} />
          </div>
        </div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f" style={{ borderRadius: 0 }}>{footer}</div>}
      </aside>
    </div>
  );
}

// ---------------- Tabs / Segmented ----------------
export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode }[] }) {
  return <div className="seg" role="tablist">{options.map(o => <button key={o.value} role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>;
}
export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number }[] }) {
  return <div className="tabs" role="tablist">{options.map(o => <button key={o.value} role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}>{o.label}{o.count !== undefined && <Badge>{o.count}</Badge>}</button>)}</div>;
}
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />;
}

// ---------------- States ----------------
export function Skeleton({ h = 14, w = "100%", style }: { h?: number; w?: number | string; style?: React.CSSProperties }) {
  return <div className="skel" style={{ height: h, width: w, ...style }} aria-hidden />;
}
export function KpiSkeletons({ n = 5 }: { n?: number }) {
  return <>{Array.from({ length: n }, (_, i) => <div key={i} className="card kpi" aria-busy><Skeleton w={90} h={12} /><Skeleton w={140} h={24} style={{ marginTop: 10 }} /><Skeleton w={100} h={10} style={{ marginTop: 8 }} /></div>)}</>;
}
export function TableSkeleton({ rows = 8, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div style={{ padding: "6px 16px 14px" }} aria-busy aria-label="Loading">
      {Array.from({ length: rows }, (_, r) => <div key={r} style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 16, padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
        {Array.from({ length: cols }, (_, c) => <Skeleton key={c} h={12} w={`${55 + ((r * 7 + c * 13) % 40)}%`} />)}</div>)}
    </div>
  );
}
export function EmptyState({ icon, title, body, action }: { icon?: React.ReactNode; title: string; body: string; action?: React.ReactNode }) {
  return <div className="state"><div className="ic">{icon ?? <Inbox size={22} />}</div><h3>{title}</h3><p>{body}</p>{action && <div style={{ marginTop: 6 }}>{action}</div>}</div>;
}
export function ErrorState({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  const forbidden = error.kind === "forbidden";
  const net = error.kind === "network" || error.kind === "timeout";
  return (
    <div className="state err" role="alert">
      <div className="ic">{forbidden ? <Lock size={22} /> : net ? <WifiOff size={22} /> : <AlertCircle size={22} />}</div>
      <h3>{forbidden ? "You don't have access to this data" : net ? "Connection problem" : error.kind === "rate_limited" ? "Slow down a little" : "We couldn't load this"}</h3>
      <p>{error.message}</p>
      {onRetry && !forbidden && <Button size="sm" onClick={onRetry} icon={<RefreshCw size={14} />} style={{ marginTop: 6 }}>Try again</Button>}
    </div>
  );
}

// ---------------- Data table ----------------
export interface Column<T> { key: string; header: string; render: (r: T) => React.ReactNode; sort?: (r: T) => string | number; align?: "right"; className?: string; hideSm?: boolean }

export function DataTable<T>({ rows, columns, onRowClick, pageSize = 12, initialSort, empty, rowKey }: {
  rows: T[]; columns: Column<T>[]; onRowClick?: (r: T) => void; pageSize?: number; initialSort?: { key: string; dir: "asc" | "desc" };
  empty?: React.ReactNode; rowKey: (r: T) => string;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find(c => c.key === sort.key); if (!col?.sort) return rows;
    const f = col.sort; const m = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * m; });
  }, [rows, sort, columns]);
  useEffect(() => setPage(0), [rows.length, sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const view = sorted.slice(page * pageSize, page * pageSize + pageSize);
  if (!rows.length) return <>{empty}</>;
  return (
    <>
      <div className="table-scroll">
        <table className="dt">
          <thead><tr>{columns.map(c => {
            const active = sort?.key === c.key;
            return <th key={c.key} className={`${c.sort ? "sortable" : ""} ${active ? "sorted" : ""} ${c.align === "right" ? "num" : ""} ${c.hideSm ? "hide-sm" : ""}`}
              aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
              onClick={() => c.sort && setSort(s => s?.key === c.key ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: "desc" })}
              tabIndex={c.sort ? 0 : undefined} onKeyDown={e => { if (c.sort && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); (e.currentTarget as HTMLElement).click(); } }}>
              {c.header}{c.sort && <span className="sort">{active ? (sort!.dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ChevronsUpDown size={12} />}</span>}
            </th>;
          })}</tr></thead>
          <tbody>{view.map(r => (
            <tr key={rowKey(r)} className={onRowClick ? "clickable" : ""} onClick={() => onRowClick?.(r)} tabIndex={onRowClick ? 0 : undefined} onKeyDown={e => onRowClick && e.key === "Enter" && onRowClick(r)}>
              {columns.map(c => <td key={c.key} className={`${c.align === "right" ? "num" : ""} ${c.className ?? ""} ${c.hideSm ? "hide-sm" : ""}`}>{c.render(r)}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="pager">
        <span>Showing <b>{page * pageSize + 1}–{Math.min(sorted.length, (page + 1) * pageSize)}</b> of <b>{sorted.length}</b></span>
        {pages > 1 && <div className="btns">
          <Button size="sm" onClick={() => setPage(p => p - 1)} disabled={page === 0} aria-label="Previous page" icon={<ChevronLeft size={16} />} />
          <span>Page {page + 1} of {pages}</span>
          <Button size="sm" onClick={() => setPage(p => p + 1)} disabled={page >= pages - 1} aria-label="Next page" icon={<ChevronRight size={16} />} />
        </div>}
      </div>
    </>
  );
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <div className="search"><Search size={16} /><input type="search" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} /></div>;
}

export function FilterSelect({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string }) {
  return <select className="select" style={{ width: "auto", minWidth: 150, height: 38 }} value={value} onChange={e => onChange(e.target.value)} aria-label={label}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
}

export function PageHead({ title, sub, actions }: { title: string; sub?: string; actions?: React.ReactNode }) {
  return <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{actions && <div className="page-actions">{actions}</div>}</div>;
}

export function DemoNote() {
  return <p className="demo-note" title="Fictional business and couriers. Not verified financial records; changes reset when you reload."><i aria-hidden /><b>Sample data</b>· fictional business and couriers, resets on reload</p>;
}
