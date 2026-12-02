"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Building2, CheckCircle2, Clock, ScrollText, ShieldCheck, XCircle } from "lucide-react";
import { useApp } from "@/lib/app-state";
import type { ApiError } from "@/lib/api/client";
import { platform, type ApprovalRow } from "@/lib/platform/client";
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Field, Kpi, KpiSkeletons, Modal, PageHead, Tabs, TableSkeleton, type Column } from "@/components/ui";

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const TONE = { pending: "warn", approved: "pos", rejected: "neg" } as const;

export default function BusinessApprovals() {
  const { toast } = useApp();
  const [rows, setRows] = useState<ApprovalRow[] | null>(null); const [error, setError] = useState<ApiError | null>(null);
  const [tab, setTab] = useState<"pending" | "approved" | "rejected" | "all">("pending");
  const [act, setAct] = useState<{ row: ApprovalRow; decision: "approved" | "rejected" } | null>(null);
  const load = useCallback(() => { platform<ApprovalRow[]>("GET", "/businesses").then(r => { setRows(r); setError(null); }).catch(setError); }, []);
  useEffect(() => { load(); const t = setInterval(load, 15_000); return () => clearInterval(t); }, [load]);
  const view = useMemo(() => (rows ?? []).filter(r => tab === "all" || r.status === tab), [rows, tab]);
  const count = (s: string) => (rows ?? []).filter(r => s === "all" || r.status === s).length;

  const cols: Column<ApprovalRow>[] = [
    { key: "biz", header: "Business", sort: r => r.businessName, render: r => <><div className="strong">{r.businessName}</div><div className="sub mono">{r.businessKey}</div></> },
    { key: "owner", header: "Owner", sort: r => r.ownerName, render: r => <><div>{r.ownerName}</div><div className="sub">{r.ownerEmail}</div></> },
    { key: "req", header: "Signed up", sort: r => r.requestedAt, render: r => when(r.requestedAt) },
    { key: "status", header: "Status", sort: r => r.status, render: r => <><Badge tone={TONE[r.status]} dot>{r.status[0].toUpperCase() + r.status.slice(1)}</Badge>{r.decidedBy && <div className="sub">by {r.decidedBy} · {when(r.decidedAt)}</div>}{r.reason && <div className="sub">“{r.reason}”</div>}</> },
    { key: "act", header: "", align: "right", render: r => <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
      {r.status !== "approved" && <Button size="sm" variant="primary" icon={<CheckCircle2 size={14} />} onClick={() => setAct({ row: r, decision: "approved" })}>Approve</Button>}
      {r.status !== "rejected" && <Button size="sm" variant="ghost" icon={<XCircle size={14} />} onClick={() => setAct({ row: r, decision: "rejected" })}>{r.status === "approved" ? "Suspend" : "Reject"}</Button>}
    </div> },
  ];

  return <>
    <PageHead title="Business Approvals" sub="Every new business that signs up waits here. Until you approve it, its owner can sign in but has no rights on any page or API."
      actions={<Link className="btn" href="/platform/audit"><ScrollText size={16} />Platform audit</Link>} />
    <div className="grid k4" style={{ marginBottom: 16 }}>
      {!rows && !error ? <KpiSkeletons n={4} /> : <>
        <Kpi label="Waiting for approval" value={count("pending")} icon={<Clock size={16} />} hl={count("pending") > 0} />
        <Kpi label="Approved businesses" value={count("approved")} icon={<ShieldCheck size={16} />} tone="pos" />
        <Kpi label="Rejected / suspended" value={count("rejected")} icon={<XCircle size={16} />} />
        <Kpi label="Total sign-ups" value={count("all")} icon={<Building2 size={16} />} sub="Excludes the built-in demo business" />
      </>}
    </div>
    <Card pad={false}>
      <div style={{ padding: "4px 16px 0" }}><Tabs value={tab} onChange={setTab} options={[{ value: "pending", label: "Pending", count: count("pending") }, { value: "approved", label: "Approved", count: count("approved") }, { value: "rejected", label: "Rejected", count: count("rejected") }, { value: "all", label: "All", count: count("all") }]} /></div>
      {error ? <ErrorState error={error} onRetry={load} /> : !rows ? <TableSkeleton cols={5} /> :
        <DataTable rows={view} columns={cols} rowKey={r => r.businessKey} initialSort={{ key: "req", dir: "desc" }}
          empty={<EmptyState icon={tab === "pending" ? <CheckCircle2 size={22} /> : <Building2 size={22} />} title={tab === "pending" ? "No businesses waiting" : "Nothing here"} body={tab === "pending" ? "New sign-ups appear here automatically. This page refreshes every 15 seconds." : "Change the tab to see other businesses."} />} />}
    </Card>
    {act && <DecideModal row={act.row} decision={act.decision} onClose={() => setAct(null)} onDone={(r) => { setAct(null); load(); toast({ kind: "success", title: r.status === "approved" ? `${r.businessName} approved` : `${r.businessName} ${act.row.status === "approved" ? "suspended" : "rejected"}`, body: r.status === "approved" ? "The owner now has full Admin access." : "The owner can no longer use the portal." }); }} />}
  </>;
}

function DecideModal({ row, decision, onClose, onDone }: { row: ApprovalRow; decision: "approved" | "rejected"; onClose: () => void; onDone: (r: ApprovalRow) => void }) {
  const [reason, setReason] = useState(""); const [err, setErr] = useState<string>(); const [busy, setBusy] = useState(false);
  const approve = decision === "approved";
  async function go() {
    if (!approve && reason.trim().length < 5) { setErr("Give the owner a reason (at least 5 characters)."); return; }
    setBusy(true);
    try { onDone(await platform<ApprovalRow>("POST", `/businesses/${encodeURIComponent(row.businessKey)}/decide`, { decision, reason: reason.trim() })); }
    catch (e) { setErr((e as ApiError).fields?.reason ?? (e as Error).message); } finally { setBusy(false); }
  }
  return <Modal title={approve ? `Approve ${row.businessName}?` : row.status === "approved" ? `Suspend ${row.businessName}?` : `Reject ${row.businessName}?`} sub={`${row.ownerName} · ${row.ownerEmail}`} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant={approve ? "primary" : "danger"} loading={busy} onClick={go}>{approve ? "Approve business" : row.status === "approved" ? "Suspend business" : "Reject business"}</Button></>}>
    <div style={{ display: "grid", gap: 12 }}>
      <p style={{ margin: 0, fontSize: 13.5 }}>{approve
        ? "The owner immediately gets full Admin rights for this business: orders, reconciliation, integrations, team and settings. Their waiting screen opens the portal on its own."
        : "The owner and every member of this business lose access to all pages and APIs. Their data is kept. You can approve the business again later."}</p>
      <Field label={approve ? "Note (optional)" : "Reason shown to the owner (required)"} htmlFor="reason" error={err}>
        <textarea id="reason" className="textarea" value={reason} maxLength={500} onChange={e => { setReason(e.target.value); setErr(undefined); }} placeholder={approve ? "e.g. Verified business registration" : "e.g. Couldn't verify the business. Please contact support."} />
      </Field>
      <p className="faint" style={{ margin: 0, fontSize: 12 }}>Recorded in the platform audit log with your account, the time and your IP address.</p>
    </div>
  </Modal>;
}
