"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Activity, AlertTriangle, ArrowRight, Boxes, CheckCircle2, Clock, Gauge, Plug, PlugZap, RotateCcw, Webhook, XCircle } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { num } from "@/lib/format";
import { useHub, useHubMutation, type EventView, type IntegrationView, type JobView, type LogView } from "@/lib/integrations/client";
import { ColumnChart } from "@/components/charts";
import { Badge, Button, Card, EmptyState, ErrorState, FilterSelect, Kpi, KpiSkeletons, PageHead, Skeleton } from "@/components/ui";
import { ago, ConnectionCard, JobProgress, when } from "@/components/integrations/common";

interface Dash {
  kpis: { connected: number; total: number; needsAttention: number; importedOrders: number; updatedOrders: number; successfulSyncs: number; failedSyncs: number; pendingJobs: number; apiCalls: number; apiErrors: number; webhooksIn: number; webhooksFailed: number; lastSyncAt: string | null };
  daily: { label: string; succeeded: number; failed: number; orders: number }[];
  integrations: IntegrationView[]; recentEvents: EventView[]; recentErrors: LogView[]; activeJobs: JobView[];
}
const iso = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);

export default function IntegrationDashboard() {
  const { session } = useAuth(); const role = session?.user.role;
  const [site, setSite] = useState(""); const [status, setStatus] = useState(""); const [range, setRange] = useState("30");
  const qs = new URLSearchParams({ ...(site ? { integrationId: site } : {}), ...(range !== "all" ? { from: iso(Number(range) - 1) } : {}) }).toString();
  const { data, error, loading, retry } = useHub<Dash>(`?${qs}`, { poll: 5000 });
  const all = useHub<IntegrationView[]>("/integrations");
  const { run } = useHubMutation();
  const cards = useMemo(() => (data?.integrations ?? []).filter(i => (!status || i.status === status) && i.status !== "disconnected"), [data, status]);
  const k = data?.kpis;

  return (
    <>
      <PageHead title="Integration Dashboard" sub="Your connected stores and websites: what synced, what failed, and what's running now."
        actions={role === "admin" && <Link href="/integrations/connect" className="btn primary"><PlugZap size={16} />Connect website</Link>} />
      <Card pad={false}><div className="toolbar">
        <FilterSelect label="Website" value={site} onChange={setSite} options={[{ value: "", label: "All websites" }, ...(all.data ?? []).map(i => ({ value: i.id, label: i.name + (i.status === "disconnected" ? " (disconnected)" : "") }))]} />
        <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "", label: "Any status" }, { value: "connected", label: "Connected" }, { value: "pending", label: "Waiting for first request" }, { value: "error", label: "Error" }, { value: "requires_setup", label: "Requires setup" }]} />
        <FilterSelect label="Period" value={range} onChange={setRange} options={[{ value: "1", label: "Today" }, { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }, { value: "all", label: "All time" }]} />
        {data && <span className="faint" style={{ fontSize: 12.5, marginLeft: "auto" }}>Live · refreshes every 5 s</span>}
      </div></Card>
      <div style={{ height: 16 }} />
      {error ? <Card><ErrorState error={error} onRetry={retry} /></Card> : <>
        <div className="grid k4" style={{ marginBottom: 16 }}>
          {loading && !data ? <KpiSkeletons n={8} /> : k && <>
            <Kpi label="Connected websites" value={`${k.connected} / ${k.total}`} sub={k.needsAttention ? `${k.needsAttention} need attention` : "All healthy"} icon={<Plug size={16} />} hl />
            <Kpi label="Imported orders" value={num(k.importedOrders)} sub={`${num(k.updatedOrders)} updated since import`} icon={<Boxes size={16} />} />
            <Kpi label="Successful syncs" value={num(k.successfulSyncs)} sub={`Last: ${ago(k.lastSyncAt)}`} icon={<CheckCircle2 size={16} />} tone="pos" />
            <Kpi label="Failed syncs" value={num(k.failedSyncs)} sub="Retry from Sync History" icon={<XCircle size={16} />} tone={k.failedSyncs ? "neg" : undefined} />
            <Kpi label="Pending jobs" value={num(k.pendingJobs)} sub="Queued or running" icon={<Clock size={16} />} />
            <Kpi label="Webhook events" value={num(k.webhooksIn)} sub={`${k.webhooksFailed} failed`} icon={<Webhook size={16} />} tone={k.webhooksFailed ? "neg" : undefined} />
            <Kpi label="API requests" value={num(k.apiCalls)} sub={`${num(k.apiErrors)} returned an error`} icon={<Gauge size={16} />} />
            <Kpi label="Last successful sync" value={ago(k.lastSyncAt)} sub={k.lastSyncAt ? when(k.lastSyncAt) : "No sync yet"} icon={<Activity size={16} />} />
          </>}
        </div>

        {data && !data.integrations.length ? <Card><EmptyState icon={<Plug size={22} />} title="No websites connected yet"
          body="Connect Shopify, WooCommerce or your own website. Orders then sync into MarginX automatically and enter COD reconciliation. Nothing shows as connected until a real request has been verified."
          action={role === "admin" ? <Link href="/integrations/connect" className="btn primary"><PlugZap size={16} />Connect your first website</Link> : <span className="muted">Ask an Admin to connect a website.</span>} /></Card> : <>
          {!!data?.activeJobs.length && <Card title="Running now" sub="Live progress of queued and running syncs" className="ih-mb">
            <div style={{ display: "grid", gap: 12 }}>{data.activeJobs.map(j => <div key={j.id} className="ih-jobrow">
              <div><b>{j.integrationName}</b> <span className="faint">· {j.kind} · attempt {Math.max(1, j.attempts)}/{j.maxAttempts}</span></div>
              <JobProgress j={j} />
              <span className="muted" style={{ fontSize: 12.5 }}>{j.progressTotal ? `${num(j.progressDone)} / ${num(j.progressTotal)}` : `${num(j.progressDone)} processed`} · {j.imported} new · {j.updated} updated · {j.skipped} unchanged{j.failed ? ` · ${j.failed} failed` : ""}</span>
            </div>)}</div>
          </Card>}

          <div className="ih-cards ih-mb">{loading && !data ? [0, 1, 2].map(x => <Skeleton key={x} h={230} />) : cards.map(i => <ConnectionCard key={i.id} i={i} onChanged={retry} />)}
            {data && !cards.length && <p className="muted">No websites match this filter.</p>}</div>

          <div className="grid two ih-mb">
            <Card title="Sync activity" sub="Sync jobs per day, last 14 days">{!data ? <Skeleton h={220} /> : <ColumnChart data={data.daily} series={[{ key: "succeeded", label: "Succeeded", color: "var(--c1)" }, { key: "failed", label: "Failed", color: "var(--neg)" }]} format={n => num(Math.round(n))} height={220} />}</Card>
            <Card title="Orders imported" sub="New orders per day, last 14 days">{!data ? <Skeleton h={220} /> : <ColumnChart data={data.daily} series={[{ key: "orders", label: "Orders", color: "var(--c2)" }]} format={n => num(Math.round(n))} height={220} />}</Card>
          </div>

          <div className="grid two">
            <Card title="Recent webhook events" pad={false} actions={<Link className="btn ghost sm" href="/integrations/webhooks">All events <ArrowRight size={14} /></Link>}>
              {!data ? <div style={{ padding: 16 }}><Skeleton h={160} /></div> : data.recentEvents.length ? <ul className="ih-list">{data.recentEvents.map(e => <li key={e.id}>
                <Badge tone={e.status === "failed" ? "neg" : e.status === "processed" || e.status === "delivered" ? "pos" : "info"} dot>{e.status}</Badge>
                <span className="ih-list-main"><b>{e.topic}</b> <span className="faint">· {e.direction === "in" ? "from" : "to"} {e.integrationName}</span></span>
                {e.status === "failed" && ["admin", "ops"].includes(role ?? "") && <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={async () => { const r = await run("POST", `/events/${e.id}/retry`, undefined, "Event re-queued"); if (r.ok) retry(); }}>Retry</Button>}
                <span className="faint ih-when">{ago(e.receivedAt)}</span></li>)}</ul>
                : <EmptyState icon={<Webhook size={20} />} title="No webhook events yet" body="Events appear when a connected platform notifies MarginX of an order change." />}
            </Card>
            <Card title="Errors" sub="Latest error messages" pad={false} actions={<Link className="btn ghost sm" href="/integrations/history">Sync history <ArrowRight size={14} /></Link>}>
              {!data ? <div style={{ padding: 16 }}><Skeleton h={160} /></div> : data.recentErrors.length ? <ul className="ih-list">{data.recentErrors.map(l => <li key={l.id}>
                <AlertTriangle size={15} className="neg" style={{ flex: "none" }} />
                <span className="ih-list-main"><b>{l.integrationName}</b> <span className="muted">· {l.message}</span></span>
                {l.jobId && <Link className="btn ghost sm" href={`/integrations/history?job=${l.jobId}`}>Open</Link>}
                <span className="faint ih-when">{ago(l.createdAt)}</span></li>)}</ul>
                : <EmptyState icon={<CheckCircle2 size={20} />} title="No errors" body="Nothing has failed in this period." />}
            </Card>
          </div>
        </>}
      </>}
    </>
  );
}
