"use client";
import { useEffect, useState } from "react";
import { CheckCircle2, Save, XCircle } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useHub, useHubMutation, type Availability } from "@/lib/integrations/client";
import { Button, Card, ErrorState, Field, PageHead, Skeleton, Switch } from "@/components/ui";

interface Settings { scheduledSyncMinutes: number; initialImportDays: number; maxOrdersPerSync: number; apiRateLimitPerMinute: number; signatureRequired: boolean; webhookRetryMax: number }

export default function IntegrationSettingsPage() {
  const { session } = useAuth(); const admin = session?.user.role === "admin";
  const s = useHub<Settings>("/settings"); const a = useHub<Availability>("/availability");
  const [f, setF] = useState<Settings | null>(null); const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy } = useHubMutation();
  useEffect(() => { if (s.data) setF(s.data); }, [s.data]);
  const num = (k: keyof Settings) => ({ id: k, className: "input", inputMode: "numeric" as const, disabled: !admin, value: String(f?.[k] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setF(x => x && ({ ...x, [k]: Number(e.target.value) })); setErrors(({ [k]: _, ...r }) => r); } });

  return <>
    <PageHead title="Integration Settings" sub={admin ? "Sync schedule, limits and security for every connected website in this business." : "Read-only: only Admins can change integration settings."}
      actions={admin && <Button variant="primary" icon={<Save size={16} />} loading={busy} disabled={!f} onClick={async () => { const r = await run<Settings>("PUT", "/settings", f, "Integration settings saved"); if (!r.ok) setErrors(r.error.fields ?? {}); }}>Save changes</Button>} />
    {s.error ? <Card><ErrorState error={s.error} onRetry={s.retry} /></Card> : !f ? <Card><Skeleton h={260} /></Card> : <div className="stack">
      <Card title="Synchronisation">
        <div className="form-grid">
          <Field label="Scheduled sync every (minutes)" htmlFor="scheduledSyncMinutes" error={errors.scheduledSyncMinutes} hint="Shopify/WooCommerce are polled incrementally (only orders updated since the last sync), even when webhooks work, as a safety net. 5–1440."><input {...num("scheduledSyncMinutes")} /></Field>
          <Field label="Initial import window (days)" htmlFor="initialImportDays" error={errors.initialImportDays} hint="How far back the first import reaches. 1–365."><input {...num("initialImportDays")} /></Field>
          <Field label="Max orders per sync run" htmlFor="maxOrdersPerSync" error={errors.maxOrdersPerSync} hint="A larger backlog continues in the next run from the saved cursor. 100–50,000."><input {...num("maxOrdersPerSync")} /></Field>
          <Field label="Webhook retry attempts" htmlFor="webhookRetryMax" error={errors.webhookRetryMax} hint="Failed deliveries retry with exponential backoff. 1–12."><input {...num("webhookRetryMax")} /></Field>
        </div>
      </Card>
      <Card title="Website API security">
        <div className="form-grid">
          <Field label="Requests per minute, per website" htmlFor="apiRateLimitPerMinute" error={errors.apiRateLimitPerMinute} hint="Above this, MarginX answers 429 with Retry-After. 10–1200."><input {...num("apiRateLimitPerMinute")} /></Field>
          <label style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between" }}><span><b>Require request signatures</b><div className="muted" style={{ fontSize: 13 }}>HMAC-SHA256 signature plus a 5-minute timestamp window on every API request. Strongly recommended; turn it off only while debugging.</div></span>
            <Switch checked={f.signatureRequired} onChange={v => admin && setF({ ...f, signatureRequired: v })} label="Require request signatures" /></label>
        </div>
      </Card>
      <Card title="Platform setup" sub="What this server can connect to right now">
        {!a.data ? <Skeleton h={100} /> : <ul className="sp-checks">
          <li>{a.data.custom.available ? <CheckCircle2 size={16} className="pos" /> : <XCircle size={16} className="neg" />}<span><b>Custom websites: fully available</b><small>API key + signed REST API, bulk import, outbound webhooks.</small></span></li>
          <li>{a.data.woocommerce.available ? <CheckCircle2 size={16} className="pos" /> : <XCircle size={16} className="neg" />}<span><b>WooCommerce: available with each store's REST keys</b><small>{a.data.woocommerce.webhooks ? "Real-time webhooks are registered automatically." : a.data.woocommerce.note}</small></span></li>
          <li>{a.data.shopify.available ? <CheckCircle2 size={16} className="pos" /> : <XCircle size={16} className="warn-t" />}<span><b>Shopify: {a.data.shopify.available ? "configured" : "requires app credentials"}</b><small>{a.data.shopify.available ? "OAuth install, webhooks and order import are active." : `Set ${a.data.shopify.missing.join(", ")} in the server environment (see docs/INTEGRATIONS.md).`}</small></span></li>
          <li>{a.data.appUrl ? <CheckCircle2 size={16} className="pos" /> : <XCircle size={16} className="warn-t" />}<span><b>Public HTTPS address (APP_URL)</b><small>{a.data.appUrl ?? "Not set to a public https:// URL. Platform webhooks and Shopify need it."}</small></span></li>
        </ul>}
      </Card>
    </div>}
  </>;
}
