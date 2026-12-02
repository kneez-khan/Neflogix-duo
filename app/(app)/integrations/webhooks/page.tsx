"use client";
import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, RotateCcw, Webhook } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useHub, useHubMutation, type Availability, type EventView, type IntegrationView } from "@/lib/integrations/client";
import { Badge, Button, Card, EmptyState, ErrorState, Field, FilterSelect, PageHead, Skeleton } from "@/components/ui";
import { PlatformMark, TestConnection, when } from "@/components/integrations/common";

const EVENTS = ["order.imported", "order.updated", "order.cancelled", "sync.failed"];

export default function WebhooksPage() {
  const { session } = useAuth(); const role = session?.user.role;
  const [site, setSite] = useState(""); const [dir, setDir] = useState(""); const [status, setStatus] = useState("");
  const list = useHub<IntegrationView[]>("/integrations");
  const avail = useHub<Availability>("/availability");
  const q = new URLSearchParams({ ...(site ? { integrationId: site } : {}), ...(dir ? { direction: dir } : {}), ...(status ? { status } : {}) }).toString();
  const ev = useHub<EventView[]>(`/events?${q}`, { poll: 5000 });
  const { run } = useHubMutation();
  const live = (list.data ?? []).filter(i => i.status !== "disconnected");
  const base = avail.data?.appUrl ?? null;

  return <>
    <PageHead title="Webhook Management" sub="Incoming events from Shopify and WooCommerce, and the events MarginX sends to your custom websites." />
    <div className="grid two" style={{ marginBottom: 16 }}>
      <Card title={<span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}><ArrowDownLeft size={16} />Incoming (platform → MarginX)</span>} sub="Signatures verified, duplicates and replays rejected, processed in the background">
        {!live.filter(i => i.platform !== "custom").length ? <p className="muted" style={{ margin: 0 }}>No Shopify or WooCommerce store connected.</p> :
          <ul className="ih-list">{live.filter(i => i.platform !== "custom").map(i => <li key={i.id}><PlatformMark p={i.platform} size={26} /><span className="ih-list-main"><b>{i.name}</b><br /><span className="faint mono" style={{ fontSize: 11.5 }}>
            {base ? (i.platform === "shopify" ? `${base}/api/v1/integrations/shopify/webhooks` : `${base}/api/v1/integrations/woocommerce/webhooks/${i.id}`) : "Webhooks need a public HTTPS APP_URL. Scheduled sync is used instead."}</span></span>
            <span className="faint" style={{ fontSize: 12 }}>{i.stats.webhooksIn24h} in 24 h</span></li>)}</ul>}
        <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>Registered automatically on connect: orders created/updated/cancelled and product updated. MarginX acknowledges within milliseconds and processes the work afterwards.</p>
      </Card>
      <Card title={<span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}><ArrowUpRight size={16} />Outgoing (MarginX → your website)</span>} sub="Signed with the website's API secret (HMAC-SHA256)">
        {!live.filter(i => i.platform === "custom").length ? <p className="muted" style={{ margin: 0 }}>No custom website connected.</p> :
          <div style={{ display: "grid", gap: 14 }}>{live.filter(i => i.platform === "custom").map(i => <Outbound key={i.id} i={i} canEdit={role === "admin"} canTest={["admin", "ops"].includes(role ?? "")} onSaved={list.retry} />)}</div>}
      </Card>
    </div>
    <Card pad={false} title="Event log" sub="Every webhook received and sent, with processing status">
      <div className="toolbar">
        <FilterSelect label="Website" value={site} onChange={setSite} options={[{ value: "", label: "All websites" }, ...(list.data ?? []).map(i => ({ value: i.id, label: i.name }))]} />
        <FilterSelect label="Direction" value={dir} onChange={setDir} options={[{ value: "", label: "In & out" }, { value: "in", label: "Incoming" }, { value: "out", label: "Outgoing" }]} />
        <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "", label: "Any status" }, ...["received", "processing", "processed", "pending", "delivered", "failed"].map(s => ({ value: s, label: s }))]} />
      </div>
      {ev.error ? <ErrorState error={ev.error} onRetry={ev.retry} /> : ev.loading && !ev.data ? <div style={{ padding: 16 }}><Skeleton h={200} /></div> : !ev.data?.length ?
        <EmptyState icon={<Webhook size={22} />} title="No webhook events" body="Events appear as connected platforms notify MarginX, or as MarginX notifies your website." /> :
        <div className="table-scroll"><table className="dt"><thead><tr><th>Received</th><th>Direction</th><th>Website</th><th>Event</th><th>Status</th><th className="num">Attempts</th><th className="hide-sm">Detail</th><th></th></tr></thead>
          <tbody>{ev.data.map(e => <tr key={e.id}><td>{when(e.receivedAt)}</td><td>{e.direction === "in" ? <Badge tone="info">in</Badge> : <Badge tone="violet">out</Badge>}</td><td>{e.integrationName}</td><td><code>{e.topic}</code><div className="sub mono">{e.providerEventId.slice(0, 24)}</div></td>
            <td><Badge tone={e.status === "failed" ? "neg" : ["processed", "delivered"].includes(e.status) ? "pos" : "warn"} dot>{e.status}</Badge></td><td className="num">{e.attempts}</td>
            <td className="hide-sm muted" style={{ maxWidth: 260 }}>{e.error ?? (e.nextAttemptAt && e.status !== "delivered" && e.status !== "processed" ? `Next attempt ${when(e.nextAttemptAt)}` : "—")}</td>
            <td>{e.status === "failed" && ["admin", "ops"].includes(role ?? "") && <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={async () => { const r = await run("POST", `/events/${e.id}/retry`, undefined, "Event re-queued"); if (r.ok) ev.retry(); }}>Retry</Button>}</td></tr>)}</tbody></table></div>}
    </Card>
  </>;
}

function Outbound({ i, canEdit, canTest, onSaved }: { i: IntegrationView; canEdit: boolean; canTest: boolean; onSaved: () => void }) {
  const [url, setUrl] = useState(i.outboundUrl ?? ""); const [events, setEvents] = useState<string[]>(i.outboundEvents.length ? i.outboundEvents : EVENTS);
  const [err, setErr] = useState<string>(); const { run, busy } = useHubMutation();
  return <div className="ih-outbound">
    <b>{i.name}</b>
    <Field label="Endpoint URL (HTTPS)" htmlFor={`ou-${i.id}`} error={err}><input id={`ou-${i.id}`} className="input" value={url} disabled={!canEdit} placeholder="https://shop.example.com/marginx/webhooks" onChange={e => { setUrl(e.target.value); setErr(undefined); }} /></Field>
    <div className="sp-chips" role="group" aria-label="Events to send">{EVENTS.map(x => <button key={x} type="button" disabled={!canEdit} aria-pressed={events.includes(x)} onClick={() => setEvents(s => s.includes(x) ? s.filter(y => y !== x) : [...s, x])}>{x}</button>)}</div>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
      {canEdit && <Button size="sm" variant="primary" loading={busy} onClick={async () => {
        const r = await run("PATCH", `/integrations/${i.id}`, { outboundUrl: url.trim() || null, outboundEvents: events }, "Webhook endpoint saved"); if (r.ok) onSaved(); else setErr(r.error.fields?.outboundUrl ?? r.error.message);
      }}>Save</Button>}
      {canTest && i.outboundUrl && <TestConnection id={i.id} />}
    </div>
  </div>;
}
