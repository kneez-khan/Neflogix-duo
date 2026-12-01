"use client";
import { useState } from "react";
import { rangeQuery, useApi, useApp, RANGE_LABEL } from "@/lib/app-state";
import { pct, pkr } from "@/lib/format";
import { Card, DataTable, DemoNote, EmptyState, ErrorState, Kpi, KpiSkeletons, PageHead, Segmented, Skeleton, TableSkeleton, type Column } from "@/components/ui";
import { HBars, Waterfall } from "@/components/charts";

interface Group { key: string; orders: number; revenue: number; cogs: number; courier: number; returnLoss: number; margin: number }
interface Margin { gross: number; productCost: number; delivery: number; returns: number; packaging: number; damage: number; other: number; leaks: number; net: number; marginPct: number; bySku: Group[]; byCourier: Group[]; byCity: Group[] }

export default function ProfitPage() {
  const { range } = useApp();
  const { data, error, loading, retry } = useApi<Margin>(`/reports/margin?${rangeQuery(range)}`);
  const [by, setBy] = useState<"bySku" | "byCourier" | "byCity">("bySku");

  const cols: Column<Group>[] = [
    { key: "key", header: by === "bySku" ? "Product" : by === "byCourier" ? "Courier" : "City", sort: g => g.key, render: g => <span className="strong">{g.key}</span> },
    { key: "orders", header: "Orders", align: "right", sort: g => g.orders, render: g => g.orders },
    { key: "revenue", header: "Revenue", align: "right", sort: g => g.revenue, render: g => pkr(g.revenue) },
    { key: "cogs", header: "Product cost", align: "right", hideSm: true, sort: g => g.cogs, render: g => <span className="muted">{pkr(-g.cogs)}</span> },
    { key: "courier", header: "Courier", align: "right", hideSm: true, sort: g => g.courier, render: g => <span className="muted">{pkr(-g.courier)}</span> },
    { key: "ret", header: "Return loss", align: "right", hideSm: true, sort: g => g.returnLoss, render: g => <span className="muted">{pkr(-g.returnLoss)}</span> },
    { key: "margin", header: "Contribution", align: "right", sort: g => g.margin, render: g => <span className={`strong ${g.margin < 0 ? "neg" : ""}`}>{pkr(g.margin)}</span> },
    { key: "pct", header: "Margin %", align: "right", sort: g => g.revenue ? g.margin / g.revenue : -1, render: g => g.revenue ? pct(g.margin / g.revenue * 100) : <span className="neg">n/a</span> },
  ];

  return (
    <>
      <PageHead title="Profit & Margins" sub={`True profit after product cost, courier charges, returns, expenses and leaks · ${RANGE_LABEL[range]}`} />
      <DemoNote />
      {error ? <div className="card"><ErrorState error={error} onRetry={retry} /></div> : <>
        <div className="grid k4" style={{ marginBottom: 16 }}>
          {loading || !data ? <KpiSkeletons n={4} /> : <>
            <Kpi label="Gross revenue" value={pkr(data.gross, { compact: true })} sub="Delivered COD" />
            <Kpi label="Total costs" value={pkr(-(data.gross - data.net), { compact: true })} sub="All deductions below" />
            <Kpi hl label="Net profit" value={pkr(data.net, { compact: true })} tone={data.net >= 0 ? "pos" : "neg"} />
            <Kpi hl label="Profit margin" value={pct(data.marginPct)} sub="Net profit ÷ gross revenue" />
          </>}
        </div>
        <div className="grid two" style={{ marginBottom: 16 }}>
          <Card title="Revenue to net profit" sub="Each bar is a cost deducted from delivered COD revenue">
            {loading || !data ? <Skeleton h={300} /> : data.gross ? <Waterfall steps={[
              { label: "Gross revenue", value: data.gross, kind: "start" },
              { label: "Product cost", value: data.productCost, kind: "minus" },
              { label: "Delivery charges", value: data.delivery, kind: "minus" },
              { label: "Return (RTO) costs", value: data.returns, kind: "minus" },
              { label: "Packaging", value: data.packaging, kind: "minus" },
              { label: "Damage write-offs", value: data.damage, kind: "minus" },
              { label: "Other operating", value: data.other, kind: "minus" },
              { label: "Unrecovered leaks", value: data.leaks, kind: "minus" },
              { label: "Net profit", value: data.net, kind: "total" },
            ]} /> : <EmptyState title="No delivered revenue" body="There are no delivered orders in this date range." />}
          </Card>
          <Card title="How this is calculated" sub="README §8.2 formulas">
            <div className="calc" style={{ fontSize: 13 }}>
              <div><span>Delivered margin</span><span className="mono">COD − COGS − (DF+CF+TAX)</span></div>
              <div><span>Returned loss</span><span className="mono">−(DF+RF+TAX)</span></div>
              <div><span>Leaks</span><span className="mono">open negative variances</span></div>
              <div><span>Net profit</span><span className="mono">Σ above − expenses</span></div>
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 0 }}>Leaks exclude variances already <b>Accepted</b> or <b>Recovered</b>. Expenses are taken by expense date.</p>
          </Card>
        </div>
        <div className="grid two" style={{ marginBottom: 16 }}>
          <Card pad={false} title="Contribution margin" sub="Before shared operating expenses"
            actions={<Segmented value={by} onChange={setBy} options={[{ value: "bySku", label: "Product" }, { value: "byCourier", label: "Courier" }, { value: "byCity", label: "City" }]} />}>
            <div style={{ height: 12 }} />
            {loading || !data ? <TableSkeleton cols={6} /> : <DataTable rows={data[by]} columns={cols} rowKey={g => g.key} pageSize={10} initialSort={{ key: "margin", dir: "desc" }}
              empty={<EmptyState title="No data" body="No delivered or returned orders in this period." />} />}
          </Card>
          <Card title="Margin by group" sub="Contribution after courier & return costs">
            {loading || !data ? <Skeleton h={240} /> : <HBars data={data[by].slice(0, 8).map(g => ({ label: g.key, value: g.margin }))} format={n => pkr(n, { compact: true })} />}
          </Card>
        </div>
      </>}
    </>
  );
}
