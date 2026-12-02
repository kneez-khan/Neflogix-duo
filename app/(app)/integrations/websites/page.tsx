"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, BookOpen, Check, Copy, Globe, KeyRound, ListTree, PlugZap, RefreshCcw, RotateCcw, ScrollText, Unplug } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { num, pkr } from "@/lib/format";
import { useHub, useHubMutation, PLATFORM_LABEL, type IntegrationView, type JobView, type LogView } from "@/lib/integrations/client";
import { Badge, Button, Card, EmptyState, ErrorState, Field, FilterSelect, PageHead, SearchInput, Skeleton, StatusBadge, Tabs } from "@/components/ui";
import { ago, ConnectionCard, DisconnectModal, IntStatusBadge, JobProgress, JobStatusBadge, PlatformMark, TestConnection, when } from "@/components/integrations/common";
import { DevGuide } from "@/components/integrations/dev-guide";
import { RotateModal } from "@/components/integrations/rotate";

function Websites() {
  const params = useSearchParams(); const id = params.get("id");
  const { session } = useAuth();
  const [show, setShow] = useState("live");
  const { data, error, loading, retry } = useHub<IntegrationView[]>(id ? null : "/integrations", { poll: 10_000 });
  if (id) return <Detail id={id} />;
  const rows = (data ?? []).filter(i => show === "all" || (show === "live" ? i.status !== "disconnected" : i.status === "disconnected"));
  return <>
    <PageHead title="Connected Websites" sub="Every store and website linked to this business."
      actions={session?.user.role === "admin" && <Link href="/integrations/connect" className="btn primary"><PlugZap size={16} />Connect website</Link>} />
    <div style={{ marginBottom: 12 }}><FilterSelect label="Show" value={show} onChange={setShow} options={[{ value: "live", label: "Active connections" }, { value: "disconnected", label: "Disconnected" }, { value: "all", label: "All" }]} /></div>
    {error ? <Card><ErrorState error={error} onRetry={retry} /></Card> : loading && !data ? <div className="ih-cards">{[0, 1, 2].map(x => <Skeleton key={x} h={230} />)}</div>
      : !rows.length ? <Card><EmptyState icon={<Globe size={22} />} title={data?.length ? "Nothing in this view" : "No websites connected"} body={data?.length ? "Change the filter." : "Connect Shopify, WooCommerce or your own website to start syncing orders."}
        action={!data?.length && session?.user.role === "admin" ? <Link className="btn primary" href="/integrations/connect">Connect website</Link> : undefined} /></Card>
      : <div className="ih-cards">{rows.map(i => <ConnectionCard key={i.id} i={i} onChanged={retry} />)}</div>}
  </>;
}

type Detail = IntegrationView & { keys: { id: string; keyPrefix: string; status: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }[]; mappings: { entity: string; target: string; source: string }[] };

function Detail({ id }: { id: string }) {
  const router = useRouter(); const params = useSearchParams(); const { session } = useAuth(); const role = session?.user.role;
  const { data: i, error, loading, retry } = useHub<Detail>(`/integrations/${id}`, { poll: 5000 });
  const jobs = useHub<JobView[]>(`/jobs?integrationId=${id}`, { poll: 5000 });
  const avail = useHub<{ appUrl: string | null }>("/availability");
  const [tab, setTab] = useState(params.get("tab") ?? "overview");
  const [modal, setModal] = useState<null | "disconnect" | "rotate">(null);
  const [copied, setCopied] = useState(false);
  const { run, busy } = useHubMutation();
  if (error) return <><PageHead title="Connection" /><Card><ErrorState error={error} onRetry={retry} /></Card></>;
  if (loading || !i) return <><PageHead title="Connection" /><Card><Skeleton h={28} w={260} /><Skeleton h={120} style={{ marginTop: 16 }} /></Card></>;
  const live = i.status !== "disconnected"; const custom = i.platform === "custom";
  const base = avail.data?.appUrl ?? (typeof window !== "undefined" ? window.location.origin : "");
  const running = (jobs.data ?? []).filter(j => j.status === "queued" || j.status === "running");
  const tabs = [{ value: "overview", label: "Overview" }, { value: "orders", label: "Imported orders", count: i.stats.orders }, ...(custom ? [{ value: "docs", label: "Developer guide" }, { value: "mapping", label: "Field mapping" }] : []), { value: "logs", label: "Logs" }];

  return <div className="stack">
    <div><Link href="/integrations/websites" className="btn ghost sm"><ArrowLeft size={15} />All websites</Link></div>
    <Card>
      <div className="ih-head">
        <PlatformMark p={i.platform} size={48} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}><h2 style={{ margin: 0, fontSize: 20 }}>{i.name}</h2><IntStatusBadge s={i.status} /></div>
          <div className="muted" style={{ fontSize: 13, marginTop: 4, display: "flex", gap: 12, flexWrap: "wrap" }}>
            <a href={i.url} target="_blank" rel="noopener noreferrer">{i.url}</a><span>{PLATFORM_LABEL[i.platform]}{i.technology ? ` · ${i.technology}` : ""}</span>
            <span>Integration ID <code>{i.id}</code> <button className="ih-iconbtn" onClick={async () => { try { await navigator.clipboard.writeText(i.id); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* */ } }} aria-label="Copy integration ID">{copied ? <Check size={13} /> : <Copy size={13} />}</button></span>
          </div>
          {i.statusMessage && <p className={`ih-msg ${i.status === "error" ? "neg" : ""}`} style={{ marginTop: 8 }}>{i.statusMessage}</p>}
        </div>
        {live && <div className="ih-head-actions">
          {["admin", "ops"].includes(role ?? "") && i.status === "connected" && <Button variant="primary" icon={<RefreshCcw size={15} />} loading={busy} onClick={async () => { const r = await run("POST", `/integrations/${i.id}/sync`, undefined, "Sync queued"); if (r.ok) { retry(); jobs.retry(); } }}>Sync now</Button>}
          {custom && <Button icon={<BookOpen size={15} />} onClick={() => setTab("docs")}>View documentation</Button>}
          <Button icon={<ScrollText size={15} />} onClick={() => setTab("logs")}>View logs</Button>
          {custom && role === "admin" && <Button icon={<KeyRound size={15} />} onClick={() => setModal("rotate")}>Rotate credentials</Button>}
          {role === "admin" && <Button variant="ghost" icon={<Unplug size={15} />} onClick={() => setModal("disconnect")}>Disconnect website</Button>}
        </div>}
      </div>
      <dl className="ih-kv">
        <div><dt>Last successful sync</dt><dd>{ago(i.lastSuccessAt)}</dd></div>
        <div><dt>Imported orders</dt><dd>{num(i.stats.orders)}</dd></div>
        <div><dt>Imported products</dt><dd>{num(i.stats.products)}</dd></div>
        <div><dt>Failed requests (24 h)</dt><dd className={i.stats.failedRequests24h ? "neg" : ""}>{i.stats.failedRequests24h}</dd></div>
        <div><dt>API calls (24 h)</dt><dd>{num(i.stats.apiCalls24h)}</dd></div>
        <div><dt>Webhooks</dt><dd>{custom ? (i.outboundUrl ? `Sending to your site · ${i.outboundEvents.length} events` : "Not configured") : i.stats.lastWebhookAt ? `Last received ${ago(i.stats.lastWebhookAt)}` : "None received yet"}</dd></div>
        {custom && <div><dt>Credentials rotated</dt><dd>{i.credentialsRotatedAt ? when(i.credentialsRotatedAt) : "—"}</dd></div>}
        <div><dt>Connected since</dt><dd>{when(i.createdAt)}</dd></div>
      </dl>
    </Card>

    {running.map(j => <Card key={j.id}><div className="ih-jobrow"><div><b>{j.kind[0].toUpperCase() + j.kind.slice(1)} sync in progress</b> <span className="faint">· attempt {Math.max(1, j.attempts)}/{j.maxAttempts}</span></div><JobProgress j={j} />
      <span className="muted" style={{ fontSize: 12.5 }}>{j.progressTotal ? `${num(j.progressDone)} of ${num(j.progressTotal)}` : `${num(j.progressDone)} processed`} · {j.imported} new · {j.updated} updated · {j.skipped} unchanged{j.failed ? ` · ${j.failed} failed` : ""}</span></div></Card>)}

    <Card pad={false}>
      <div style={{ padding: "4px 16px 0" }}><Tabs value={tab} onChange={v => { setTab(v); router.replace(`/integrations/websites?id=${i.id}&tab=${v}`, { scroll: false }); }} options={tabs} /></div>
      <div className="card-b">
        {tab === "overview" && <div style={{ display: "grid", gap: 16 }}>
          {live && ["admin", "ops"].includes(role ?? "") && <div><div className="section-t" style={{ marginTop: 0 }}>Connection test</div><TestConnection id={i.id} onDone={retry} />
            {custom && !i.outboundUrl && <p className="muted" style={{ fontSize: 12.5 }}>For custom websites, Test connection sends a signed ping to your webhook endpoint. Set one on <Link href="/integrations/webhooks">Webhook Management</Link>, or have your server call <code>POST /verify</code>.</p>}</div>}
          <div><div className="section-t">Recent syncs</div>
            {(jobs.data ?? []).length ? <div className="table-scroll"><table className="dt"><thead><tr><th>Started</th><th>Type</th><th>Status</th><th className="num">New</th><th className="num">Updated</th><th className="num">Unchanged</th><th className="num">Failed</th><th></th></tr></thead>
              <tbody>{jobs.data!.slice(0, 10).map(j => <tr key={j.id}><td>{when(j.createdAt)}</td><td>{j.kind}</td><td><JobStatusBadge s={j.status} /></td><td className="num">{j.imported}</td><td className="num">{j.updated}</td><td className="num">{j.skipped}</td><td className={`num ${j.failed ? "neg" : ""}`}>{j.failed}</td>
                <td><Link className="btn ghost sm" href={`/integrations/history?job=${j.id}`}>Details</Link></td></tr>)}</tbody></table></div>
              : <EmptyState icon={<RefreshCcw size={20} />} title="No syncs yet" body={custom ? "Your website pushes orders through the API. Bulk imports and manual syncs appear here." : "The initial import appears here once it starts."} />}
          </div>
          {role === "admin" && custom && i.keys.length > 0 && <div><div className="section-t">API keys</div><Link href="/integrations/credentials" className="muted">Manage keys on API Credentials →</Link></div>}
        </div>}
        {tab === "orders" && <ImportedOrders id={i.id} />}
        {tab === "docs" && custom && <DevGuide integrationId={i.id} base={base} />}
        {tab === "mapping" && custom && <Mapping id={i.id} canEdit={role === "admin" && live} />}
        {tab === "logs" && <Logs id={i.id} />}
      </div>
    </Card>
    {modal === "disconnect" && <DisconnectModal i={i} onClose={() => setModal(null)} onDone={() => { setModal(null); retry(); }} />}
    {modal === "rotate" && <RotateModal i={i} base={base} onClose={() => { setModal(null); retry(); }} />}
  </div>;
}

interface ImportedOrder { id: string; externalOrderId: string; orderNumber: string; orderDate: string; status: string; externalStatus: string | null; paymentMethod: string | null; paymentStatus: string | null; currency: string; codAmount: number; total: number; city: string | null; version: number; updatedAt: string }
function ImportedOrders({ id }: { id: string }) {
  const [q, setQ] = useState(""); const [dq, setDq] = useState("");
  useEffect(() => { const t = setTimeout(() => setDq(q), 300); return () => clearTimeout(t); }, [q]);
  const { data, error, loading, retry } = useHub<ImportedOrder[]>(`/orders?integrationId=${id}&limit=500${dq ? `&q=${encodeURIComponent(dq)}` : ""}`);
  const rows = useMemo(() => [...(data ?? [])].reverse(), [data]);
  return <div style={{ display: "grid", gap: 12 }}>
    <div className="alert info"><span>Imported orders enter MarginX as <b>Pending</b>, <b>In Transit</b> or <b>Cancelled</b>. They become Delivered/Returned and COD-received <i>only</i> from courier settlement evidence during reconciliation. The website's own status is kept as “Store status”.</span></div>
    <SearchInput value={q} onChange={setQ} placeholder="Search order number, external ID or tracking" />
    {error ? <ErrorState error={error} onRetry={retry} /> : loading && !data ? <Skeleton h={180} /> : !rows.length ? <EmptyState title="No orders imported" body="Orders appear here as soon as they sync." /> :
      <div className="table-scroll"><table className="dt"><thead><tr><th>Order</th><th>Date</th><th>MarginX status</th><th className="hide-sm">Store status</th><th className="hide-sm">Payment</th><th className="num">COD to collect</th><th className="num hide-sm">Total</th><th className="hide-sm">Updated</th></tr></thead>
        <tbody>{rows.map(o => <tr key={o.id}><td><div className="strong">{o.orderNumber}</div><div className="sub mono">{o.externalOrderId}{o.version > 1 ? ` · v${o.version}` : ""}</div></td><td>{new Date(o.orderDate).toLocaleDateString("en-GB")}</td>
          <td><StatusBadge s={o.status} /></td><td className="hide-sm muted">{o.externalStatus}</td><td className="hide-sm">{o.paymentMethod} · {o.paymentStatus}</td>
          <td className="num strong">{o.currency === "PKR" ? pkr(o.codAmount) : `${o.currency} ${o.codAmount}`}</td><td className="num hide-sm">{o.currency === "PKR" ? pkr(o.total) : `${o.currency} ${o.total}`}</td><td className="hide-sm faint">{ago(o.updatedAt)}</td></tr>)}</tbody></table></div>}
    {data && data.length >= 500 && <p className="faint" style={{ fontSize: 12.5 }}>Showing the latest 500. Search to find older orders.</p>}
  </div>;
}

function Mapping({ id, canEdit }: { id: string; canEdit: boolean }) {
  const { data, error, loading, retry } = useHub<{ mappings: { entity: "order" | "item" | "product"; target: string; source: string }[]; targets: Record<string, string[]> }>(`/integrations/${id}/mappings`);
  const [edits, setEdits] = useState<Record<string, string>>({}); const [err, setErr] = useState<string | null>(null);
  const { run, busy } = useHubMutation();
  if (error) return <ErrorState error={error} onRetry={retry} />;
  if (loading || !data) return <Skeleton h={240} />;
  const key = (e: string, t: string) => `${e}:${t}`;
  const cur = (e: string, t: string) => edits[key(e, t)] ?? data.mappings.find(m => m.entity === e && m.target === t)?.source ?? t;
  const dirty = Object.keys(edits).length > 0;
  const LABEL: Record<string, string> = { order: "Order fields", item: "Order item fields (inside items[])", product: "Product fields" };
  return <div style={{ display: "grid", gap: 16 }}>
    <p className="muted" style={{ margin: 0 }}>Tell MarginX what your website calls each field. Left: the MarginX field. Right: the name in <i>your</i> JSON, or a dotted path like <code>billing.phone</code>. Defaults use the MarginX names. Example: <code>website_order_id → external_order_id</code>, <code>order_total → total</code>, <code>product_quantity → quantity</code>.</p>
    {(["order", "item", "product"] as const).map(ent => <section key={ent}><div className="section-t" style={{ marginTop: 0 }}>{LABEL[ent]}</div>
      <div className="ih-map">{data.targets[ent].map(t => <label key={t} className="ih-map-row"><code className="ih-map-target">{t}</code><span aria-hidden>←</span>
        <input className="input mono" value={cur(ent, t)} disabled={!canEdit} aria-label={`Source field for ${t}`} onChange={e => { setEdits(x => ({ ...x, [key(ent, t)]: e.target.value })); setErr(null); }} />
        {cur(ent, t) !== t && <Badge tone="accent">custom</Badge>}</label>)}</div></section>)}
    {err && <div className="alert err" role="alert">{err}</div>}
    {canEdit ? <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", position: "sticky", bottom: 8 }}>
      <Button disabled={!dirty} onClick={() => setEdits({})}>Discard</Button>
      <Button icon={<RotateCcw size={14} />} onClick={() => setEdits(Object.fromEntries(Object.entries(data.targets).flatMap(([e, ts]) => ts.map(t => [key(e, t), t]))))}>Reset to defaults</Button>
      <Button variant="primary" loading={busy} disabled={!dirty} onClick={async () => {
        const mappings = Object.entries(edits).map(([k, source]) => { const [entity, ...rest] = k.split(":"); return { entity, target: rest.join(":"), source: source.trim() }; });
        const r = await run("PUT", `/integrations/${id}/mappings`, { mappings }, "Field mapping saved"); if (r.ok) { setEdits({}); retry(); } else setErr(r.error.message);
      }}>Save mapping</Button></div> : <p className="faint">Only Admins can change field mappings.</p>}
  </div>;
}

function Logs({ id }: { id: string }) {
  const [level, setLevel] = useState("");
  const { data, error, loading, retry } = useHub<LogView[]>(`/logs?integrationId=${id}${level ? `&level=${level}` : ""}`, { poll: 10_000 });
  return <div style={{ display: "grid", gap: 12 }}>
    <FilterSelect label="Level" value={level} onChange={setLevel} options={[{ value: "", label: "All levels" }, { value: "info", label: "Info" }, { value: "warn", label: "Warnings" }, { value: "error", label: "Errors" }, { value: "security", label: "Security" }]} />
    {error ? <ErrorState error={error} onRetry={retry} /> : loading && !data ? <Skeleton h={200} /> : !data?.length ? <EmptyState icon={<ListTree size={20} />} title="No log entries" body="Activity for this connection is recorded here." /> :
      <ul className="ih-log">{data.map(l => <li key={l.id} className={l.level}><Badge tone={l.level === "error" ? "neg" : l.level === "warn" ? "warn" : l.level === "security" ? "violet" : ""}>{l.level}</Badge>
        <span>{l.message}{l.actor ? <span className="faint"> · {l.actor}</span> : null}</span><time className="faint">{when(l.createdAt)}</time></li>)}</ul>}
  </div>;
}

export default function Page() { return <Suspense><Websites /></Suspense>; }
