"use client";
import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowLeft, Download, FileText, Gavel, MessageSquarePlus, Plus, UserCheck } from "lucide-react";
import { useApi, useApp, useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { downloadCsv, pkr, TYPE_LABEL } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/rbac";
import { DISPUTE_STATUSES, STAGE_LABEL, spCan, type DisputeDto, type DisputeStatus, type ProofStage } from "@/lib/scanproof/model";
import { Button, Card, DataTable, EmptyState, ErrorState, Field, FilterSelect, Kpi, KpiSkeletons, Modal, PageHead, Skeleton, StatusBadge, Tabs, type Column } from "@/components/ui";
import { DisputeBadge, EvidenceDisclaimer, fullTime, LifecycleStepper, ParcelStatusBadge, ScanResultBadge, VerifyBadge } from "@/components/scanproof/common";
import { ProofCard } from "@/components/scanproof/evidence";
import { ParcelTimeline } from "@/components/scanproof/timeline";
import { NewDisputeModal } from "@/components/scanproof/dispute-new";
import { buildEvidenceReport, type DisputeBundle } from "@/components/scanproof/report";

type Row = DisputeDto & { evidenceCount: number };
const CLOSED: DisputeStatus[] = ["Resolved - seller", "Resolved - courier", "Closed"];

function Disputes() {
  const params = useSearchParams(); const router = useRouter(); const { session } = useAuth();
  const id = params.get("id");
  const [status, setStatus] = useState("active"); const [creating, setCreating] = useState(false);
  const { data, error, loading, retry } = useApi<Row[]>(id ? null : "/scanproof/disputes");
  const rows = useMemo(() => (data ?? []).filter(d => !status || (status === "active" ? !CLOSED.includes(d.status) : d.status === status)), [data, status]);
  if (id) return <DisputeDetail id={id} />;
  const active = (data ?? []).filter(d => !CLOSED.includes(d.status));
  const cols: Column<Row>[] = [
    { key: "ref", header: "Dispute", sort: d => d.ref, render: d => <><div className="strong">{d.ref}</div><div className="sub">{d.orderNo} · <span className="mono">{d.tracking}</span></div></> },
    { key: "reason", header: "Reason", sort: d => d.reason, render: d => d.reason },
    { key: "status", header: "Status", sort: d => DISPUTE_STATUSES.indexOf(d.status), render: d => <DisputeBadge s={d.status} /> },
    { key: "amount", header: "Amount", align: "right", sort: d => d.amount, render: d => d.amount ? pkr(d.amount) : <span className="faint">—</span> },
    { key: "ev", header: "Evidence", hideSm: true, sort: d => d.evidenceCount, render: d => d.evidenceCount ? `${d.evidenceCount} photo${d.evidenceCount === 1 ? "" : "s"}` : <span className="warn-t">No photos</span> },
    { key: "assignee", header: "Assignee", hideSm: true, sort: d => d.assignee ?? "", render: d => d.assignee ?? <span className="faint">Unassigned</span> },
    { key: "upd", header: "Updated", hideSm: true, sort: d => d.updatedAt, render: d => fullTime(d.updatedAt) },
  ];
  return (
    <>
      <PageHead title="Dispute Evidence Center" sub="Courier and customer disputes with their parcel evidence, scans, staff activity and COD reconciliation in one place."
        actions={<>
          <Button icon={<Download size={16} />} disabled={!rows.length} onClick={() => downloadCsv("scanproof-disputes.csv", rows.map(d => ({ dispute: d.ref, order: d.orderNo, tracking: d.tracking, courier: d.courierName, reason: d.reason, status: d.status, amount: d.amount, photos: d.evidenceCount, assignee: d.assignee ?? "", opened: d.createdAt, updated: d.updatedAt })))}>Export</Button>
          {spCan(session?.user.role, "sp:dispute:manage") && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>New dispute</Button>}
        </>} />
      <div className="grid k4" style={{ marginBottom: 16 }}>
        {loading && !data ? <KpiSkeletons n={4} /> : <>
          <Kpi label="Active disputes" value={active.length} icon={<Gavel size={16} />} />
          <Kpi label="Amount in dispute" value={pkr(active.reduce((s, d) => s + d.amount, 0))} tone={active.length ? "neg" : undefined} />
          <Kpi label="Without photo evidence" value={active.filter(d => !d.evidenceCount).length} sub="Weak cases: evidence gaps" />
          <Kpi label="Resolved for seller" value={(data ?? []).filter(d => d.status === "Resolved - seller").length} tone="pos" />
        </>}
      </div>
      <Card pad={false}>
        <div className="toolbar"><FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "active", label: "Active disputes" }, { value: "", label: "All statuses" }, ...DISPUTE_STATUSES.map(s => ({ value: s, label: s }))]} /></div>
        {error ? <ErrorState error={error} onRetry={retry} /> : loading && !data ? <Skeleton h={200} style={{ margin: 16, width: "auto" }} /> :
          <DataTable rows={rows} columns={cols} rowKey={d => d.id} onRowClick={d => router.push(`/scanproof/disputes?id=${d.id}`)} initialSort={{ key: "upd", dir: "desc" }}
            empty={<EmptyState icon={<Gavel size={22} />} title={data?.length ? "No disputes in this view" : "No disputes yet"} body={data?.length ? "Change the status filter." : "Open a dispute from a parcel, a COD discrepancy, or with New dispute. Evidence is attached automatically."} />} />}
      </Card>
      {creating && <NewDisputeModal onClose={() => setCreating(false)} />}
    </>
  );
}

function DisputeDetail({ id }: { id: string }) {
  const { session } = useAuth(); const { toast } = useApp(); const role = session?.user.role; const manage = spCan(role, "sp:dispute:manage");
  const { data, error, loading, retry } = useApi<DisputeBundle>(`/scanproof/disputes/${id}`);
  const staff = useApi<{ id: string; name: string; role: string }[]>(manage ? "/scanproof/staff" : null);
  const [tab, setTab] = useState<"evidence" | "timeline" | "scans" | "staff" | "notes">("evidence");
  const [modal, setModal] = useState<null | "status" | "note">(null); const [exporting, setExporting] = useState(false);
  const { run, busy } = useMutation();
  if (error) return <Card><ErrorState error={error} onRetry={retry} /></Card>;
  if (loading && !data) return <Card><Skeleton h={24} w={240} /><Skeleton h={180} style={{ marginTop: 16 }} /></Card>;
  if (!data) return null;
  const d = data.dispute; const p = data.parcel; const closed = d.status === "Closed";
  const byStage = (["packing", "dispatch", "delivery", "return"] as ProofStage[]).map(s => ({ s, items: data.proofs.filter(x => x.stage === s) }));

  async function exportReport() {
    setExporting(true);
    try {
      const html = await buildEvidenceReport(data!, session?.user.name ?? "");
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      const a = document.createElement("a"); a.href = url; a.download = `evidence-${d.ref}-${p.orderNo}.html`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast({ kind: "success", title: "Evidence report downloaded", body: "Open it in a browser and print to PDF if you need one." });
    } catch (e) { toast({ kind: "error", title: "Export failed", body: (e as Error).message }); } finally { setExporting(false); }
  }

  return (
    <div className="stack">
      <div><Link href="/scanproof/disputes" className="btn ghost sm"><ArrowLeft size={15} />All disputes</Link></div>
      <Card>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}><h2 style={{ margin: 0, fontSize: 20 }}>{d.ref}</h2><DisputeBadge s={d.status} /><span className="muted">{d.reason}</span></div>
            <div className="sp-facts" style={{ marginTop: 14 }}>
              <div><span>Parcel</span><b><Link href={`/scanproof/parcels?id=${p.id}`}>{p.orderNo}</Link></b></div><div><span>Tracking</span><b className="mono">{p.tracking}</b></div>
              <div><span>Courier</span><b>{p.courierName}</b></div><div><span>Amount in dispute</span><b>{pkr(d.amount)}</b></div>
              <div><span>Assignee</span><b>{d.assignee ?? "Unassigned"}</b></div><div><span>Opened</span><b>{fullTime(d.createdAt)} · {d.createdBy}</b></div>
              <div><span>Parcel status</span><b><ParcelStatusBadge s={p.status} /></b></div><div><span>Evidence review</span><b><VerifyBadge v={p.verification} /></b></div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button icon={<FileText size={15} />} loading={exporting} onClick={exportReport}>Export evidence report</Button>
            {manage && !closed && <>
              <select className="select" style={{ width: "auto", height: 38 }} aria-label="Assign to" value={d.assigneeId ?? ""} disabled={busy}
                onChange={async e => { if (e.target.value) { await run("PATCH", `/scanproof/disputes/${d.id}`, { action: "assign", assigneeId: e.target.value }, "Dispute assigned"); } }}>
                <option value="" disabled>Assign to…</option>{(staff.data ?? []).filter(s => ["admin", "finance", "ops"].includes(s.role)).map(s => <option key={s.id} value={s.id}>{s.name} · {ROLE_LABEL[s.role as keyof typeof ROLE_LABEL]}</option>)}
              </select>
              <Button variant="primary" icon={<UserCheck size={15} />} onClick={() => setModal("status")}>Update status</Button>
            </>}
            {manage && <Button icon={<MessageSquarePlus size={15} />} onClick={() => setModal("note")}>Add note</Button>}
          </div>
        </div>
        <div style={{ marginTop: 16 }}><LifecycleStepper status={p.status} visited={data.timeline.filter(t => t.fromStatus).map(t => t.status)} /></div>
        {data.gaps.length > 0 && <div className="alert warn" style={{ marginTop: 12 }}><AlertTriangle size={16} style={{ flex: "none", marginTop: 2 }} /><span><b>Evidence gaps weaken this case:</b> {data.gaps.map(g => `${STAGE_LABEL[g.stage as ProofStage]}: ${g.reason}`).join(" · ")}</span></div>}
      </Card>

      <div className="grid two">
        <Card title="COD reconciliation" sub="From the reconciliation engine for this order">
          {data.recon ? <><div className="calc">
            <div><span>Result</span><span><StatusBadge s={data.recon.type} label={TYPE_LABEL[data.recon.type]} /></span></div>
            <div><span>Expected net remittance</span><span>{pkr(data.recon.expectedNet)}</span></div>
            <div><span>Actual net remittance</span><span>{data.recon.actualNet === null ? "Not settled" : pkr(data.recon.actualNet)}</span></div>
            <div><span>Variance</span><span className={data.recon.variance < 0 ? "neg" : "pos"}>{pkr(data.recon.variance, { sign: true })}</span></div>
          </div><p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>{data.recon.explanation} {data.recon.batchRef && <>Batch <span className="mono">{data.recon.batchRef}</span>.</>} <Link href={`/discrepancies?id=${d.reconResultId}`}>Open discrepancy →</Link></p></>
            : <EmptyState title="No reconciliation record" body="This order has no settlement line or exception yet." />}
        </Card>
        <Card title="Evidence summary" sub="Attached automatically when the dispute was opened, and kept up to date">
          {byStage.map(({ s, items }) => { const photos = items.reduce((n, x) => n + x.attachments.filter(a => !a.deleted).length, 0); const v = items.find(x => x.verification === "verified");
            return <div key={s} className="sp-stage-row" style={{ gridTemplateColumns: "130px 1fr auto" }}><span className="muted">{STAGE_LABEL[s]}</span>
              <span>{items.length ? `${items.length} record${items.length > 1 ? "s" : ""} · ${photos} photo${photos === 1 ? "" : "s"}` : <span className="faint">None</span>}</span>
              <span>{items.length ? <VerifyBadge v={v ? "verified" : items.some(x => x.verification === "rejected") ? "rejected" : "unreviewed"} /> : null}</span></div>; })}
          <div className="sp-stage-row" style={{ gridTemplateColumns: "130px 1fr auto" }}><span className="muted">Scans</span><span>{data.scans.length} ({data.scans.filter(s => s.result !== "accepted").length} rejected or duplicate)</span><span /></div>
        </Card>
      </div>

      <Card pad={false}>
        <div style={{ padding: "4px 16px 0" }}><Tabs value={tab} onChange={setTab} options={[{ value: "evidence", label: "Evidence", count: data.proofs.length }, { value: "timeline", label: "Timeline", count: data.timeline.length }, { value: "scans", label: "Scans", count: data.scans.length }, { value: "staff", label: "Staff activity", count: data.staff.length }, { value: "notes", label: "Investigation notes", count: d.notes.length }]} /></div>
        <div className="card-b">
          {tab === "evidence" && <div style={{ display: "grid", gap: 12 }}>{data.proofs.length ? data.proofs.map(x => <ProofCard key={x.id} proof={x} onChanged={retry} locked={closed} />) : <EmptyState title="No evidence recorded" body="No packing, dispatch, delivery or return proof exists for this parcel." />}<EvidenceDisclaimer /></div>}
          {tab === "timeline" && <ParcelTimeline events={[...data.timeline].reverse()} />}
          {tab === "scans" && (data.scans.length ? <div className="table-scroll"><table className="dt"><thead><tr><th>When</th><th>Result</th><th>Checkpoint</th><th>Method</th><th>Staff</th></tr></thead><tbody>{data.scans.map(s => <tr key={s.id}><td>{fullTime(s.at)}</td><td><ScanResultBadge r={s.result} /></td><td>{s.purpose}</td><td>{s.method}</td><td>{s.actor} <span className="faint">· {ROLE_LABEL[s.actorRole]}</span></td></tr>)}</tbody></table></div> : <EmptyState title="No scans" body="This parcel was never scanned." />)}
          {tab === "staff" && (data.staff.length ? <div className="table-scroll"><table className="dt"><thead><tr><th>Staff member</th><th>Role</th><th className="num">Actions</th><th>First action</th><th>Last action</th></tr></thead><tbody>{data.staff.map(s => <tr key={s.name}><td className="strong">{s.name}</td><td>{ROLE_LABEL[s.role as keyof typeof ROLE_LABEL] ?? s.role}</td><td className="num">{s.actions}</td><td>{fullTime(s.first)}</td><td>{fullTime(s.last)}</td></tr>)}</tbody></table></div> : <EmptyState title="No staff activity" body="Only system events so far." />)}
          {tab === "notes" && <ul className="timeline">{[...d.notes].reverse().map(n => <li key={n.id}><b>{n.by}</b> <span className="faint">· {n.kind} · {fullTime(n.at)}</span><div className="muted">{n.text}</div></li>)}</ul>}
        </div>
      </Card>
      {modal === "status" && <StatusModal d={d} onClose={() => setModal(null)} />}
      {modal === "note" && <NoteModal d={d} onClose={() => setModal(null)} />}
    </div>
  );
}

function StatusModal({ d, onClose }: { d: DisputeDto; onClose: () => void }) {
  const { run, busy } = useMutation();
  const next = DISPUTE_STATUSES.filter(s => s !== d.status && s !== "Open" && (s !== "Closed" || d.status.startsWith("Resolved")));
  const [to, setTo] = useState<DisputeStatus>(next[0]); const [note, setNote] = useState(""); const [err, setErr] = useState<Record<string, string>>({});
  async function go() {
    if (to.startsWith("Resolved") && note.trim().length < 5) { setErr({ note: "Record the resolution reasoning (at least 5 characters)." }); return; }
    const r = await run("PATCH", `/scanproof/disputes/${d.id}`, { action: "status", status: to, note }, `Dispute → ${to}`);
    if (r.ok) onClose(); else setErr(r.error.fields ?? { note: r.error.message });
  }
  return <Modal title={`Update ${d.ref}`} sub={`Currently: ${d.status}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Save</Button></>}>
    <div style={{ display: "grid", gap: 14 }}>
      <Field label="New status" htmlFor="dst" error={err.status}><select id="dst" className="select" value={to} onChange={e => setTo(e.target.value as DisputeStatus)}>{next.map(s => <option key={s}>{s}</option>)}</select></Field>
      {to.startsWith("Resolved") && <div className="alert info"><span>Resolving returns the parcel to the status it had before the dispute. Base the decision on all evidence, including the COD settlement, not on a single photo.</span></div>}
      <Field label={to.startsWith("Resolved") ? "Resolution reasoning (required)" : "Note (optional)"} htmlFor="dsn" error={err.note}><textarea id="dsn" className="textarea" value={note} onChange={e => { setNote(e.target.value); setErr({}); }} maxLength={1000} /></Field>
    </div>
  </Modal>;
}
function NoteModal({ d, onClose }: { d: DisputeDto; onClose: () => void }) {
  const { run, busy } = useMutation(); const [note, setNote] = useState(""); const [err, setErr] = useState<string>();
  async function go() { if (note.trim().length < 2) { setErr("Write a note."); return; } const r = await run("PATCH", `/scanproof/disputes/${d.id}`, { action: "note", note }, "Note added"); if (r.ok) onClose(); else setErr(r.error.fields?.note ?? r.error.message); }
  return <Modal title="Investigation note" sub={d.ref} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Add note</Button></>}>
    <Field label="Note" htmlFor="inote" error={err}><textarea id="inote" className="textarea" value={note} onChange={e => { setNote(e.target.value); setErr(undefined); }} maxLength={1000} placeholder="Calls made, courier ticket number, findings…" /></Field>
  </Modal>;
}

export default function Page() { return <Suspense><Disputes /></Suspense>; }
