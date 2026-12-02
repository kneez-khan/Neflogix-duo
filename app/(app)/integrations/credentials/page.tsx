"use client";
import { useState } from "react";
import Link from "next/link";
import { Ban, KeyRound, ShieldCheck } from "lucide-react";
import { useHub, useHubMutation, type IntegrationView } from "@/lib/integrations/client";
import { Badge, Button, Card, EmptyState, ErrorState, Modal, PageHead, Skeleton } from "@/components/ui";
import { ago, IntStatusBadge, PlatformMark, when } from "@/components/integrations/common";
import { RotateModal } from "@/components/integrations/rotate";

type Key = { id: string; keyPrefix: string; status: "active" | "expiring" | "revoked"; createdAt: string; createdBy: string | null; revokedAt: string | null; lastUsedAt: string | null };

export default function CredentialsPage() {
  const list = useHub<IntegrationView[]>("/integrations");
  const avail = useHub<{ appUrl: string | null }>("/availability");
  const custom = (list.data ?? []).filter(i => i.platform === "custom" && i.status !== "disconnected");
  const others = (list.data ?? []).filter(i => i.platform !== "custom" && i.status !== "disconnected");
  const base = avail.data?.appUrl ?? (typeof window !== "undefined" ? window.location.origin : "");
  return <>
    <PageHead title="API Credentials" sub="API keys for custom websites, plus the platform credentials MarginX holds. Secrets are never displayed after creation." />
    <div className="sp-disclaimer" style={{ marginBottom: 16 }}><ShieldCheck size={15} /><span>Keys are stored only as a SHA-256 hash, and secrets are encrypted with AES-256-GCM. This page shows only the key prefix, so a lost secret can't be recovered: rotate instead. Every rotation and revocation is written to the integration's security log.</span></div>
    {list.error ? <Card><ErrorState error={list.error} onRetry={list.retry} /></Card> : list.loading && !list.data ? <Skeleton h={240} /> : <div className="stack">
      {!custom.length && <Card><EmptyState icon={<KeyRound size={22} />} title="No custom-website credentials" body="API keys are created when you connect a custom website." action={<Link className="btn primary" href="/integrations/connect">Connect a website</Link>} /></Card>}
      {custom.map(i => <KeyCard key={i.id} i={i} base={base} />)}
      {others.length > 0 && <Card title="Platform credentials" sub="Held encrypted on the server. Rotate them in Shopify or WooCommerce, then reconnect.">
        <ul className="ih-list">{others.map(i => <li key={i.id}><PlatformMark p={i.platform} size={28} /><span className="ih-list-main"><b>{i.name}</b> <span className="faint">· {i.platform === "shopify" ? "OAuth access token (read_orders, read_products)" : "REST consumer key + secret (Read)"}</span></span><IntStatusBadge s={i.status} /><Link className="btn ghost sm" href={`/integrations/websites?id=${i.id}`}>Manage</Link></li>)}</ul>
      </Card>}
    </div>}
  </>;
}

function KeyCard({ i, base }: { i: IntegrationView; base: string }) {
  const d = useHub<IntegrationView & { keys: Key[] }>(`/integrations/${i.id}`);
  const [rotate, setRotate] = useState(false); const [revoke, setRevoke] = useState<Key | null>(null);
  const { run, busy } = useHubMutation();
  return <Card title={<span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}><PlatformMark p="custom" size={26} />{i.name}</span>} sub={<>Integration ID <code>{i.id}</code> · last rotated {i.credentialsRotatedAt ? when(i.credentialsRotatedAt) : "—"}</>}
    actions={<Button size="sm" icon={<KeyRound size={14} />} onClick={() => setRotate(true)}>Rotate credentials</Button>}>
    {d.error ? <ErrorState error={d.error} onRetry={d.retry} /> : !d.data ? <Skeleton h={80} /> :
      <div className="table-scroll"><table className="dt"><thead><tr><th>Key</th><th>Status</th><th>Created</th><th>Last used</th><th></th></tr></thead>
        <tbody>{d.data.keys.map(k => <tr key={k.id}><td><code>{k.keyPrefix}…</code></td>
          <td>{k.status === "active" ? <Badge tone="pos" dot>Active</Badge> : k.status === "expiring" ? <Badge tone="warn" dot>Expires {when(k.revokedAt)}</Badge> : <Badge dot>Revoked</Badge>}</td>
          <td>{when(k.createdAt)}</td><td>{ago(k.lastUsedAt)}</td>
          <td>{k.status !== "revoked" && <Button size="sm" variant="ghost" icon={<Ban size={13} />} onClick={() => setRevoke(k)}>Revoke</Button>}</td></tr>)}</tbody></table></div>}
    {rotate && <RotateModal i={i} base={base} onClose={() => { setRotate(false); d.retry(); }} />}
    {revoke && <Modal title="Revoke this key?" sub={`${revoke.keyPrefix}… · ${i.name}`} onClose={() => setRevoke(null)}
      footer={<><Button onClick={() => setRevoke(null)}>Cancel</Button><Button variant="danger" loading={busy} onClick={async () => { const r = await run("POST", `/integrations/${i.id}/revoke-key`, { credentialId: revoke.id }, "Key revoked"); if (r.ok) { setRevoke(null); d.retry(); } }}>Revoke key</Button></>}>
      <p style={{ margin: 0 }}>Requests signed with this key fail with <code>401 INVALID_CREDENTIALS</code> immediately. If it's the only active key, the website can't sync until you rotate and deploy new credentials.</p>
    </Modal>}
  </Card>;
}
