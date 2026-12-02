"use client";
import Link from "next/link";
import { Download } from "lucide-react";
import { downloadCsv, num, pkr } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/rbac";
import { SCAN_RESULT_LABEL, STAGE_LABEL, STATUS_LABEL, type ScanResult } from "@/lib/scanproof/model";
import { ColumnChart, Donut, HBars } from "@/components/charts";
import { Button, Card, EmptyState, ErrorState, Kpi, KpiSkeletons, PageHead, Skeleton } from "@/components/ui";
import { StageMeter } from "@/components/scanproof/common";
import { STATUS_COLOR, useAnalytics } from "@/components/scanproof/analytics";

const RESULT_COLOR: Record<string, string> = { accepted: "var(--pos)", duplicate: "var(--warn)", invalid: "var(--neg)", revoked: "var(--c4)", unauthorized: "var(--violet)", not_found: "var(--c5)" };

export default function ScanAnalyticsPage() {
  const { data, error, loading, retry, bar, from, to } = useAnalytics("30d");
  const k = data?.kpis;
  const acceptRate = k && k.scans ? Math.round(k.acceptedScans / k.scans * 1000) / 10 : 0;
  return (
    <>
      <PageHead title="Scan Analytics" sub="Scanning quality, proof completion by stage, courier and staff performance."
        actions={<Button icon={<Download size={16} />} disabled={!data} onClick={() => data && downloadCsv(`scanproof-analytics-${from || "all"}-${to || "now"}.csv`,
          Object.entries(data.kpis).map(([key, v]): Record<string, unknown> => typeof v === "object" ? { metric: key, value: v.pct, done: v.done, total: v.total } : { metric: key, value: v, done: "", total: "" }))}>Export metrics</Button>} />
      <Card pad={false}><div className="sp-filters">{bar}</div></Card>
      <div style={{ height: 16 }} />
      {error ? <Card><ErrorState error={error} onRetry={retry} /></Card> : <>
        <div className="grid k4" style={{ marginBottom: 16 }}>
          {loading && !data ? <KpiSkeletons n={4} /> : k && <>
            <Kpi label="Scan acceptance rate" value={k.scans ? `${acceptRate}%` : "—"} sub={`${num(k.acceptedScans)} of ${num(k.scans)} scans`} hl />
            <Kpi label="Duplicate attempts" value={num(k.duplicateAttempts)} sub="Blocked re-scans inside the window" />
            <Kpi label="Rejected scans" value={num(k.rejectedScans)} sub="Invalid, revoked, unauthorized, unknown" tone={k.rejectedScans ? "neg" : undefined} />
            <Kpi label="COD delivered, no evidence" value={pkr(k.codAtRiskNoEvidence, { compact: true })} sub={`${k.codDeliveredNoEvidence} parcels`} tone={k.codDeliveredNoEvidence ? "neg" : undefined} />
          </>}
        </div>
        <div className="grid two" style={{ marginBottom: 16 }}>
          <Card title="Daily scans" sub="Accepted vs rejected / duplicate">{!data ? <Skeleton h={240} /> : <ColumnChart data={data.daily} series={[{ key: "accepted", label: "Accepted", color: "var(--c1)" }, { key: "rejected", label: "Rejected / duplicate", color: "var(--neg)" }]} format={n => num(Math.round(n))} />}</Card>
          <Card title="Scan outcomes">{!data ? <Skeleton h={200} /> : data.kpis.scans ? <Donut data={data.scanResults.filter(r => r.count).map(r => ({ label: SCAN_RESULT_LABEL[r.result as ScanResult], value: r.count, color: RESULT_COLOR[r.result] }))} center={{ value: num(data.kpis.scans), label: "scans" }} /> : <EmptyState title="No scans" body="No scans match these filters." />}</Card>
        </div>
        <div className="grid two" style={{ marginBottom: 16 }}>
          <Card title="Proof completion by stage" sub="Denominator: parcels that reached the stage">{!k ? <Skeleton h={160} /> : <>
            <StageMeter label={STAGE_LABEL.packing} {...k.packing} /><StageMeter label={STAGE_LABEL.dispatch} {...k.dispatch} /><StageMeter label={STAGE_LABEL.delivery} {...k.delivery} /><StageMeter label={STAGE_LABEL.return} {...k.return} /></>}</Card>
          <Card title="Parcels by status">{!data ? <Skeleton h={200} /> : data.statusBreakdown.length ? <HBars data={data.statusBreakdown.map(s => ({ label: STATUS_LABEL[s.status], value: s.count }))} color="var(--c1)" /> : <EmptyState title="No parcels" body="No parcels match these filters." />}
            {data && data.statusBreakdown.length > 0 && <div className="sp-tags" style={{ marginTop: 10 }}>{data.statusBreakdown.map(s => <span key={s.status} style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12 }} className="muted"><i style={{ width: 9, height: 9, borderRadius: 3, background: STATUS_COLOR[s.status] }} />{STATUS_LABEL[s.status]}</span>)}</div>}</Card>
        </div>
        <div className="grid two">
          <Card title="By courier" pad={false}>{!data ? <div style={{ padding: 16 }}><Skeleton h={120} /></div> : data.byCourier.length ? <div className="table-scroll"><table className="dt"><thead><tr><th>Courier</th><th className="num">Parcels</th><th className="num">Evidence gaps</th><th className="num">Open disputes</th></tr></thead>
            <tbody>{data.byCourier.map(c => <tr key={c.id}><td className="strong">{c.name}</td><td className="num">{c.parcels}</td><td className={`num ${c.gaps ? "neg" : ""}`}>{c.gaps}</td><td className="num">{c.disputes}</td></tr>)}</tbody></table></div> : <EmptyState title="No courier data" body="No parcels match these filters." />}</Card>
          <Card title="By staff member" pad={false}>{!data ? <div style={{ padding: 16 }}><Skeleton h={120} /></div> : data.byStaff.length ? <div className="table-scroll"><table className="dt"><thead><tr><th>Staff</th><th className="num">Scans</th><th className="num">Proof records</th><th className="num">Photos</th></tr></thead>
            <tbody>{data.byStaff.map(s => <tr key={s.id}><td><div className="strong">{s.name}</div><div className="sub">{ROLE_LABEL[s.role as keyof typeof ROLE_LABEL] ?? s.role}</div></td><td className="num">{s.scans}</td><td className="num">{s.proofs}</td><td className="num">{s.photos}</td></tr>)}</tbody></table></div> : <EmptyState title="No staff activity" body="No scans or proof uploads in this period." />}</Card>
        </div>
        {data && data.gaps.length > 0 && <div style={{ height: 16 }} />}
        {data && data.gaps.length > 0 && <Card title={`Evidence gaps (${data.gaps.length}${data.gaps.length === 50 ? "+" : ""})`} pad={false} className="" actions={<Link href="/scanproof/parcels?gaps=1" className="btn ghost sm">Open in Parcels</Link>}>
          <div className="table-scroll"><table className="dt"><thead><tr><th>Parcel</th><th>Stage</th><th>Gap</th></tr></thead><tbody>{data.gaps.map((g, i) => <tr key={i}><td><Link className="strong" href={`/scanproof/parcels?id=${g.parcelId}`}>{g.orderNo}</Link></td><td>{STAGE_LABEL[g.stage]}</td><td className="muted">{g.reason}</td></tr>)}</tbody></table></div>
        </Card>}
      </>}
    </>
  );
}
