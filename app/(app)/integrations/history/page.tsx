"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { History, RotateCcw } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { num } from "@/lib/format";
import { useHub, useHubMutation, type IntegrationView, type JobView, type LogView } from "@/lib/integrations/client";
import { Badge, Button, Card, Drawer, EmptyState, ErrorState, FilterSelect, PageHead, Skeleton } from "@/components/ui";
import { JobProgress, JobStatusBadge, when } from "@/components/integrations/common";

const iso = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);

function HistoryPage() {
  const params = useSearchParams(); const router = useRouter(); const { session } = useAuth();
  const [site, setSite] = useState(""); const [status, setStatus] = useState(""); const [range, setRange] = useState("7");
  const list = useHub<IntegrationView[]>("/integrations");
  const q = new URLSearchParams({ ...(site ? { integrationId: site } : {}), ...(status ? { status } : {}), ...(range !== "all" ? { from: iso(Number(range) - 1) } : {}) }).toString();
  const jobs = useHub<JobView[]>(`/jobs?${q}`, { poll: 4000 });
  const sel = params.get("job");
  const { run } = useHubMutation();
  const canRetry = ["admin", "ops"].includes(session?.user.role ?? "");
  const retry = async (j: JobView) => { const r = await run<JobView>("POST", `/jobs/${j.id}/retry`, undefined, "Retry queued"); if (r.ok) jobs.retry(); };

  return <>
    <PageHead title="Sync History" sub="Every import: initial, scheduled, manual, webhook-triggered, API push and bulk. Failed jobs retry automatically with backoff, and you can retry them by hand." />
    <Card pad={false}>
      <div className="toolbar">
        <FilterSelect label="Website" value={site} onChange={setSite} options={[{ value: "", label: "All websites" }, ...(list.data ?? []).map(i => ({ value: i.id, label: i.name }))]} />
        <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "", label: "Any status" }, ...["queued", "running", "succeeded", "partial", "failed", "cancelled"].map(s => ({ value: s, label: s }))]} />
        <FilterSelect label="Period" value={range} onChange={setRange} options={[{ value: "1", label: "Today" }, { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "all", label: "All time" }]} />
      </div>
      {jobs.error ? <ErrorState error={jobs.error} onRetry={jobs.retry} /> : jobs.loading && !jobs.data ? <div style={{ padding: 16 }}><Skeleton h={220} /></div> : !jobs.data?.length ?
        <EmptyState icon={<History size={22} />} title="No syncs in this period" body="Sync jobs appear here as soon as a connected website imports orders." /> :
        <div className="table-scroll"><table className="dt"><thead><tr><th>Started</th><th>Website</th><th>Type</th><th>Status</th><th>Progress</th><th className="num">New</th><th className="num">Updated</th><th className="num hide-sm">Unchanged</th><th className="num">Failed</th><th></th></tr></thead>
          <tbody>{jobs.data.map(j => <tr key={j.id} className="clickable" onClick={() => router.push(`/integrations/history?job=${j.id}`, { scroll: false })}>
            <td>{when(j.createdAt)}</td><td>{j.integrationName}</td><td>{j.kind}<div className="sub">{j.triggeredBy}</div></td><td><JobStatusBadge s={j.status} />{j.attempts > 1 && <div className="sub">attempt {j.attempts}/{j.maxAttempts}</div>}</td>
            <td style={{ minWidth: 120 }}>{j.status === "running" || j.status === "queued" ? <JobProgress j={j} /> : j.progressTotal ? `${num(j.progressDone)} / ${num(j.progressTotal)}` : num(j.progressDone)}</td>
            <td className="num">{num(j.imported)}</td><td className="num">{num(j.updated)}</td><td className="num hide-sm">{num(j.skipped)}</td><td className={`num ${j.failed ? "neg" : ""}`}>{num(j.failed)}</td>
            <td onClick={e => e.stopPropagation()}>{canRetry && ["failed", "partial", "cancelled"].includes(j.status) && <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={() => retry(j)}>Retry</Button>}</td></tr>)}</tbody></table></div>}
    </Card>
    {sel && <JobDrawer id={sel} canRetry={canRetry} onRetry={retry} onClose={() => router.push("/integrations/history", { scroll: false })} jobs={jobs.data ?? []} />}
  </>;
}

function JobDrawer({ id, jobs, canRetry, onRetry, onClose }: { id: string; jobs: JobView[]; canRetry: boolean; onRetry: (j: JobView) => void; onClose: () => void }) {
  const j = jobs.find(x => x.id === id);
  const logs = useHub<LogView[]>(`/logs?jobId=${id}`, { poll: j && ["queued", "running"].includes(j.status) ? 3000 : false });
  return <Drawer title="Sync details" sub={j ? <><JobStatusBadge s={j.status} /> <span className="muted">{j.integrationName} · {j.kind}</span></> : undefined} onClose={onClose}
    footer={j && canRetry && ["failed", "partial", "cancelled"].includes(j.status) ? <Button variant="primary" icon={<RotateCcw size={14} />} onClick={() => onRetry(j)}>Retry this sync</Button> : undefined}>
    {!j ? <p className="muted">This job isn't in the current filter. Widen the period to see it.</p> : <>
      {["queued", "running"].includes(j.status) && <div style={{ marginBottom: 14 }}><JobProgress j={j} /></div>}
      <dl className="dl">
        <dt>Created</dt><dd>{when(j.createdAt)}</dd><dt>Started</dt><dd>{when(j.startedAt)}</dd><dt>Finished</dt><dd>{when(j.finishedAt)}</dd>
        <dt>Triggered by</dt><dd>{j.triggeredBy ?? "—"}</dd><dt>Attempts</dt><dd>{j.attempts} of {j.maxAttempts}{j.status === "queued" && j.attempts > 0 ? ` · next try ${when(j.runAfter)}` : ""}</dd>
        <dt>Processed</dt><dd>{num(j.progressDone)}{j.progressTotal ? ` of ${num(j.progressTotal)}` : ""}</dd>
        <dt>Result</dt><dd>{j.imported} new · {j.updated} updated · {j.skipped} unchanged (duplicates/no change) · <span className={j.failed ? "neg" : ""}>{j.failed} failed</span></dd>
      </dl>
      {j.error && <div className="alert err" style={{ marginTop: 12 }}><span>{j.error}</span></div>}
      <div className="section-t">Log</div>
      {logs.error ? <ErrorState error={logs.error} onRetry={logs.retry} /> : !logs.data ? <Skeleton h={120} /> : !logs.data.length ? <p className="muted">No log entries for this job.</p> :
        <ul className="ih-log">{logs.data.map(l => <li key={l.id} className={l.level}><Badge tone={l.level === "error" ? "neg" : l.level === "warn" ? "warn" : ""}>{l.level}</Badge><span>{l.message}</span><time className="faint">{when(l.createdAt)}</time></li>)}</ul>}
    </>}
  </Drawer>;
}

export default function Page() { return <Suspense><HistoryPage /></Suspense>; }
