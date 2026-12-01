"use client";
import Link from "next/link";
import { AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, Banknote, Boxes, CheckCircle2, Clock, FileUp, GitCompareArrows, HandCoins, Lock, Receipt, Scissors, ShieldAlert, Sparkles, Truck, Undo2 } from "lucide-react";
import { rangeQuery, useApi, useApp, RANGE_LABEL } from "@/lib/app-state";
import { date, dateTime, num, pct, pkr, TYPE_LABEL } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { Card, DemoNote, EmptyState, ErrorState, Skeleton, StatusBadge, TableSkeleton } from "@/components/ui";
import { Donut, HBars } from "@/components/charts";
import { AreaChart, RadialGauge, Sparkline, StackBar } from "@/components/charts-pro";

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
const SEV_COLOR: Record<string, string> = { High: "var(--neg)", Medium: "var(--warn)", Low: "var(--info)" };

/** % change of the last 4 complete weeks vs the 4 before. The newest week is excluded: its settlements are still arriving. */
function trend(vals: number[]) {
  const v = vals.slice(0, -1);
  const a = v.slice(-4).reduce((s, x) => s + x, 0), b = v.slice(-8, -4).reduce((s, x) => s + x, 0);
  const t = b ? (a - b) / b * 100 : null;
  return t !== null && Math.abs(t) <= 100 ? t : null;
}
function Trend({ v, invert }: { v: number | null; invert?: boolean }) {
  if (v === null || !isFinite(v)) return null;
  const good = invert ? v < 0 : v >= 0;
  return <span className={`trend ${good ? "up" : "down"}`}>{v >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{Math.abs(v).toFixed(1)}%</span>;
}

function MoneyCard({ icon, label, value, sub, spark, color, t, invert }: { icon: React.ReactNode; label: string; value: string; sub: string; spark?: number[]; color: string; t?: number | null; invert?: boolean }) {
  return (
    <div className="card mcard" style={{ ["--mc" as string]: color }}>
      <div className="mcard-top"><span className="mcard-ic">{icon}</span><span className="mcard-l">{label}</span>{t !== undefined && <Trend v={t} invert={invert} />}</div>
      <div className="mcard-v">{value}</div>
      <div className="mcard-s">{sub}</div>
      {spark && spark.length > 1 && <div className="mcard-spark"><Sparkline values={spark} color={color} /></div>}
    </div>
  );
}

function OrderStat({ icon, label, value, part, of, tone }: { icon: React.ReactNode; label: string; value: number; part?: number; of?: number; tone: string }) {
  const p = of ? Math.round((part ?? value) / of * 100) : 100;
  return (
    <div className="ostat">
      <span className="ostat-ic" style={{ color: tone, background: `color-mix(in srgb, ${tone} 14%, transparent)` }}>{icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="ostat-top"><span>{label}</span><b>{num(value)}</b></div>
        <div className="ostat-bar"><i style={{ width: `${p}%`, background: tone }} /></div>
        <div className="ostat-sub">{of ? `${p}% of ${num(of)}` : "All orders in range"}</div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { range } = useApp(); const { session } = useAuth();
  const { data, error, loading, retry } = useApi<Summary>(`/dashboard/summary?${rangeQuery(range)}`);
  const showMoney = can(session?.user.role, "report:margin");
  const k = data?.kpis; const ready = !loading && !!data && !!k;
  const w = data?.weekly ?? [];
  const exp = w.map(x => x.expected), rec = w.map(x => x.received), gap = w.map(x => Math.max(0, x.expected - x.received));
  const collect = k && k.expectedCod ? k.receivedCod / k.expectedCod * 100 : 0;
  const exceptions = (data?.recon ?? []).filter(r => !["MATCHED", "PENDING"].includes(r.type));
  const exCount = exceptions.reduce((s, r) => s + r.count, 0);
  const matched = data?.recon.find(r => r.type === "MATCHED")?.count ?? 0, pending = data?.recon.find(r => r.type === "PENDING")?.count ?? 0;
  const atRisk = (data?.courierPerf ?? []).reduce((s, c) => s + c.leak, 0);
  const high = (data?.highlights ?? []).filter(h => h.severity === "High").length;
  const hour = new Date().getHours(); const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const maxLeak = Math.max(1, ...(data?.courierPerf ?? []).map(c => c.leak));

  return (
    <>
      {error ? <div className="card"><ErrorState error={error} onRetry={retry} /></div> : <div className="dash">
        {/* ---------- Hero ---------- */}
        <section className="dash-hero">
          <div className="dash-hero-main">
            <div className="dash-eyebrow"><Sparkles size={14} />{RANGE_LABEL[range]} · data as of 30 Nov 2026</div>
            <h1>{greet}, {session?.user.name.split(" ")[0]}</h1>
            <p>Here is where your COD money stands across couriers, settlements and margins.</p>
            <div className="dash-hero-figs">
              <div><span>Net profit</span>{ready ? <b className={showMoney ? (k!.netProfit >= 0 ? "pos" : "neg") : ""}>{showMoney ? pkr(k!.netProfit, { compact: true }) : <><Lock size={18} /> Restricted</>}</b> : <Skeleton h={30} w={150} />}
                {ready && showMoney && <em className={k!.marginPct >= 0 ? "chip pos" : "chip neg"}>{pct(k!.marginPct)} margin</em>}</div>
              <div><span>Amount at risk</span>{ready ? <b className="neg">{pkr(atRisk, { compact: true })}</b> : <Skeleton h={30} w={120} />}<em className="chip">{exCount} open exceptions</em></div>
            </div>
            <div className="dash-actions">
              <Link href="/reconciliation" className="btn primary"><GitCompareArrows size={16} />Review reconciliation</Link>
              {can(session?.user.role, "import") && <Link href="/settlements" className="btn"><FileUp size={16} />Import settlement</Link>}
              <Link href="/discrepancies" className="btn ghost">Discrepancies <ArrowRight size={15} /></Link>
            </div>
          </div>
          <div className="dash-hero-side">
            {ready ? <RadialGauge value={collect} label="COD collected" sub={`${pkr(k!.receivedCod, { compact: true })} of ${pkr(k!.expectedCod, { compact: true })}`} color="#22c3ee" /> : <Skeleton h={150} w={190} />}
            <div className="dash-mini">
              <div><Clock size={14} /><span>Last reconciliation</span><b>{data ? dateTime(data.lastRunAt) : "—"}</b></div>
              <div><ShieldAlert size={14} /><span>High-severity open</span><b className={high ? "neg" : ""}>{high}</b></div>
            </div>
          </div>
        </section>

        <DemoNote />

        {high > 0 && <div className="dash-alert"><AlertTriangle size={18} /><div><b>{high} high-severity variance{high > 1 ? "s" : ""} need attention.</b> Review them before the period is closed.</div><Link href="/discrepancies" className="btn sm">Review now</Link></div>}

        {/* ---------- Money KPIs ---------- */}
        <div className="grid k4">
          {!ready ? [0, 1, 2, 3].map(i => <div key={i} className="card mcard"><Skeleton h={14} w="50%" /><Skeleton h={28} w="70%" style={{ marginTop: 14 }} /><Skeleton h={40} style={{ marginTop: 14 }} /></div>) : <>
            <MoneyCard icon={<Banknote size={17} />} label="Expected COD" value={pkr(k!.expectedCod, { compact: true })} sub="Delivered orders" spark={exp} color="var(--c1)" t={trend(exp)} />
            <MoneyCard icon={<HandCoins size={17} />} label="COD received" value={pkr(k!.receivedCod, { compact: true })} sub={`${pct(collect)} collected & settled`} spark={rec} color="var(--c2)" t={trend(rec)} />
            <MoneyCard icon={<Scissors size={17} />} label="Courier deductions" value={pkr(k!.deductions, { compact: true })} sub={k!.expectedCod ? `${pct(k!.deductions / k!.expectedCod * 100)} of expected COD` : "Delivery, COD fee, tax, other"} color="var(--c3)" />
            <MoneyCard icon={<Receipt size={17} />} label="Expenses" value={showMoney ? pkr(k!.expenses, { compact: true }) : "Restricted"} sub={showMoney ? "Packaging, ops, damage" : "Finance roles only"} color="var(--c4)" />
          </>}
        </div>

        {/* ---------- Orders strip ---------- */}
        <div className="card ostrip">
          {!ready ? <Skeleton h={56} /> : <>
            <OrderStat icon={<Boxes size={18} />} label="Total orders" value={k!.totalOrders} tone="var(--c1)" />
            <OrderStat icon={<CheckCircle2 size={18} />} label="Delivered" value={k!.delivered} of={k!.totalOrders} tone="var(--pos)" />
            <OrderStat icon={<Truck size={18} />} label="Pending / in transit" value={k!.pending} of={k!.totalOrders} tone="var(--info)" />
            <OrderStat icon={<Undo2 size={18} />} label="Returned (RTO)" value={k!.returned} of={k!.delivered + k!.returned} tone="var(--neg)" />
          </>}
        </div>

        {/* ---------- Cash flow + status ---------- */}
        <div className="grid two">
          <Card title="Cash flow" sub="Expected vs received remittance, by week"
            actions={<div className="legend"><span><i style={{ background: "var(--c1)" }} />Expected</span><span><i style={{ background: "var(--c2)" }} />Received</span></div>}>
            {!ready ? <Skeleton h={260} /> : w.length ? <>
              <div className="flow-chips">
                <div><span>Expected</span><b>{pkr(exp.reduce((a, b) => a + b, 0), { compact: true })}</b></div>
                <div><span>Received</span><b>{pkr(rec.reduce((a, b) => a + b, 0), { compact: true })}</b></div>
                <div><span>Gap</span><b className="neg">{pkr(gap.reduce((a, b) => a + b, 0), { compact: true })}</b></div>
              </div>
              <AreaChart data={w} series={[{ key: "expected", label: "Expected", color: "var(--c1)" }, { key: "received", label: "Received", color: "var(--c2)" }]} />
            </> : <EmptyState title="No weekly data" body="No delivered orders fall in this date range." />}
          </Card>
          <Card title="Order status" sub={`${k ? num(k.totalOrders) : "—"} orders in range`}>
            {!ready ? <Skeleton h={170} /> : <Donut data={data!.statusBreakdown.map(s => ({ ...s, color: STATUS_COLORS[s.label] }))} center={{ value: num(k!.totalOrders), label: "orders" }} />}
          </Card>
        </div>

        {/* ---------- Couriers + reconciliation ---------- */}
        <div className="grid two">
          <Card title="Courier performance" sub="Return rate and unrecovered leak per courier" actions={<Link href="/couriers" className="btn sm ghost">Couriers <ArrowRight size={14} /></Link>}>
            {!ready ? <TableSkeleton rows={3} cols={3} /> : <div className="couriers">
              {data!.courierPerf.map(c => <div key={c.id} className="courier-row">
                <span className="courier-av">{c.name.split(" ").map(s => s[0]).join("").slice(0, 2)}</span>
                <div className="courier-main">
                  <div className="courier-top"><b>{c.name}</b><span className="muted">{c.shipments} shipments · {c.exceptions} exceptions</span></div>
                  <div className="courier-bars">
                    <div><span>RTO {pct(c.rtoPct)}</span><div className="ostat-bar"><i style={{ width: `${Math.min(100, c.rtoPct * 2.5)}%`, background: c.rtoPct > 20 ? "var(--neg)" : "var(--warn)" }} /></div></div>
                    <div><span>Leak {c.leak ? pkr(c.leak, { compact: true }) : "—"}</span><div className="ostat-bar"><i style={{ width: `${c.leak / maxLeak * 100}%`, background: "var(--c1)" }} /></div></div>
                  </div>
                </div>
              </div>)}
            </div>}
          </Card>
          <Card title="Reconciliation health" sub={data ? `Last run ${dateTime(data.lastRunAt)}` : " "}>
            {!ready ? <Skeleton h={180} /> : <>
              <StackBar parts={[{ label: "Matched", value: matched, color: "var(--pos)" }, { label: "Pending", value: pending, color: "var(--c5)" }, { label: "Exceptions", value: exCount, color: "var(--neg)" }]} />
              <div style={{ marginTop: 18 }}><HBars data={exceptions.map(r => ({ label: TYPE_LABEL[r.type], value: r.count }))} /></div>
              <Link href="/reconciliation" className="btn sm" style={{ marginTop: 14, width: "100%" }}>Open reconciliation</Link>
            </>}
          </Card>
        </div>

        {/* ---------- Highlights + settlements ---------- */}
        <div className="grid two">
          <Card title="Discrepancy highlights" sub="Largest open variances" actions={<Link href="/discrepancies" className="btn sm ghost">View all <ArrowRight size={14} /></Link>}>
            {!ready ? <TableSkeleton rows={5} cols={3} /> : data!.highlights.length ? <div className="hl-list">
              {data!.highlights.map(h => <Link key={h.id} href={`/discrepancies?id=${h.id}`} className="hl-item" style={{ ["--sev" as string]: SEV_COLOR[h.severity] ?? "var(--faint)" }}>
                <div className="hl-main"><div><b>{h.orderNo}</b> <StatusBadge s={h.type} label={TYPE_LABEL[h.type]} /></div><span className="muted">{h.explanation}</span></div>
                <div className="hl-amt"><b className="neg">{pkr(h.variance)}</b><StatusBadge s={h.severity} /></div>
              </Link>)}
            </div> : <EmptyState icon={<CheckCircle2 size={22} />} title="No open discrepancies" body="Every settled order in this period matches the rate card." />}
          </Card>
          <Card title="Recent settlements" sub="Latest courier remittance batches" actions={<Link href="/settlements" className="btn sm ghost">All <ArrowRight size={14} /></Link>}>
            {!ready ? <TableSkeleton rows={5} cols={3} /> : data!.recent.length ? <ol className="timeline">
              {data!.recent.map(r => <li key={r.id}>
                <Link href={`/settlements?id=${r.id}`}><b className="mono">{r.ref}</b><span className="muted">{r.courier} · {date(r.date)}</span></Link>
                <div className="tl-r"><b>{pkr(r.received, { compact: true })}</b><StatusBadge s={r.status} /></div>
              </li>)}
            </ol> : <EmptyState title="No settlements yet" body="Upload a courier settlement file to start reconciling." />}
          </Card>
        </div>
      </div>}
    </>
  );
}
