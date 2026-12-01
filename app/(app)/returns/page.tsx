"use client";
import { useMemo, useState } from "react";
import { Undo2 } from "lucide-react";
import { rangeQuery, useApi, useApp } from "@/lib/app-state";
import { date, pkr, pct, TYPE_LABEL } from "@/lib/format";
import type { Charges } from "@/lib/finance";
import type { Order } from "@/lib/types";
import { Card, DataTable, DemoNote, Drawer, EmptyState, ErrorState, FilterSelect, Kpi, KpiSkeletons, PageHead, SearchInput, StatusBadge, TableSkeleton, type Column } from "@/components/ui";
import { HBars } from "@/components/charts";

type Ret = Order & { courierName: string; charges: Charges; damage: number; impact: number; settlementStatus: string; rtoStage: string };

export default function ReturnsPage() {
  const { range } = useApp();
  const { data, error, loading, retry } = useApi<Ret[]>(`/returns?${rangeQuery(range)}`);
  const orders = useApi<Order[]>(`/orders?${rangeQuery(range)}`);
  const [q, setQ] = useState(""); const [courier, setCourier] = useState(""); const [sel, setSel] = useState<Ret | null>(null);
  const rows = useMemo(() => (data ?? []).filter(r => (!courier || r.courierName === courier) && (!q || [r.orderNo, r.customer, r.city, r.tracking].some(x => x.toLowerCase().includes(q.toLowerCase())))), [data, q, courier]);
  const totalLoss = rows.reduce((s, r) => s + r.impact, 0);
  const done = (orders.data ?? []).filter(o => o.status === "Delivered" || o.status === "Returned").length;
  const byCourier = useMemo(() => { const m = new Map<string, number>(); (data ?? []).forEach(r => m.set(r.courierName, (m.get(r.courierName) ?? 0) + r.impact)); return [...m].map(([label, value]) => ({ label, value })); }, [data]);
  const byCity = useMemo(() => { const m = new Map<string, number>(); (data ?? []).forEach(r => m.set(r.city, (m.get(r.city) ?? 0) + 1)); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, value]) => ({ label, value })); }, [data]);

  const cols: Column<Ret>[] = [
    { key: "order", header: "Order", sort: r => r.orderNo, render: r => <><div className="strong">{r.orderNo}</div><div className="sub">{r.customer} · {r.city}</div></> },
    { key: "courier", header: "Courier", hideSm: true, sort: r => r.courierName, render: r => <><div>{r.courierName}</div><div className="sub mono">{r.tracking}</div></> },
    { key: "returned", header: "Returned", sort: r => r.returnedAt ?? "", render: r => date(r.returnedAt ?? "") },
    { key: "stage", header: "RTO status", render: r => <StatusBadge s={r.rtoStage === "Received at warehouse" ? "Delivered" : "In Transit"} label={r.rtoStage} /> },
    { key: "charges", header: "Return charges", align: "right", sort: r => r.charges.total, render: r => pkr(-r.charges.total) },
    { key: "impact", header: "Financial impact", align: "right", sort: r => r.impact, render: r => <span className="neg strong">{pkr(r.impact)}</span> },
  ];

  return (
    <>
      <PageHead title="Returns & RTO" sub="Refused and returned parcels, return charges and their cost to your margin" />
      <DemoNote />
      {error ? <div className="card"><ErrorState error={error} onRetry={retry} /></div> : <>
        <div className="grid k4" style={{ marginBottom: 16 }}>
          {loading || !data ? <KpiSkeletons n={4} /> : <>
            <Kpi label="Returned orders" value={data.length} icon={<Undo2 size={16} />} />
            <Kpi label="RTO rate" value={done ? pct(data.length / done * 100) : "—"} sub="Returned ÷ (delivered + returned)" tone={done && data.length / done > .2 ? "neg" : undefined} />
            <Kpi label="Return charges" value={pkr(-data.reduce((s, r) => s + r.charges.total, 0), { compact: true })} sub="Forward + RTO fee + tax" />
            <Kpi hl label="Total financial impact" value={pkr(totalLoss, { compact: true })} tone="neg" sub="Incl. packaging & damage" />
          </>}
        </div>
        <div className="grid half" style={{ marginBottom: 16 }}>
          <Card title="Loss by courier">{loading ? <TableSkeleton rows={3} cols={2} /> : byCourier.length ? <HBars data={byCourier} format={n => pkr(n, { compact: true })} /> : <EmptyState title="No returns" body="No returned orders in this period." />}</Card>
          <Card title="Returns by city" sub="Top cities by returned parcels">{loading ? <TableSkeleton rows={3} cols={2} /> : byCity.length ? <HBars data={byCity} color="var(--c3)" /> : <EmptyState title="No returns" body="No returned orders in this period." />}</Card>
        </div>
        <Card pad={false} title="Return history" sub="Click a row for the full cost breakdown">
          <div className="toolbar" style={{ marginTop: 12 }}>
            <SearchInput value={q} onChange={setQ} placeholder="Search order, customer, city" />
            <FilterSelect label="Courier" value={courier} onChange={setCourier} options={[{ value: "", label: "All couriers" }, ...[...new Set((data ?? []).map(r => r.courierName))].map(c => ({ value: c, label: c }))]} />
          </div>
          {loading ? <TableSkeleton cols={6} /> : <DataTable rows={rows} columns={cols} rowKey={r => r.id} onRowClick={setSel} initialSort={{ key: "returned", dir: "desc" }}
            empty={<EmptyState icon={<Undo2 size={22} />} title={data?.length ? "No matching returns" : "No returns in this period"} body={data?.length ? "Adjust the search or courier filter." : "Nice: no parcels came back in the selected date range."} />} />}
        </Card>
      </>}
      {sel && <Drawer title={`Return · ${sel.orderNo}`} sub={`${sel.courierName} · ${sel.rtoStage}`} onClose={() => setSel(null)}>
        <dl className="dl"><dt>Customer</dt><dd>{sel.customer}, {sel.city}</dd><dt>Product</dt><dd>{sel.product}</dd><dt>COD value</dt><dd>{pkr(sel.cod)} (not collected)</dd>
          <dt>Shipped</dt><dd>{date(sel.date)}</dd><dt>Returned</dt><dd>{date(sel.returnedAt ?? "")}</dd>
          <dt>Settlement</dt><dd><StatusBadge s={sel.settlementStatus} label={TYPE_LABEL[sel.settlementStatus]} /></dd></dl>
        <div className="section-t">Returned order loss (README §8.2)</div>
        <div className="calc">
          <div><span>Forward delivery fee</span><span>{pkr(-sel.charges.df)}</span></div>
          <div><span>Return (RTO) fee</span><span>{pkr(-sel.charges.rf)}</span></div>
          <div><span>Tax on charges</span><span>{pkr(-sel.charges.tax)}</span></div>
          <div><span>Packaging (standard)</span><span>{pkr(-60)}</span></div>
          {sel.damage > 0 && <div><span>Damage write-off</span><span>{pkr(-sel.damage)}</span></div>}
          <div><span>Total impact</span><span className="neg">{pkr(sel.impact)}</span></div>
        </div>
      </Drawer>}
    </>
  );
}
