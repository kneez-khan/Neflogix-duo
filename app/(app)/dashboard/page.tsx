"use client";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Banknote, Boxes, CheckCircle2, Clock, HandCoins, PiggyBank, Percent, Receipt, Scissors, Undo2 } from "lucide-react";
import { rangeQuery, useApi, useApp, RANGE_LABEL } from "@/lib/app-state";
import { date, dateTime, num, pct, pkr, TYPE_LABEL } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { Card, DemoNote, EmptyState, ErrorState, Kpi, KpiSkeletons, PageHead, Skeleton, StatusBadge, TableSkeleton } from "@/components/ui";
import { ColumnChart, Donut, HBars } from "@/components/charts";

interface Summary {
  kpis: { totalOrders: number; delivered: number; pending: number; returned: number; expectedCod: number; receivedCod: number; deductions: number; expenses: number; netProfit: number; marginPct: number };
  statusBreakdown: { label: string; value: number }[];
  weekly: { label: string; expected: number; received: number }[];
  courierPerf: { id: string; name: string; shipments: number; rtoPct: number; leak: number; exceptions: number }[];
  recon: { type: string; count: number }[];
  recent: { id: string; ref: string; courier: string; date: string; received: number; status: string }[];
  highlights: { id: string; orderNo: string; type: string; variance: number; severity: string; explanation: string; status: string }[];
  lastRunAt: string;
}
const STATUS_COLORS: Record<string, string> = { Delivered: "var(--c2)", "In Transit": "var(--c1)", Pending: "var(--c5)", Returned: "var(--c3)", Cancelled: "var(--c4)" };

export default function Dashboard() {
  const { range } = useApp(); const { session } = useAuth();
  const { data, error, loading, retry } = useApi<Summary>(`/dashboard/summary?${rangeQuery(range)}`);
  const showMoney = can(session?.user.role, "report:margin");
  const k = data?.kpis;

  return (
    <>
      <PageHead title={`Good day, ${session?.user.name.split(" ")[0] ?? ""}`} sub={`COD performance for ${RANGE_LABEL[range].toLowerCase()} · data as of 30 Nov 2026`}
        actions={<Link href="/reconciliation" className="btn primary"><CheckCircle2 size={16} />Review reconciliation</Link>} />
      <DemoNote />
      {error ? <div className="card"><ErrorState error={error} onRetry={retry} /></div> : (
        <div className="stack">
          <div className="grid k5">
            {loading || !k ? <KpiSkeletons n={5} /> : <>
              <Kpi icon={<Boxes size={16} />} label="Total orders" value={num(k.totalOrders)} sub={`${num(k.delivered)} delivered`} />
              <Kpi icon={<CheckCircle2 size={16} />} label="Delivered" value={num(k.delivered)} sub={k.totalOrders ? pct(k.delivered / k.totalOrders * 100) + " of orders" : "—"} />
              <Kpi icon={<Clock size={16} />} label="Pending / in transit" value={num(k.pending)} sub="Awaiting delivery" />
              <Kpi icon={<Undo2 size={16} />} label="Returned (RTO)" value={num(k.returned)} sub={k.delivered + k.returned ? pct(k.returned / (k.delivered + k.returned) * 100) + " RTO rate" : "—"} tone={k.returned ? "neg" : undefined} />
              <Kpi icon={<Banknote size={16} />} label="Expected COD" value={pkr(k.expectedCod, { compact: true })} sub="Delivered orders" />
            </>}
          </div>
          <div className="grid k5">
            {loading || !k ? <KpiSkeletons n={5} /> : <>
              <Kpi icon={<HandCoins size={16} />} label="COD received" value={pkr(k.receivedCod, { compact: true })} sub={k.expectedCod ? pct(k.receivedCod / k.expectedCod * 100) + " collected & settled" : "—"} />
              <Kpi icon={<Scissors size={16} />} label="Courier deductions" value={pkr(k.deductions, { compact: true })} sub="Fees, tax, other" />
              <Kpi icon={<Receipt size={16} />} label="Expenses" value={showMoney ? pkr(k.expenses, { compact: true }) : "Restricted"} sub={showMoney ? "Packaging, ops, damage" : "Finance roles only"} />
              <Kpi hl icon={<PiggyBank size={16} />} label="Net profit" value={showMoney ? pkr(k.netProfit, { compact: true }) : "Restricted"} tone={showMoney ? (k.netProfit >= 0 ? "pos" : "neg") : undefined} sub={showMoney ? "After all costs & leaks" : "Finance roles only"} />
              <Kpi hl icon={<Percent size={16} />} label="Profit margin" value={showMoney ? pct(k.marginPct) : "Restricted"} sub={showMoney ? "Net profit ÷ delivered COD" : "Finance roles only"} />
            </>}
          </div>

          <div className="grid two">
            <Card title="Expected vs received remittance" sub="Delivered orders, net of courier charges, by week"
              actions={<div className="legend"><span><i style={{ background: "var(--c1)" }} />Expected</span><span><i style={{ background: "var(--c2)" }} />Received</span></div>}>
              {loading || !data ? <Skeleton h={220} /> : data.weekly.length ? <ColumnChart data={data.weekly} series={[{ key: "expected", label: "Expected", color: "var(--c1)" }, { key: "received", label: "Received", color: "var(--c2)" }]} />
                : <EmptyState title="No weekly data" body="No delivered orders fall in this date range." />}
            </Card>
            <Card title="Order status" sub={`${k ? num(k.totalOrders) : "—"} orders in range`}>
              {loading || !data ? <Skeleton h={170} /> : <Donut data={data.statusBreakdown.map(s => ({ ...s, color: STATUS_COLORS[s.label] }))} center={{ value: num(k!.totalOrders), label: "orders" }} />}
            </Card>
          </div>

          <div className="grid two">
            <Card title="Discrepancy highlights" sub="Largest open variances needing attention" pad={false}
              actions={<Link href="/discrepancies" className="btn sm ghost">View all <ArrowRight size={14} /></Link>}>
              {loading || !data ? <TableSkeleton rows={5} cols={4} /> : data.highlights.length ? (
                <div className="table-scroll"><table className="dt"><tbody>
                  {data.highlights.map(h => <tr key={h.id}>
                    <td><Link href={`/discrepancies?id=${h.id}`} className="strong">{h.orderNo}</Link><div className="sub">{h.explanation}</div></td>
                    <td className="hide-sm"><StatusBadge s={h.type} label={TYPE_LABEL[h.type]} /></td>
                    <td><StatusBadge s={h.severity} /></td>
                    <td className="num neg strong">{pkr(h.variance)}</td>
                  </tr>)}
                </tbody></table></div>
              ) : <EmptyState icon={<CheckCircle2 size={22} />} title="No open discrepancies" body="Every settled order in this period matches the rate card." />}
            </Card>
            <Card title="Reconciliation summary" sub={data ? `Last run ${dateTime(data.lastRunAt)}` : " "}>
              {loading || !data ? <Skeleton h={180} /> : <>
                <HBars data={data.recon.map(r => ({ label: TYPE_LABEL[r.type], value: r.count }))} />
                <Link href="/reconciliation" className="btn sm" style={{ marginTop: 12, width: "100%" }}>Open reconciliation</Link>
              </>}
            </Card>
          </div>

          <div className="grid half">
            <Card title="Courier performance" sub="Shipments, return rate and unrecovered leak" pad={false}>
              {loading || !data ? <TableSkeleton rows={3} cols={4} /> : <div className="table-scroll"><table className="dt">
                <thead><tr><th>Courier</th><th className="num">Shipments</th><th className="num">RTO</th><th className="num">Leak</th></tr></thead>
                <tbody>{data.courierPerf.map(c => <tr key={c.id}>
                  <td className="strong">{c.name}<div className="sub">{c.exceptions} exceptions</div></td>
                  <td className="num">{c.shipments}</td>
                  <td className={`num ${c.rtoPct > 20 ? "neg" : ""}`}>{pct(c.rtoPct)}</td>
                  <td className="num neg">{c.leak ? pkr(-c.leak) : "—"}</td></tr>)}</tbody></table></div>}
            </Card>
            <Card title="Recent settlements" sub="Latest courier remittance batches" pad={false}
              actions={<Link href="/settlements" className="btn sm ghost">All settlements <ArrowRight size={14} /></Link>}>
              {loading || !data ? <TableSkeleton rows={5} cols={3} /> : data.recent.length ? <div className="table-scroll"><table className="dt"><tbody>
                {data.recent.map(r => <tr key={r.id}>
                  <td><Link href={`/settlements?id=${r.id}`} className="strong mono">{r.ref}</Link><div className="sub">{r.courier} · {date(r.date)}</div></td>
                  <td><StatusBadge s={r.status} /></td>
                  <td className="num strong">{pkr(r.received)}</td></tr>)}
              </tbody></table></div> : <EmptyState title="No settlements yet" body="Upload a courier settlement file to start reconciling." />}
            </Card>
          </div>

          {data && data.highlights.some(h => h.severity === "High") && (
            <div className="alert err"><AlertTriangle size={16} style={{ flex: "none", marginTop: 2 }} />
              <span><b>Financial alert:</b> {data.highlights.filter(h => h.severity === "High").length} high-severity variances are open. Review them before the period is closed.</span></div>
          )}
        </div>
      )}
    </>
  );
}
