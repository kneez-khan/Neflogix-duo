"use client";
import { useState } from "react";
import { Download, FileBarChart } from "lucide-react";
import { rangeQuery, useApi, useApp, RANGE_LABEL } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { downloadCsv, num, pct, pkr, TYPE_LABEL } from "@/lib/format";
import { ApiError } from "@/lib/api/client";
import { Button, Card, DemoNote, EmptyState, ErrorState, PageHead, Skeleton, Tabs } from "@/components/ui";
import { ColumnChart } from "@/components/charts";

type Kind = "financial" | "courier" | "orders" | "returns" | "reconciliation";
type Table = { headers: string[]; rows: (string | number)[][]; csv: Record<string, unknown>[] };

export default function ReportsPage() {
  const { range } = useApp(); const { session } = useAuth();
  const [kind, setKind] = useState<Kind>("financial");
  const qs = rangeQuery(range);
  const finAllowed = can(session?.user.role, "report:margin");
  const margin = useApi<any>(kind === "financial" && finAllowed ? `/reports/margin?${qs}` : null, [kind]);
  const dash = useApi<any>(kind === "courier" || kind === "orders" ? `/dashboard/summary?${qs}` : null, [kind]);
  const returns = useApi<any[]>(kind === "returns" ? `/returns?${qs}` : null, [kind]);
  const recon = useApi<any>(kind === "reconciliation" ? "/reconciliations/latest" : null, [kind]);
  const src = { financial: margin, courier: dash, orders: dash, returns, reconciliation: recon }[kind];

  let table: Table | null = null; let chart: React.ReactNode = null;
  if (kind === "financial" && margin.data) {
    const m = margin.data; const lines: [string, number][] = [["Gross revenue (delivered COD)", m.gross], ["Product cost", -m.productCost], ["Delivery charges", -m.delivery], ["Return costs", -m.returns], ["Packaging", -m.packaging], ["Damage write-offs", -m.damage], ["Other operating", -m.other], ["Unrecovered leaks", -m.leaks], ["Net profit", m.net]];
    table = { headers: ["Line item", "Amount (PKR)", "% of revenue"], rows: lines.map(([l, v]) => [l, pkr(v), m.gross ? pct(v / m.gross * 100) : "—"]), csv: lines.map(([l, v]) => ({ line_item: l, amount_pkr: v })) };
  }
  if (kind === "courier" && dash.data) {
    const c = dash.data.courierPerf as any[];
    table = { headers: ["Courier", "Shipments", "RTO rate", "Exceptions", "Unrecovered leak"], rows: c.map(x => [x.name, x.shipments, pct(x.rtoPct), x.exceptions, pkr(-x.leak)]), csv: c };
  }
  if (kind === "orders" && dash.data) {
    const s = dash.data.statusBreakdown as any[]; const tot = s.reduce((a, b) => a + b.value, 0);
    table = { headers: ["Status", "Orders", "Share"], rows: s.map(x => [x.label, num(x.value), tot ? pct(x.value / tot * 100) : "—"]), csv: s };
    chart = <ColumnChart data={dash.data.weekly} series={[{ key: "expected", label: "Expected", color: "var(--c1)" }, { key: "received", label: "Received", color: "var(--c2)" }]} height={200} />;
  }
  if (kind === "returns" && returns.data) {
    const m = new Map<string, { n: number; loss: number }>(); returns.data.forEach(r => { const g = m.get(r.courierName) ?? { n: 0, loss: 0 }; g.n++; g.loss += r.impact; m.set(r.courierName, g); });
    table = { headers: ["Courier", "Returned orders", "Financial impact"], rows: [...m].map(([k, g]) => [k, g.n, pkr(g.loss)]), csv: returns.data.map(r => ({ order: r.orderNo, courier: r.courierName, city: r.city, returned: r.returnedAt, impact: r.impact })) };
  }
  if (kind === "reconciliation" && recon.data) {
    const m = new Map<string, { n: number; v: number }>(); (recon.data.results as any[]).forEach(r => { const g = m.get(r.type) ?? { n: 0, v: 0 }; g.n++; g.v += r.variance; m.set(r.type, g); });
    table = { headers: ["Result", "Count", "Total variance"], rows: [...m].map(([k, g]) => [TYPE_LABEL[k], g.n, pkr(g.v, { sign: true })]), csv: (recon.data.results as any[]).map(r => ({ order: r.orderNo, tracking: r.tracking, result: TYPE_LABEL[r.type], expected: r.expectedNet, received: r.actualNet ?? "", variance: r.variance, status: r.status })) };
  }

  const forbidden = kind === "financial" && !finAllowed ? new ApiError("forbidden", "Financial reports are available to Admin, Finance and Viewer roles.", 403, "FORBIDDEN") : null;

  return (
    <>
      <PageHead title="Reports & Analytics" sub={`Period: ${RANGE_LABEL[range]} (change it with the date selector in the top bar)`}
        actions={<Button variant="primary" icon={<Download size={16} />} disabled={!table?.csv.length} onClick={() => table && downloadCsv(`${kind}-report.csv`, table.csv as Record<string, unknown>[])}>Export CSV</Button>} />
      <DemoNote />
      <Card pad={false}>
        <div style={{ padding: "4px 16px 0" }}>
          <Tabs value={kind} onChange={setKind} options={[{ value: "financial", label: "Financial" }, { value: "courier", label: "Courier performance" }, { value: "orders", label: "Orders" }, { value: "returns", label: "Returns" }, { value: "reconciliation", label: "Reconciliation" }]} />
        </div>
        <div className="card-b">
          {forbidden ? <ErrorState error={forbidden} /> : src.error ? <ErrorState error={src.error} onRetry={src.retry} /> : src.loading || !table ? <div style={{ display: "grid", gap: 10 }}><Skeleton h={24} w="40%" /><Skeleton h={180} /></div>
            : !table.rows.length ? <EmptyState icon={<FileBarChart size={22} />} title="No data for this report" body="There is nothing to report for the selected period. Try a wider date range." />
            : <>
              {chart && <div style={{ marginBottom: 16 }}>{chart}</div>}
              <div className="table-scroll" style={{ border: "1px solid var(--border)", borderRadius: 10 }}><table className="dt">
                <thead><tr>{table.headers.map((h, i) => <th key={h} className={i ? "num" : ""}>{h}</th>)}</tr></thead>
                <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? "num" : "strong"} style={kind === "financial" && i === table!.rows.length - 1 ? { fontWeight: 700, background: "var(--surface-2)" } : undefined}>{c}</td>)}</tr>)}</tbody>
              </table></div>
              <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>Generated from demonstration data. CSV exports escape spreadsheet formulas.</p>
            </>}
        </div>
      </Card>
    </>
  );
}
