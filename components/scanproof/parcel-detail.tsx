"use client";
import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Camera, Gavel, History, Images, QrCode, ScanLine } from "lucide-react";
import { useApi } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { pkr, TYPE_LABEL } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/rbac";
import { PROOF_ROLES, PROOF_TRANSITION, STAGE_LABEL, spCan, type DisputeDto, type ParcelDto, type ParcelStatus, type ProofDto, type ProofStage, type QrCodeDto, type ScanDto, type TimelineDto } from "@/lib/scanproof/model";
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton, StatusBadge, Tabs } from "@/components/ui";
import { DisputeBadge, EvidenceDisclaimer, fullTime, LifecycleStepper, ParcelStatusBadge, ScanResultBadge, VerifyBadge } from "./common";
import { ProofCard } from "./evidence";
import { ProofCaptureForm } from "./capture";
import { ParcelTimeline } from "./timeline";
import { QrRowActions } from "./qr-actions";
import { StatusNoteModal, TransitionButton } from "./actions";
import { NewDisputeModal } from "./dispute-new";

export interface ParcelDetailDto {
  parcel: ParcelDto; gaps: { stage: ProofStage; reason: string }[]; transitions: { to: ParcelStatus; label: string; requires?: ProofStage }[];
  proofs: ProofDto[]; timeline: TimelineDto[]; scans: ScanDto[]; qrHistory: QrCodeDto[];
  history: { id: string; at: string; entity: string; entityId: string; action: string; by: string; detail: string }[]; disputes: DisputeDto[];
}
const STAGES: ProofStage[] = ["packing", "dispatch", "delivery", "return"];

export function ParcelDetail({ id, backHref = "/scanproof/parcels" }: { id: string; backHref?: string }) {
  const { session } = useAuth(); const role = session?.user.role;
  const { data, error, loading, retry } = useApi<ParcelDetailDto>(`/scanproof/parcels/${id}`);
  const couriers = useApi<{ id: string; name: string }[]>("/scanproof/couriers");
  const [tab, setTab] = useState<"evidence" | "timeline" | "scans" | "qr" | "history" | "disputes">("evidence");
  const [capture, setCapture] = useState<ProofStage | null>(null);
  const [note, setNote] = useState<ParcelStatus | null>(null); const [dispute, setDispute] = useState(false);
  const [focusProof, setFocusProof] = useState<string | null>(null);

  if (error) return <Card><ErrorState error={error} onRetry={retry} /></Card>;
  if (loading && !data) return <div className="stack"><Card><Skeleton h={22} w={220} /><Skeleton h={14} w="60%" style={{ marginTop: 10 }} /><Skeleton h={60} style={{ marginTop: 16 }} /></Card><Card><Skeleton h={200} /></Card></div>;
  if (!data) return null;
  const { parcel: p } = data;
  const capturable = STAGES.filter(s => role && PROOF_ROLES[s].includes(role) && PROOF_TRANSITION[s].from.includes(p.status));
  const canEvidence = spCan(role, "sp:evidence:view");

  return (
    <div className="stack">
      <div className="no-print"><Link href={backHref} className="btn ghost sm"><ArrowLeft size={15} />All parcels</Link></div>
      <Card>
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ flex: "1 1 340px", minWidth: 0 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <h2 style={{ margin: 0, fontSize: 20, letterSpacing: "-.02em" }}>{p.orderNo}</h2><ParcelStatusBadge s={p.status} /><VerifyBadge v={p.verification} />
              {p.openDisputeId && <Link href={`/scanproof/disputes?id=${p.openDisputeId}`}><Badge tone="violet"><Gavel size={12} />Open dispute</Badge></Link>}
            </div>
            <div className="sp-facts" style={{ marginTop: 14 }}>
              <div><span>Tracking</span><b className="mono">{p.tracking}</b></div><div><span>Courier</span><b>{p.courierName}</b></div>
              <div><span>Customer</span><b>{p.customerFirstName} · {p.city}</b></div><div><span>Contents</span><b>{p.product}{p.qty > 1 ? ` × ${p.qty}` : ""}</b></div>
              <div><span>COD</span><b>{pkr(p.cod)}</b></div><div><span>Order status (courier file)</span><b><StatusBadge s={p.orderStatus} /></b></div>
              <div><span>COD reconciliation</span><b>{p.recon ? <><StatusBadge s={p.recon.type} label={TYPE_LABEL[p.recon.type]} /> {p.recon.variance !== 0 && <span className={p.recon.variance < 0 ? "neg" : "pos"}>{pkr(p.recon.variance, { sign: true })}</span>}</> : <span className="faint">Not settled yet</span>}</b></div>
              <div><span>QR</span><b>{p.qr ? `v${p.qr.version} · active` : <span className="neg">No active QR</span>}</b></div>
            </div>
          </div>
          <div style={{ display: "grid", gap: 8, justifyItems: "end" }} className="no-print">
            {p.qr && <QrRowActions qr={p.qr} onChanged={retry} />}
            {!p.qr && data.qrHistory[0] && <QrRowActions qr={data.qrHistory[0]} onChanged={retry} />}
            {spCan(role, "sp:dispute:manage") && !p.openDisputeId && <Button icon={<Gavel size={15} />} onClick={() => setDispute(true)}>Open dispute</Button>}
            {p.recon && spCan(role, "sp:dispute:view") && <Link className="btn ghost sm" href={`/discrepancies?id=${p.recon.id}`}>View in COD reconciliation</Link>}
          </div>
        </div>
        <div style={{ marginTop: 16 }}><LifecycleStepper status={p.status} visited={data.timeline.filter(t => t.fromStatus).map(t => t.status).reverse()} /></div>
        {(data.transitions.length > 0 || capturable.length > 0) && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }} className="no-print">
          {capturable.map(s => <Button key={s} variant="primary" icon={<Camera size={15} />} onClick={() => { setCapture(s); setTab("evidence"); }}>Record {STAGE_LABEL[s].toLowerCase()}</Button>)}
          {data.transitions.map(t => <TransitionButton key={t.to} parcelId={p.id} t={t} onDone={retry} onNeedNote={() => setNote(t.to)} />)}
          <Link className="btn ghost" href="/scanproof/scan"><ScanLine size={15} />Open scanner</Link>
        </div>}
        {data.gaps.length > 0 && <div className="alert warn" style={{ marginTop: 14 }}><AlertTriangle size={16} style={{ flex: "none", marginTop: 2 }} /><span><b>Evidence gaps:</b> {data.gaps.map(g => `${STAGE_LABEL[g.stage]} (${g.reason})`).join(" · ")}</span></div>}
      </Card>

      <Card pad={false}>
        <div style={{ padding: "4px 16px 0" }}>
          <Tabs value={tab} onChange={setTab} options={[
            { value: "evidence", label: "Evidence", count: data.proofs.length }, { value: "timeline", label: "Timeline", count: data.timeline.length },
            { value: "scans", label: "Scans", count: data.scans.length }, { value: "qr", label: "QR versions", count: data.qrHistory.length },
            ...(canEvidence ? [{ value: "history" as const, label: "Evidence history", count: data.history.length }] : []),
            ...(spCan(role, "sp:dispute:view") ? [{ value: "disputes" as const, label: "Disputes", count: data.disputes.length }] : []),
          ]} />
        </div>
        <div className="card-b">
          {tab === "evidence" && <div style={{ display: "grid", gap: 14 }}>
            {capture && <Card title={`Record ${STAGE_LABEL[capture].toLowerCase()}`} sub="Saved with your name, role and the current time">
              <ProofCaptureForm parcel={p} stage={capture} couriers={couriers.data ?? []} onCancel={() => setCapture(null)} onDone={() => { setCapture(null); retry(); }} />
            </Card>}
            {!canEvidence ? <EmptyState icon={<Images size={22} />} title="Evidence is restricted" body="Your role can see parcel status but not evidence photos." />
              : !data.proofs.length ? <EmptyState icon={<Camera size={22} />} title="No evidence recorded yet" body={capturable.length ? "Use the buttons above to record proof at the current checkpoint." : "Evidence is recorded by warehouse and courier staff as the parcel moves."} />
              : STAGES.filter(s => data.proofs.some(x => x.stage === s)).map(s => <section key={s}>
                <div className="section-t" style={{ marginTop: 0 }}>{STAGE_LABEL[s]}</div>
                {data.proofs.filter(x => x.stage === s).map(x => <div key={x.id} id={`proof-${x.id}`} style={focusProof === x.id ? { outline: "2px solid var(--accent)", borderRadius: 14 } : undefined}><ProofCard proof={x} onChanged={retry} /></div>)}
              </section>)}
            <EvidenceDisclaimer />
          </div>}
          {tab === "timeline" && <ParcelTimeline events={data.timeline} onOpenProof={canEvidence ? pid => { setTab("evidence"); setFocusProof(pid); setTimeout(() => document.getElementById(`proof-${pid}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50); } : undefined} />}
          {tab === "scans" && (data.scans.length ? <div className="table-scroll"><table className="dt"><thead><tr><th>When</th><th>Result</th><th>Checkpoint</th><th>Method</th><th>Staff</th><th className="hide-sm">Message</th></tr></thead>
            <tbody>{data.scans.map(s => <tr key={s.id}><td>{fullTime(s.at)}</td><td><ScanResultBadge r={s.result} /></td><td>{s.purpose}</td><td>{s.method}</td><td>{s.actor} <span className="faint">· {ROLE_LABEL[s.actorRole]}</span></td><td className="hide-sm muted">{s.message}</td></tr>)}</tbody></table></div>
            : <EmptyState icon={<ScanLine size={22} />} title="Not scanned yet" body="Scans of this parcel's QR label appear here, including rejected and duplicate attempts." />)}
          {tab === "qr" && <div className="table-scroll"><table className="dt"><thead><tr><th>Version</th><th>Status</th><th>Issued</th><th>Revoked</th></tr></thead>
            <tbody>{data.qrHistory.map(q => <tr key={q.id}><td><QrCode size={14} className="muted" /> v{q.version}</td><td><Badge tone={q.status === "active" ? "pos" : "neg"}>{q.status}</Badge></td><td>{fullTime(q.createdAt)}<div className="sub">{q.createdBy}</div></td>
              <td>{q.revokedAt ? <>{fullTime(q.revokedAt)}<div className="sub">{q.revokedBy} · {q.revokeReason}</div></> : "—"}</td></tr>)}</tbody></table></div>}
          {tab === "history" && (data.history.length ? <ul className="timeline">{data.history.map(h => <li key={h.id}><b>{h.action}</b> <span className="faint">· {h.entity} · {h.by} · {fullTime(h.at)}</span><div className="muted">{h.detail}</div></li>)}</ul>
            : <EmptyState icon={<History size={22} />} title="No evidence changes" body="Uploads, verifications and removals are recorded here permanently." />)}
          {tab === "disputes" && (data.disputes.length ? <div className="table-scroll"><table className="dt"><thead><tr><th>Dispute</th><th>Reason</th><th>Status</th><th>Assignee</th><th>Opened</th></tr></thead>
            <tbody>{data.disputes.map(d => <tr key={d.id} className="clickable" onClick={() => location.assign(`/scanproof/disputes?id=${d.id}`)}><td className="strong">{d.ref}</td><td>{d.reason}</td><td><DisputeBadge s={d.status} /></td><td>{d.assignee ?? "—"}</td><td>{fullTime(d.createdAt)}</td></tr>)}</tbody></table></div>
            : <EmptyState icon={<Gavel size={22} />} title="No disputes" body="Open a dispute to bundle this parcel's evidence for an investigation." />)}
        </div>
      </Card>
      {note && <StatusNoteModal parcelId={p.id} to={note} onClose={() => setNote(null)} onDone={() => { setNote(null); retry(); }} />}
      {dispute && <NewDisputeModal parcel={p} onClose={() => setDispute(false)} />}
    </div>
  );
}
