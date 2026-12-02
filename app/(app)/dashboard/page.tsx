"use client";
import Link from "next/link";
import { AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, CheckCircle2, Clock, FileUp, GitCompareArrows, Lock } from "lucide-react";
import { rangeQuery, useApi, useApp, RANGE_LABEL } from "@/lib/app-state";
import { date, dateTime, num, pct, pkr, TYPE_LABEL } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { Card, DemoNote, EmptyState, ErrorState, Skeleton, StatusBadge, TableSkeleton } from "@/components/ui";
import { AreaChart, Sparkline } from "@/components/charts-pro";
import "./dashboard.css";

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
const STATUS_COLORS: Record<string, string> = { Delivered: "var(--pos)", "In Transit": "var(--c1)", Pending: "var(--c5)", Returned: "var(--warn)", Cancelled: "var(--neg)" };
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
  return <span className={`dx-trend ${good ? "up" : "down"}`} title="Last 4 complete weeks vs the 4 before">{v >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}{Math.abs(v).toFixed(1)}%</span>;
}

/** One step of the money flow: Expected → Deductions → Received → Gap → Net profit. */
function FlowStep({ label, value, sub, tone, spark, t, op }: { label: string; value: React.ReactNode; sub: React.ReactNode; tone?: "pos" | "neg"; spark?: number[]; t?: React.ReactNode; op?: string }) {
  return (
    <div className="dx-step">
      {op && <span className="dx-op" aria-hidden>{op}</span>}
      <div className="dx-step-l">{label}{t}</div>
      <div className={`dx-step-v ${tone ?? ""}`}>{value}</div>
      <div className="dx-step-s">{sub}</div>
      {spark && spark.length > 1 && <div className="dx-step-spark"><Sparkline values={spark} height={28} color={tone === "neg" ? "var(--neg)" : tone === "pos" ? "var(--pos)" : "var(--c1)"} /></div>}
    </div>
  );
}

export default function Dashboard() {
  const { range } = useApp(); const { session } = useAuth();
  const { data, error, loading, retry } = useApi<Summary>(`/dashboard/summary?${rangeQuery(range)}`);
  const showMoney = can(session?.user.role, "report:margin");
  const k = data?.kpis; const ready = !loading && !!data && !!k;
  const w = data?.weekly ?? [];
  const exp = w.map(x => x.expected), rec = w.map(x => x.received), gapS = w.map(x => Math.max(0, x.expected - x.received));
  const collect = k && k.expectedCod ? k.receivedCod / k.expectedCod * 100 : 0;
  const exceptions = (data?.recon ?? []).filter(r => !["MATCHED", "PENDING"].includes(r.type)).sort((a, b) => b.count - a.count);
  const exCount = exceptions.reduce((s, r) => s + r.count, 0);
  const matched = data?.recon.find(r => r.type === "MATCHED")?.count ?? 0, pending = data?.recon.find(r => r.type === "PENDING")?.count ?? 0;
  const reconTotal = Math.max(1, matched + pending + exCount);
  const atRisk = (data?.courierPerf ?? []).reduce((s, c) => s + c.leak, 0);
  const high = (data?.highlights ?? []).filter(h => h.severity === "High").length;
  const hour = new Date().getHours(); const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const maxLeak = Math.max(1, ...(data?.courierPerf ?? []).map(c => c.leak));
  const unsettled = k ? Math.max(0, k.expectedCod - k.receivedCod - k.deductions) : 0;

  if (error) return <div className="card"><ErrorState error={error} onRetry={retry} /></div>;
  return (
    <div className="dx">
      {/* ---------- Header ---------- */}
      <header className="dx-head">
        <div>
          <h1>{greet}, {session?.user.name.split(" ")[0]}</h1>
          <p><span className="dx-live" aria-hidden />{RANGE_LABEL[range]} · data as of 30 Nov 2026 · last reconciliation {data ? dateTime(data.lastRunAt) : "—"}</p>
        </div>
        <div className="dx-actions">
          {can(session?.user.role, "import") && <Link href="/settlements" className="btn"><FileUp size={16} />Import settlement</Link>}
          <Link href="/reconciliation" className="btn primary"><GitCompareArrows size={16} />Review reconciliation</Link>
        </div>
      </header>

      <DemoNote />

      {high > 0 && <div className="dx-alert" role="status"><span className="dx-alert-ic"><AlertTriangle size={16} /></span>
        <div><b>{high} high-severity variance{high > 1 ? "s" : ""} need attention</b><span>Review them before the period is closed.</span></div>
        <Link href="/discrepancies" className="btn sm">Review now <ArrowRight size={14} /></Link></div>}

      {/* ---------- Money flow ---------- */}
      <section className="card dx-flow" aria-label="COD money flow">
        {!ready ? <div className="dx-flow-skel">{[0, 1, 2, 3, 4].map(i => <div key={i}><Skeleton h={12} w="60%" /><Skeleton h={26} w="80%" style={{ marginTop: 10 }} /><Skeleton h={10} w="70%" style={{ marginTop: 8 }} /></div>)}</div> : <>
          <div className="dx-steps">
            <FlowStep label="Expected COD" value={pkr(k!.expectedCod, { compact: true })} sub={`${num(k!.delivered)} delivered orders`} spark={exp} t={<Trend v={trend(exp)} />} />
            <FlowStep op="−" label="Courier deductions" value={pkr(k!.deductions, { compact: true })} sub={k!.expectedCod ? `${pct(k!.deductions / k!.expectedCod * 100)} of expected` : "Fees, tax, other"} />
            <FlowStep op="=" label="COD received" value={pkr(k!.receivedCod, { compact: true })} sub={`${pct(collect)} collected & settled`} spark={rec} t={<Trend v={trend(rec)} />} tone="pos" />
            <FlowStep label="At risk" value={pkr(atRisk, { compact: true })} sub={`${exCount} open exceptions`} spark={gapS} tone="neg" t={<Trend v={trend(gapS)} invert />} />
            <FlowStep label="Net profit" value={showMoney ? pkr(k!.netProfit, { compact: true }) : <span className="dx-locked"><Lock size={16} />Restricted</span>}
              sub={showMoney ? <>{pct(k!.marginPct)} margin · expenses {pkr(k!.expenses, { compact: true })}</> : "Finance roles only"} tone={showMoney ? (k!.netProfit >= 0 ? "pos" : "neg") : undefined} />
          </div>
          <div className="dx-collect">
            <div className="dx-collect-top"><span>Collection progress</span><b>{pct(collect)}</b></div>
            <div className="dx-collect-bar" role="img" aria-label={`Received ${pct(collect)}, deductions, and not yet settled`}>
              <i className="rec" style={{ width: `${k!.expectedCod ? k!.receivedCod / k!.expectedCod * 100 : 0}%` }} />
              <i className="ded" style={{ width: `${k!.expectedCod ? k!.deductions / k!.expectedCod * 100 : 0}%` }} />
              <i className="un" style={{ width: `${k!.expectedCod ? unsettled / k!.expectedCod * 100 : 0}%` }} />
            </div>
            <div className="dx-legend"><span><i className="rec" />Received {pkr(k!.receivedCod, { compact: true })}</span><span><i className="ded" />Deductions {pkr(k!.deductions, { compact: true })}</span><span><i className="un" />Not yet settled {pkr(unsettled, { compact: true })}</span></div>
          </div>
        </>}
      </section>

      {/* ---------- Cash flow + reconciliation ---------- */}
      <div className="dx-grid dx-2-1">
        <Card title="Cash flow" sub="Expected vs received remittance, by week"
          actions={<div className="legend"><span><i style={{ background: "var(--c1)" }} />Expected</span><span><i style={{ background: "var(--c2)" }} />Received</span></div>}>
          {!ready ? <Skeleton h={260} /> : w.length ? <AreaChart data={w} series={[{ key: "expected", label: "Expected", color: "var(--c1)" }, { key: "received", label: "Received", color: "var(--c2)" }]} />
            : <EmptyState title="No weekly data" body="No delivered orders fall in this date range." />}
        </Card>
        <Card title="Reconciliation" sub="Settled orders checked against rate cards" actions={<Link href="/reconciliation" className="btn sm ghost">Open <ArrowRight size={14} /></Link>}>
          {!ready ? <Skeleton h={240} /> : <div className="dx-recon">
            <div className="dx-recon-big"><b>{pct(matched / reconTotal * 100)}</b><span>matched cleanly</span></div>
            <div className="dx-seg" role="img" aria-label={`${matched} matched, ${pending} pending, ${exCount} exceptions`}>
              <i style={{ flex: matched, background: "var(--pos)" }} /><i style={{ flex: pending, background: "var(--c5)" }} /><i style={{ flex: exCount, background: "var(--neg)" }} />
            </div>
            <div className="dx-legend"><span><i style={{ background: "var(--pos)" }} />Matched {num(matched)}</span><span><i style={{ background: "var(--c5)" }} />Pending {num(pending)}</span><span><i style={{ background: "var(--neg)" }} />Exceptions {num(exCount)}</span></div>
            {exceptions.length > 0 && <ul className="dx-exlist">{exceptions.slice(0, 5).map(r => <li key={r.type}><span>{TYPE_LABEL[r.type]}</span><b>{r.count}</b></li>)}</ul>}
          </div>}
        </Card>
      </div>

      {/* ---------- Orders + couriers ---------- */}
      <div className="dx-grid dx-1-2">
        <Card title="Orders" sub={k ? `${num(k.totalOrders)} orders in range` : " "} actions={<Link href="/orders" className="btn sm ghost">All <ArrowRight size={14} /></Link>}>
          {!ready ? <Skeleton h={220} /> : <div className="dx-orders">
            <div className="dx-orders-total"><b>{num(k!.totalOrders)}</b><span>total</span></div>
            {data!.statusBreakdown.filter(s => s.value > 0).sort((a, b) => b.value - a.value).map(s => <div key={s.label} className="dx-orow">
              <div className="dx-orow-top"><span><i style={{ background: STATUS_COLORS[s.label] }} />{s.label}</span><b>{num(s.value)}<em>{pct(s.value / Math.max(1, k!.totalOrders) * 100)}</em></b></div>
              <div className="dx-track"><i style={{ width: `${s.value / Math.max(1, k!.totalOrders) * 100}%`, background: STATUS_COLORS[s.label] }} /></div>
            </div>)}
          </div>}
        </Card>
        <Card title="Courier scorecard" sub="Return rate and unrecovered leak per courier" pad={false} actions={<Link href="/couriers" className="btn sm ghost">Couriers <ArrowRight size={14} /></Link>}>
          {!ready ? <div style={{ padding: 16 }}><TableSkeleton rows={3} cols={4} /></div> : <div className="table-scroll"><table className="dt dx-table">
            <thead><tr><th>Courier</th><th className="num">Shipments</th><th>Return rate</th><th className="num hide-sm">Exceptions</th><th>Unrecovered leak</th></tr></thead>
            <tbody>{data!.courierPerf.map(c => <tr key={c.id}>
              <td><div className="dx-courier"><span className="dx-cav">{c.name.split(" ").map(s => s[0]).join("").slice(0, 2)}</span><b>{c.name}</b></div></td>
              <td className="num">{num(c.shipments)}</td>
              <td><div className="dx-cell-bar"><span className={c.rtoPct > 20 ? "neg" : ""}>{pct(c.rtoPct)}</span><div className="dx-track sm"><i style={{ width: `${Math.min(100, c.rtoPct * 2.5)}%`, background: c.rtoPct > 20 ? "var(--neg)" : "var(--warn)" }} /></div></div></td>
              <td className="num hide-sm">{c.exceptions}</td>
              <td><div className="dx-cell-bar"><span className={c.leak ? "neg" : "faint"}>{c.leak ? pkr(c.leak, { compact: true }) : "—"}</span><div className="dx-track sm"><i style={{ width: `${c.leak / maxLeak * 100}%`, background: "var(--neg)" }} /></div></div></td>
            </tr>)}</tbody>
          </table></div>}
        </Card>
      </div>

      {/* ---------- Highlights + settlements ---------- */}
      <div className="dx-grid dx-1-1">
        <Card title="Largest open variances" sub="Ranked by amount" pad={false} actions={<Link href="/discrepancies" className="btn sm ghost">View all <ArrowRight size={14} /></Link>}>
          {!ready ? <div style={{ padding: 16 }}><TableSkeleton rows={5} cols={3} /></div> : data!.highlights.length ? <ul className="dx-list">
            {data!.highlights.map(h => <li key={h.id}><Link href={`/discrepancies?id=${h.id}`} className="dx-li" style={{ ["--sev" as string]: SEV_COLOR[h.severity] ?? "var(--faint)" }}>
              <span className="dx-sev" aria-label={`${h.severity} severity`} />
              <div className="dx-li-main"><div><b>{h.orderNo}</b><StatusBadge s={h.type} label={TYPE_LABEL[h.type]} /></div><span>{h.explanation}</span></div>
              <b className="dx-li-amt neg">{pkr(h.variance)}</b>
            </Link></li>)}
          </ul> : <EmptyState icon={<CheckCircle2 size={22} />} title="No open discrepancies" body="Every settled order in this period matches the rate card." />}
        </Card>
        <Card title="Recent settlements" sub="Latest courier remittance batches" pad={false} actions={<Link href="/settlements" className="btn sm ghost">All <ArrowRight size={14} /></Link>}>
          {!ready ? <div style={{ padding: 16 }}><TableSkeleton rows={5} cols={3} /></div> : data!.recent.length ? <ul className="dx-list">
            {data!.recent.map(r => <li key={r.id}><Link href={`/settlements?id=${r.id}`} className="dx-li">
              <span className="dx-li-ic"><Clock size={15} /></span>
              <div className="dx-li-main"><div><b className="mono">{r.ref}</b></div><span>{r.courier} · {date(r.date)}</span></div>
              <div className="dx-li-end"><b>{pkr(r.received, { compact: true })}</b><StatusBadge s={r.status} /></div>
            </Link></li>)}
          </ul> : <EmptyState title="No settlements yet" body="Upload a courier settlement file to start reconciling." />}
        </Card>
      </div>
    </div>
  );
}
