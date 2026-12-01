"use client";
import { useMemo, useState } from "react";
import { CheckCircle2, CircleDashed, GitCompareArrows, Play, TrendingDown, TrendingUp, Unlink } from "lucide-react";
import { useApi, useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { dateTime, pct, pkr, TYPE_LABEL } from "@/lib/format";
import type { ReconResult } from "@/lib/types";
import { Button, Card, DataTable, DemoNote, Drawer, EmptyState, ErrorState, Kpi, KpiSkeletons, PageHead, SearchInput, StatusBadge, TableSkeleton, Tabs, type Column } from "@/components/ui";

type Row = ReconResult & { orderNo: string; courierName: string };
interface Recon { lastRunAt: string; expected: number; received: number; matched: number; pending: number; underpaid: number; overpaid: number; unmatched: number; pendingAmount: number; results: Row[] }
type Tab = "all" | "matched" | "under" | "over" | "unmatched" | "pending";

export default function ReconciliationPage() {
  const { session } = useAuth();
  const { data, error, loading, retry } = useApi<Recon>("/reconciliations/latest");
  const { run, busy } = useMutation();
  const [tab, setTab] = useState<Tab>("all"); const [q, setQ] = useState(""); const [sel, setSel] = useState<Row | null>(null);
  const tol = 5;
  const filters: Record<Tab, (r: Row) => boolean> = {
    all: () => true, matched: r => r.type === "MATCHED",
    under: r => r.orderId !== null && r.actualNet !== null && r.variance < -tol,
    over: r => r.orderId !== null && r.variance > tol && r.type !== "DUPLICATE_SETTLEMENT",
    unmatched: r => r.type === "UNKNOWN_SHIPMENT" || r.type === "MISSING_SETTLEMENT",
    pending: r => r.type === "PENDING",
  };
  const rows = useMemo(() => (data?.results ?? []).filter(filters[tab]).filter(r => !q || r.orderNo.toLowerCase().includes(q.toLowerCase()) || r.tracking.toLowerCase().includes(q.toLowerCase())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, tab, q]);
  const gap = data ? data.received - data.expected : 0;

  const cols: Column<Row>[] = [
    { key: "order", header: "Order", sort: r => r.orderNo, render: r => <><div className="strong">{r.orderNo}</div><div className="sub mono">{r.tracking}</div></> },
    { key: "courier", header: "Courier", hideSm: true, sort: r => r.courierName, render: r => r.courierName },
    { key: "expected", header: "Expected", align: "right", sort: r => r.expectedNet, render: r => pkr(r.expectedNet) },
    { key: "actual", header: "Received", align: "right", sort: r => r.actualNet ?? -1e9, render: r => r.actualNet === null ? <span className="faint">Not settled</span> : pkr(r.actualNet) },
    { key: "variance", header: "Variance", align: "right", sort: r => r.variance, render: r => <span className={r.variance < -tol ? "neg strong" : r.variance > tol ? "pos strong" : "muted"}>{Math.abs(r.variance) <= tol ? "—" : pkr(r.variance, { sign: true })}</span> },
    { key: "type", header: "Result", sort: r => r.type, render: r => <StatusBadge s={r.type} label={TYPE_LABEL[r.type]} /> },
  ];

  return (
    <>
      <PageHead title="COD Reconciliation" sub={data ? `Last run ${dateTime(data.lastRunAt)} · tolerance PKR ${tol} (BR-05)` : "Match every order against courier settlements"}
        actions={can(session?.user.role, "recon:run") && <Button variant="primary" icon={<Play size={16} />} loading={busy}
          onClick={async () => { const r = await run("POST", "/reconciliations", {}, "Reconciliation completed"); if (r.ok) retry(); }}>Run reconciliation</Button>} />
      <DemoNote />
      {error ? <div className="card"><ErrorState error={error} onRetry={retry} /></div> : <>
        <div className="grid k3" style={{ marginBottom: 16 }}>
          {loading || !data ? <KpiSkeletons n={3} /> : <>
            <Kpi label="Expected COD remittance" value={pkr(data.expected)} sub="Settled orders, after rate-card charges" icon={<GitCompareArrows size={16} />} />
            <Kpi label="Actually received" value={pkr(data.received)} sub={data.expected ? pct(data.received / data.expected * 100) + " of expected" : "—"} icon={<CheckCircle2 size={16} />} />
            <Kpi hl label="Net variance" value={pkr(gap, { sign: true })} tone={gap < -tol ? "neg" : "pos"} sub={gap < 0 ? "Courier paid less than expected" : "No net shortfall"} icon={<TrendingDown size={16} />} />
          </>}
        </div>
        <div className="grid k5" style={{ marginBottom: 16 }}>
          {loading || !data ? <KpiSkeletons n={5} /> : <>
            <Kpi label="Matched" value={data.matched} icon={<CheckCircle2 size={16} />} sub="Within tolerance" />
            <Kpi label="Underpayments" value={data.underpaid} icon={<TrendingDown size={16} />} tone={data.underpaid ? "neg" : undefined} sub="Received < expected" />
            <Kpi label="Overpayments" value={data.overpaid} icon={<TrendingUp size={16} />} sub="Received > expected" />
            <Kpi label="Unmatched" value={data.unmatched} icon={<Unlink size={16} />} sub="Missing or unknown" />
            <Kpi label="Pending" value={data.pending} icon={<CircleDashed size={16} />} sub={`${pkr(data.pendingAmount, { compact: true })} awaiting`} />
          </>}
        </div>
        <Card pad={false}>
          <div style={{ padding: "4px 16px 0" }}>
            <Tabs value={tab} onChange={setTab} options={[
              { value: "all", label: "All", count: data?.results.length }, { value: "matched", label: "Matched", count: data?.matched },
              { value: "under", label: "Underpaid", count: data?.underpaid }, { value: "over", label: "Overpaid", count: data?.overpaid },
              { value: "unmatched", label: "Unmatched", count: data?.unmatched }, { value: "pending", label: "Pending", count: data?.pending }]} />
          </div>
          <div className="toolbar"><SearchInput value={q} onChange={setQ} placeholder="Search order or tracking number" /></div>
          {loading ? <TableSkeleton cols={6} /> : <DataTable rows={rows} columns={cols} rowKey={r => r.id} onRowClick={setSel} initialSort={{ key: "variance", dir: "asc" }}
            empty={<EmptyState icon={<CheckCircle2 size={22} />} title="Nothing in this view" body="No reconciliation results match this tab and search." />} />}
        </Card>
      </>}
      {sel && <Drawer title={`Reconciliation · ${sel.orderNo}`} sub={<StatusBadge s={sel.type} label={TYPE_LABEL[sel.type]} />} onClose={() => setSel(null)}>
        <p style={{ marginTop: 0 }}>{sel.explanation}</p>
        <div className="calc">
          <div><span>Expected net remittance</span><span>{pkr(sel.expectedNet)}</span></div>
          <div><span>Actual net remittance</span><span>{sel.actualNet === null ? "Not settled" : pkr(sel.actualNet)}</span></div>
          <div><span>Variance (actual − expected)</span><span className={sel.variance < -tol ? "neg" : ""}>{pkr(sel.variance, { sign: true })}</span></div>
        </div>
        <div className="section-t">Details</div>
        <dl className="dl"><dt>Tracking</dt><dd className="mono">{sel.tracking}</dd><dt>Courier</dt><dd>{sel.courierName}</dd>
          <dt>Settlement batch</dt><dd className="mono">{sel.batchRef ?? "—"}</dd><dt>Severity</dt><dd><StatusBadge s={sel.severity} /></dd>
          <dt>Workflow status</dt><dd><StatusBadge s={sel.status} /></dd></dl>
        {!["MATCHED", "PENDING"].includes(sel.type) && <a className="btn primary" style={{ marginTop: 18 }} href={`/discrepancies?id=${sel.id}`}>Open in Discrepancies</a>}
      </Drawer>}
    </>
  );
}
