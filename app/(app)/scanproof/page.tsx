"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Copy, Gavel, Images, Layers, PackageCheck, QrCode, ScanLine, ShieldCheck, ShieldQuestion, Truck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { num, pkr } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/rbac";
import { STAGE_LABEL, STATUS_LABEL, spCan } from "@/lib/scanproof/model";
import { ColumnChart, Donut } from "@/components/charts";
import { Card, EmptyState, ErrorState, Kpi, KpiSkeletons, PageHead, SearchInput, Skeleton } from "@/components/ui";
import { ago, EvidenceDisclaimer, ScanResultBadge, StageMeter } from "@/components/scanproof/common";
import { STATUS_COLOR, useAnalytics } from "@/components/scanproof/analytics";

export default function ScanProofOverview() {
  const { session } = useAuth(); const role = session?.user.role; const router = useRouter();
  const { data, error, loading, retry, bar } = useAnalytics("30d");
  const [q, setQ] = useState("");
  const k = data?.kpis;

  return (
    <>
      <PageHead title="ScanProof Overview" sub="Parcel accountability: QR scanning, photo evidence, courier handover and dispute readiness."
        actions={<>
          {spCan(role, "sp:scan") && <Link href="/scanproof/scan" className="btn primary"><ScanLine size={16} />Open scanner</Link>}
          {spCan(role, "sp:qr:manage") && <Link href="/scanproof/qr/bulk" className="btn"><Layers size={16} />Bulk QR</Link>}
        </>} />
      <Card pad={false} className="no-print">
        <div className="sp-filters">
          <form onSubmit={e => { e.preventDefault(); if (q.trim()) router.push(`/scanproof/parcels?q=${encodeURIComponent(q.trim())}`); }} style={{ flex: "1 1 220px", maxWidth: 320 }}>
            <SearchInput value={q} onChange={setQ} placeholder="Find parcel by order or tracking ID" />
          </form>
          {bar}
        </div>
      </Card>
      <div style={{ height: 16 }} />
      {error ? <Card><ErrorState error={error} onRetry={retry} /></Card> : <>
        <div className="grid k5" style={{ marginBottom: 16 }}>
          {loading && !data ? <KpiSkeletons n={10} /> : k && <>
            <Kpi label="QR codes generated" value={num(k.qrGenerated)} sub={`${k.qrActive} active · ${k.qrRevoked} revoked`} icon={<QrCode size={16} />} hl />
            <Kpi label="Parcels scanned" value={num(k.parcelsScanned)} sub={`${num(k.scans)} scans in total`} icon={<ScanLine size={16} />} />
            <Kpi label="Packing proof" value={k.packing.total ? `${k.packing.pct}%` : "—"} sub={`${k.packing.done} of ${k.packing.total} parcels`} icon={<PackageCheck size={16} />} />
            <Kpi label="Dispatch proof" value={k.dispatch.total ? `${k.dispatch.pct}%` : "—"} sub={`${k.dispatch.done} of ${k.dispatch.total} handovers`} icon={<Truck size={16} />} />
            <Kpi label="Delivery proof" value={k.delivery.total ? `${k.delivery.pct}%` : "—"} sub={`${k.delivery.done} of ${k.delivery.total} deliveries`} icon={<ShieldCheck size={16} />} />
            <Kpi label="Missing evidence" value={num(k.missingEvidence)} sub="Parcels with an evidence gap" tone={k.missingEvidence ? "neg" : undefined} icon={<AlertTriangle size={16} />} />
            <Kpi label="Duplicate scan attempts" value={num(k.duplicateAttempts)} sub={`${k.rejectedScans} invalid / revoked / unauthorized`} icon={<Copy size={16} />} />
            <Kpi label="Disputed parcels" value={num(k.disputed)} sub="With an open dispute" icon={<Gavel size={16} />} />
            <Kpi label="Pending verification" value={num(k.pendingVerification)} sub="Evidence records not yet reviewed" icon={<ShieldQuestion size={16} />} />
            <Kpi label="Delivered, no evidence" value={num(k.codDeliveredNoEvidence)} sub={`${pkr(k.codAtRiskNoEvidence, { compact: true })} COD without ScanProof delivery evidence`} tone={k.codDeliveredNoEvidence ? "neg" : undefined} />
          </>}
        </div>

        {data && data.kpis.parcels === 0 && data.kpis.scans === 0 ? <Card><EmptyState icon={<QrCode size={22} />} title="ScanProof has no activity in this view yet"
          body="Generate QR codes for your orders, print the labels, then scan parcels at packing, handover, delivery and return. Every metric here is calculated from those real records."
          action={spCan(role, "sp:qr:manage") ? <Link href="/scanproof/qr/bulk" className="btn primary"><Layers size={16} />Generate QR codes</Link> : undefined} /></Card> : <>
          <div className="grid two" style={{ marginBottom: 16 }}>
            <Card title="Scanning activity" sub="Accepted vs rejected scans per day">
              {!data ? <Skeleton h={220} /> : <ColumnChart data={data.daily} series={[{ key: "accepted", label: "Accepted", color: "var(--c1)" }, { key: "rejected", label: "Rejected / duplicate", color: "var(--neg)" }]} format={n => num(Math.round(n))} height={220} />}
            </Card>
            <Card title="Proof completion" sub="Parcels that reached each stage and have usable photo evidence">
              {!k ? <Skeleton h={160} /> : <>
                <StageMeter label={STAGE_LABEL.packing} {...k.packing} /><StageMeter label={STAGE_LABEL.dispatch} {...k.dispatch} />
                <StageMeter label={STAGE_LABEL.delivery} {...k.delivery} /><StageMeter label={STAGE_LABEL.return} {...k.return} />
                <div style={{ marginTop: 12 }}><EvidenceDisclaimer compact /></div>
              </>}
            </Card>
          </div>
          <div className="grid two">
            <Card title="Parcels by status" sub="Current lifecycle position">
              {!data ? <Skeleton h={170} /> : data.statusBreakdown.length ? <Donut data={data.statusBreakdown.map(s => ({ label: STATUS_LABEL[s.status], value: s.count, color: STATUS_COLOR[s.status] }))} center={{ value: num(data.kpis.parcels), label: "parcels" }} />
                : <EmptyState title="No parcels" body="No parcels match these filters." />}
            </Card>
            <Card title="Recent scanning activity" sub="Latest scans, including rejected attempts" pad={false} actions={<Link className="btn ghost sm" href="/scanproof/history">All scans <ArrowRight size={14} /></Link>}>
              {!data ? <div style={{ padding: 16 }}><Skeleton h={180} /></div> : data.recent.length ? <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {data.recent.slice(0, 8).map(s => <li key={s.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "9px 16px", borderTop: "1px solid var(--border)", fontSize: 13 }}>
                  <ScanResultBadge r={s.result} />
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.parcelId ? <Link href={`/scanproof/parcels?id=${s.parcelId}`} className="strong">{s.orderNo}</Link> : <b>Unknown code</b>} <span className="faint">· {s.purpose} · {s.actor} ({ROLE_LABEL[s.actorRole]})</span></span>
                  <span className="faint" style={{ flex: "none" }}>{ago(s.at)}</span></li>)}
              </ul> : <EmptyState title="No scans in this period" body="Scans appear here as soon as staff use the scanner." />}
            </Card>
          </div>
          {data && data.gaps.length > 0 && <div style={{ height: 16 }} />}
          {data && data.gaps.length > 0 && <Card title="Evidence gaps to fix" sub="Stages that happened without usable photo evidence" pad={false} className="" actions={<Link className="btn ghost sm" href="/scanproof/parcels?gaps=1">All gaps <ArrowRight size={14} /></Link>}>
            <div className="table-scroll"><table className="dt"><thead><tr><th>Parcel</th><th>Stage</th><th>Gap</th></tr></thead>
              <tbody>{data.gaps.slice(0, 8).map((g, i) => <tr key={i} className="clickable" onClick={() => router.push(`/scanproof/parcels?id=${g.parcelId}`)}><td className="strong">{g.orderNo}</td><td>{STAGE_LABEL[g.stage]}</td><td className="muted">{g.reason}</td></tr>)}</tbody></table></div>
          </Card>}
          {spCan(role, "sp:evidence:view") && <div style={{ marginTop: 16, display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Link className="btn" href="/scanproof/gallery"><Images size={16} />Proof gallery</Link>
            {spCan(role, "sp:evidence:verify") && <Link className="btn" href="/scanproof/parcels?verification=unreviewed"><ShieldQuestion size={16} />Review pending evidence</Link>}
            {spCan(role, "sp:dispute:view") && <Link className="btn" href="/scanproof/disputes"><Gavel size={16} />Evidence center</Link>}
          </div>}
        </>}
      </>}
    </>
  );
}
