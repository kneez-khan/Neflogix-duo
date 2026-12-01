"use client";
import { useMemo, useState } from "react";
import { Activity, Download, KeyRound, ScrollText, ShieldAlert, UserCog } from "lucide-react";
import { useApi } from "@/lib/app-state";
import { downloadCsv } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/rbac";
import type { AuditEntry, AuditOutcome } from "@/lib/types";
import { Badge, Button, Card, DataTable, DemoNote, Drawer, EmptyState, ErrorState, FilterSelect, Kpi, KpiSkeletons, PageHead, SearchInput, TableSkeleton, Tabs, type Column } from "@/components/ui";

const OUTCOME_TONE: Record<AuditOutcome, string> = { Success: "b-pos", Denied: "b-neg", Failed: "b-warn" };
const CATS = ["Auth", "Users", "Business", "Couriers", "Orders", "Settlements", "Reconciliation", "Discrepancies", "Expenses", "Security"];
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const roleLabel = (r: AuditEntry["role"]) => r === "unknown" ? "—" : ROLE_LABEL[r];
const initials = (n: string) => n.split(" ").map(s => s[0]).slice(0, 2).join("").toUpperCase();

type View = "all" | "admin" | "security" | "changes";

export default function AuditPage() {
  const { data, error, loading, retry } = useApi<AuditEntry[]>("/audit-log");
  const [view, setView] = useState<View>("all");
  const [q, setQ] = useState(""); const [cat, setCat] = useState(""); const [who, setWho] = useState(""); const [out, setOut] = useState("");
  const [sel, setSel] = useState<AuditEntry | null>(null);

  const all = data ?? [];
  const inView = (e: AuditEntry) => view === "all" ? true : view === "admin" ? e.role === "admin" : view === "security" ? e.category === "Security" || e.category === "Auth" : e.outcome === "Success" && e.category !== "Auth";
  const rows = useMemo(() => all.filter(e => inView(e) && (!cat || e.category === cat) && (!who || e.actorEmail === who) && (!out || e.outcome === out)
    && (!q || [e.actor, e.actorEmail, e.action, e.target, e.details, e.requestId].some(x => x.toLowerCase().includes(q.toLowerCase())))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, view, q, cat, who, out]);
  const people = [...new Map(all.map(e => [e.actorEmail, e.actor])).entries()].filter(([e]) => e !== "—");
  const counts = { all: all.length, admin: all.filter(e => e.role === "admin").length, security: all.filter(e => e.category === "Security" || e.category === "Auth").length, changes: all.filter(e => e.outcome === "Success" && e.category !== "Auth").length };

  const cols: Column<AuditEntry>[] = [
    { key: "at", header: "Time", sort: e => e.at, render: e => <><div className="strong">{new Date(e.at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</div><div className="sub">{new Date(e.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</div></> },
    { key: "actor", header: "User", sort: e => e.actor, render: e => <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
      <span className="avatar-sm" data-role={e.role}>{e.role === "unknown" ? "?" : initials(e.actor)}</span>
      <div style={{ minWidth: 0 }}><div className="strong">{e.actor}</div><div className="sub">{roleLabel(e.role)}</div></div></div> },
    { key: "action", header: "Activity", sort: e => e.action, render: e => <><div className="strong">{e.action}</div><div className="sub">{e.category} · {e.target}</div></> },
    { key: "details", header: "Details", hideSm: true, render: e => <span className="muted audit-details">{e.changes?.length ? e.changes.map(c => `${c.field}: ${c.from} → ${c.to}`).join(", ") : e.details || "—"}</span> },
    { key: "outcome", header: "Result", sort: e => e.outcome, render: e => <Badge tone={OUTCOME_TONE[e.outcome]} dot>{e.outcome}</Badge> },
  ];

  return (
    <>
      <PageHead title="Audit Log" sub="Every sign-in, change, approval and blocked attempt, in an append-only trail"
        actions={<Button icon={<Download size={16} />} disabled={!rows.length} onClick={() => downloadCsv("audit-log", rows.map(e => ({ time: e.at, user: e.actor, email: e.actorEmail, role: e.role, category: e.category, action: e.action, target: e.target, details: e.details, changes: e.changes?.map(c => `${c.field}:${c.from}->${c.to}`).join("; ") ?? "", result: e.outcome, ip: e.ip, request_id: e.requestId })))}>Export CSV</Button>} />
      <DemoNote />
      {error ? <div className="card"><ErrorState error={error} onRetry={retry} /></div> : <>
        <div className="grid k4" style={{ marginBottom: 18 }}>
          {loading ? <KpiSkeletons n={4} /> : <>
            <Kpi label="Total events" value={all.length} sub="Recorded in this workspace" icon={<Activity size={16} />} />
            <Kpi label="Admin actions" value={counts.admin} sub="Changes made by Admins" icon={<UserCog size={16} />} />
            <Kpi label="Sign-ins" value={all.filter(e => e.action === "Signed in").length} sub={`${all.filter(e => e.action === "Failed sign-in").length} failed attempts`} icon={<KeyRound size={16} />} />
            <Kpi label="Blocked attempts" value={all.filter(e => e.outcome === "Denied").length} sub="Denied by role checks" icon={<ShieldAlert size={16} />} tone={all.some(e => e.outcome === "Denied") ? "neg" : undefined} />
          </>}
        </div>
        <Card pad={false}>
          <div style={{ padding: "6px 16px 0" }}>
            <Tabs value={view} onChange={setView} options={[
              { value: "all", label: "All activity", count: counts.all }, { value: "admin", label: "Admin activity", count: counts.admin },
              { value: "security", label: "Sign-ins & security", count: counts.security }, { value: "changes", label: "Data changes", count: counts.changes }]} />
          </div>
          <div className="toolbar">
            <SearchInput value={q} onChange={setQ} placeholder="Search user, action, target, request ID" />
            <FilterSelect label="Category" value={cat} onChange={setCat} options={[{ value: "", label: "All categories" }, ...CATS.map(c => ({ value: c, label: c }))]} />
            <FilterSelect label="User" value={who} onChange={setWho} options={[{ value: "", label: "All users" }, ...people.map(([email, name]) => ({ value: email, label: name }))]} />
            <FilterSelect label="Result" value={out} onChange={setOut} options={[{ value: "", label: "Any result" }, { value: "Success", label: "Success" }, { value: "Denied", label: "Denied" }, { value: "Failed", label: "Failed" }]} />
          </div>
          {loading ? <TableSkeleton cols={5} /> : <DataTable rows={rows} columns={cols} rowKey={e => e.id} onRowClick={setSel} initialSort={{ key: "at", dir: "desc" }} pageSize={15}
            empty={<EmptyState icon={<ScrollText size={22} />} title={all.length ? "No matching activity" : "No activity yet"} body={all.length ? "Try another tab, filter or search." : "Actions will appear here as your team works."} />} />}
        </Card>
        <p className="faint" style={{ fontSize: 12.5, marginTop: 12 }}>The audit trail is append-only: entries cannot be edited or deleted, by any role (README BR-11). Visible to Admin and Finance only.</p>
      </>}
      {sel && <AuditDetail e={sel} onClose={() => setSel(null)} />}
    </>
  );
}

function AuditDetail({ e, onClose }: { e: AuditEntry; onClose: () => void }) {
  return (
    <Drawer title={e.action} sub={<><Badge tone={OUTCOME_TONE[e.outcome]} dot>{e.outcome}</Badge> <Badge>{e.category}</Badge></>} onClose={onClose}>
      <dl className="dl">
        <dt>When</dt><dd>{when(e.at)}</dd>
        <dt>User</dt><dd>{e.actor}<div className="muted" style={{ fontWeight: 400 }}>{e.actorEmail}</div></dd>
        <dt>Role</dt><dd>{roleLabel(e.role)}</dd>
        <dt>Target</dt><dd>{e.target}</dd>
        <dt>Details</dt><dd>{e.details || "—"}</dd>
        {e.method !== "—" && <><dt>Request</dt><dd><span className="mono">{e.method} {e.path}</span></dd></>}
        <dt>IP address</dt><dd><span className="mono">{e.ip}</span></dd>
        <dt>Request ID</dt><dd><span className="mono">{e.requestId}</span></dd>
        <dt>Entry ID</dt><dd><span className="mono">{e.id}</span></dd>
      </dl>
      {e.changes?.length ? <>
        <h3 style={{ fontSize: 14, margin: "22px 0 10px" }}>Changes</h3>
        <div className="table-scroll"><table className="dt"><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
          <tbody>{e.changes.map(c => <tr key={c.field}><td className="mono">{c.field}</td><td><span className="audit-from">{c.from}</span></td><td><span className="audit-to">{c.to}</span></td></tr>)}</tbody></table></div>
      </> : null}
      <p className="faint" style={{ fontSize: 12.5, marginTop: 20 }}>Demo: IP addresses are illustrative. In production they come from the request, server-side.</p>
    </Drawer>
  );
}
