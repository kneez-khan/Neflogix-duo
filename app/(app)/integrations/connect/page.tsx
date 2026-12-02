"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, ExternalLink, Loader2, Lock, XCircle } from "lucide-react";
import { useHub, useHubMutation, type Availability, type Credentials, type IntegrationView, type Platform } from "@/lib/integrations/client";
import { Button, Card, Field, PageHead } from "@/components/ui";
import { CredentialsReveal, PlatformMark } from "@/components/integrations/common";
import { DevGuide } from "@/components/integrations/dev-guide";

const TECH = ["React", "Next.js", "Node.js", "Laravel", "PHP", "WordPress", "Other"] as const;

function Connect() {
  const params = useSearchParams(); const router = useRouter();
  const avail = useHub<Availability>("/availability");
  const [platform, setPlatform] = useState<Platform | null>(null);
  const shopifyResult = params.get("shopify");

  if (shopifyResult) return <>
    <PageHead title="Connect Website" />
    <Card><div className={`ih-result ${shopifyResult === "connected" ? "pos" : "neg"}`}>
      {shopifyResult === "connected" ? <CheckCircle2 size={34} /> : <XCircle size={34} />}
      <h2>{shopifyResult === "connected" ? "Shopify store connected" : "Shopify connection failed"}</h2>
      <p>{shopifyResult === "connected" ? "Shopify approved access and MarginX verified the store. The initial order import has started." : params.get("message") ?? "Shopify didn't complete the authorization."}</p>
      <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
        {shopifyResult === "connected" ? <Link className="btn primary" href={`/integrations/websites?id=${params.get("message")}`}>Open connection</Link> : <Button variant="primary" onClick={() => router.replace("/integrations/connect")}>Try again</Button>}
      </div>
    </div></Card>
  </>;

  return (
    <>
      <PageHead title="Connect Website" sub="Link a store or your own website. Its orders flow into MarginX and become available for courier and COD reconciliation." />
      {!platform ? <div className="ih-platforms">
        {([
          ["shopify", "Shopify", "Official app install with OAuth. Read-only access to orders and products, plus real-time order webhooks.", avail.data && !avail.data.shopify.available ? "Requires server setup" : null],
          ["woocommerce", "WooCommerce", "Connect with REST API keys from WooCommerce → Settings → Advanced → REST API (Read permission).", null],
          ["custom", "Custom website", "React, Next.js, Node.js, Laravel, PHP or anything else. You get an API key and secret, and your server pushes orders to MarginX.", null],
        ] as [Platform, string, string, string | null][]).map(([p, name, body, note]) => <button key={p} type="button" className="ih-platform" onClick={() => setPlatform(p)}>
          <PlatformMark p={p} size={44} /><b>{name}</b><span>{body}</span>{note && <em><Lock size={12} /> {note}</em>}<span className="ih-go">Connect <ArrowRight size={14} /></span>
        </button>)}
      </div> : <>
        <Button variant="ghost" size="sm" icon={<ArrowLeft size={15} />} onClick={() => setPlatform(null)} style={{ marginBottom: 12 }}>Choose another platform</Button>
        {platform === "custom" && <CustomWizard appUrl={avail.data?.appUrl ?? null} />}
        {platform === "woocommerce" && <WooWizard webhooksNote={avail.data?.woocommerce.note ?? null} />}
        {platform === "shopify" && <ShopifyStart avail={avail.data} />}
      </>}
    </>
  );
}

function Steps({ n, labels }: { n: number; labels: string[] }) {
  return <ol className="ih-steps" aria-label="Progress">{labels.map((l, i) => <li key={l} className={i < n ? "done" : i === n ? "now" : ""} aria-current={i === n ? "step" : undefined}><i>{i < n ? "✓" : i + 1}</i>{l}</li>)}</ol>;
}

// ---------------- Custom website ----------------
function CustomWizard({ appUrl }: { appUrl: string | null }) {
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ name: "", url: "", technology: "Next.js" as typeof TECH[number], description: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<{ integration: IntegrationView; credentials: Credentials } | null>(null);
  const [saved, setSaved] = useState(false);
  const { run, busy } = useHubMutation();
  const base = appUrl ?? (typeof window !== "undefined" ? window.location.origin : "");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => { setF(x => ({ ...x, [k]: e.target.value })); setErrors(({ [k]: _, ...r }) => r); };

  async function create() {
    const er: Record<string, string> = {};
    if (f.name.trim().length < 2) er.name = "Enter the website name.";
    if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(f.url.trim())) er.url = "Enter the full URL, e.g. https://shop.example.com";
    setErrors(er); if (Object.keys(er).length) return;
    const r = await run<{ integration: IntegrationView; credentials: Credentials }>("POST", "/integrations", { platform: "custom", name: f.name.trim(), url: f.url.trim(), technology: f.technology, description: f.description.trim() || undefined });
    if (r.ok) { setCreated(r.data); setStep(1); } else setErrors(r.error.fields ?? {});
  }

  return <Card>
    <Steps n={step} labels={["Website information", "API credentials", "Developer setup", "Verify connection"]} />
    {step === 0 && <div className="ih-form">
      <div className="form-grid">
        <Field label="Website name" htmlFor="name" error={errors.name}><input id="name" className="input" value={f.name} onChange={set("name")} maxLength={80} placeholder="Zarqa Living Store" /></Field>
        <Field label="Website URL" htmlFor="url" error={errors.url} hint="Public address of your shop"><input id="url" className="input" value={f.url} onChange={set("url")} maxLength={300} placeholder="https://shop.example.com" inputMode="url" /></Field>
        <Field label="Platform / technology" htmlFor="technology"><select id="technology" className="select" value={f.technology} onChange={set("technology")}>{TECH.map(t => <option key={t}>{t}</option>)}</select></Field>
      </div>
      <Field label="Description" htmlFor="description" hint="Optional"><textarea id="description" className="textarea" value={f.description} onChange={set("description")} maxLength={500} /></Field>
      <div className="ih-actions"><Button variant="primary" loading={busy} onClick={create}>Create integration & generate credentials</Button></div>
    </div>}
    {step === 1 && created && <div className="ih-form">
      <CredentialsReveal c={created.credentials} appUrl={base} />
      <label className="check"><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} />I've stored the API key and secret in my website's server environment.</label>
      <div className="ih-actions"><Button variant="primary" disabled={!saved} onClick={() => setStep(2)}>Continue to developer setup <ArrowRight size={15} /></Button></div>
    </div>}
    {step === 2 && created && <div className="ih-form">
      <DevGuide integrationId={created.integration.id} base={base} />
      <div className="ih-actions"><Button variant="primary" onClick={() => setStep(3)}>I've added the code. Verify the connection <ArrowRight size={15} /></Button></div>
    </div>}
    {step === 3 && created && <VerifyWait id={created.integration.id} />}
  </Card>;
}

/** Waits for a REAL signed request from the website. Status comes only from the server. */
function VerifyWait({ id }: { id: string }) {
  const { data } = useHub<IntegrationView>(`/integrations/${id}`, { poll: 3000 });
  const ok = data?.status === "connected";
  return <div className={`ih-result ${ok ? "pos" : ""}`}>
    {ok ? <CheckCircle2 size={34} /> : <Clock size={34} />}
    <h2>{ok ? "Website connected" : "Waiting for your website's first signed request…"}</h2>
    <p>{ok ? `MarginX received and verified an authenticated request at ${new Date(data!.lastVerifiedAt ?? data!.lastSuccessAt ?? Date.now()).toLocaleTimeString()}. Orders you send now appear in Orders as Pending, in this business only.`
      : <>From your website's server, run <code>POST /verify</code> (or send a test order). This page checks every 3 seconds and turns green only when MarginX verifies a correctly signed request. Nothing is marked connected before that.</>}</p>
    {!ok && data?.statusMessage && <p className="muted" style={{ fontSize: 12.5 }}>{data.statusMessage}</p>}
    <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
      <Link className={`btn ${ok ? "primary" : ""}`} href={`/integrations/websites?id=${id}`}>Open connection {ok ? "" : "(finish later)"}</Link>
      {!ok && <Loader2 size={18} className="spin muted" aria-label="Checking" />}
    </div>
  </div>;
}

// ---------------- WooCommerce ----------------
function WooWizard({ webhooksNote }: { webhooksNote: string | null }) {
  const [f, setF] = useState({ name: "", url: "", consumerKey: "", consumerSecret: "", initialDays: "30" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [fail, setFail] = useState<{ outcome: string; message: string } | null>(null);
  const [done, setDone] = useState<{ integration: IntegrationView; note: string } | null>(null);
  const { run, busy } = useHubMutation();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => { setF(x => ({ ...x, [k]: e.target.value })); setErrors(({ [k]: _, ...r }) => r); setFail(null); };
  async function connect() {
    const er: Record<string, string> = {};
    if (f.name.trim().length < 2) er.name = "Enter a store name.";
    if (!/^https?:\/\//i.test(f.url.trim())) er.url = "Enter the store URL, e.g. https://store.example.com";
    if (!/^ck_[a-f0-9]{40}$/.test(f.consumerKey.trim())) er.consumerKey = "Starts with ck_ followed by 40 characters.";
    if (!/^cs_[a-f0-9]{40}$/.test(f.consumerSecret.trim())) er.consumerSecret = "Starts with cs_ followed by 40 characters.";
    setErrors(er); if (Object.keys(er).length) return;
    const r = await run<{ integration: IntegrationView; note: string }>("POST", "/integrations", { platform: "woocommerce", name: f.name.trim(), url: f.url.trim(), consumerKey: f.consumerKey.trim(), consumerSecret: f.consumerSecret.trim(), initialDays: Number(f.initialDays) });
    if (r.ok) setDone(r.data);
    else if (Object.keys(r.error.fields ?? {}).length) setErrors(r.error.fields);
    else setFail({ outcome: ((r.error as unknown as { extra?: { outcome?: string } }).extra?.outcome) ?? "failed", message: r.error.message });
  }
  if (done) return <Card><div className="ih-result pos"><CheckCircle2 size={34} /><h2>WooCommerce connected</h2>
    <p>MarginX called your store's REST API and it accepted the keys. The initial import of the last {f.initialDays} days has started. {done.note}</p>
    <Link className="btn primary" href={`/integrations/websites?id=${done.integration.id}`}>Watch the import</Link></div></Card>;
  const TIPS: Record<string, string> = {
    invalid_credentials: "Check that you copied the whole key and secret, and that the key has Read permission. Generate a new key if unsure.",
    unreachable: "MarginX couldn't reach the store. Check the URL, that the site is online, and that a firewall or maintenance mode isn't blocking API calls.",
    invalid_response: "The URL answered, but not as WooCommerce's REST API. Check pretty permalinks (Settings → Permalinks) and that /wp-json/wc/v3 is reachable.",
    permission_denied: "The key works but lacks permission. Use a key with Read access owned by an administrator or shop manager.",
  };
  return <Card>
    <Steps n={0} labels={["Store & API keys", "Verify with WooCommerce", "Initial import"]} />
    <div className="ih-form">
      <div className="alert info"><span>In WordPress: <b>WooCommerce → Settings → Advanced → REST API → Add key</b>, permission <b>Read</b>. MarginX only reads orders and products and stores the keys encrypted. {webhooksNote}</span></div>
      <div className="form-grid">
        <Field label="Store name" htmlFor="wname" error={errors.name}><input id="wname" className="input" value={f.name} onChange={set("name")} maxLength={80} /></Field>
        <Field label="Store URL" htmlFor="wurl" error={errors.url}><input id="wurl" className="input" value={f.url} onChange={set("url")} placeholder="https://store.example.com" inputMode="url" /></Field>
        <Field label="Consumer key" htmlFor="ck" error={errors.consumerKey}><input id="ck" className="input mono" value={f.consumerKey} onChange={set("consumerKey")} autoComplete="off" spellCheck={false} /></Field>
        <Field label="Consumer secret" htmlFor="cs" error={errors.consumerSecret}><input id="cs" type="password" className="input mono" value={f.consumerSecret} onChange={set("consumerSecret")} autoComplete="off" /></Field>
        <Field label="Import orders from the last (days)" htmlFor="days"><input id="days" className="input" type="number" min={1} max={365} value={f.initialDays} onChange={set("initialDays")} /></Field>
      </div>
      {fail && <div className="ih-test neg" role="alert"><XCircle size={18} /><div><b>Couldn't connect: {fail.outcome.replace(/_/g, " ")}</b><span>{fail.message}</span>{TIPS[fail.outcome] && <span style={{ marginTop: 4 }}><b>Try:</b> {TIPS[fail.outcome]}</span>}</div></div>}
      <div className="ih-actions"><Button variant="primary" loading={busy} onClick={connect}>{busy ? "Verifying with your store…" : "Verify & connect"}</Button></div>
    </div>
  </Card>;
}

// ---------------- Shopify ----------------
function ShopifyStart({ avail }: { avail: Availability | null }) {
  const [shop, setShop] = useState(""); const [name, setName] = useState(""); const [err, setErr] = useState<string>();
  const { run, busy } = useHubMutation();
  if (avail && !avail.shopify.available) return <Card title="Shopify requires one-time server setup" sub="Status: requires external credentials. Nothing is connected.">
    <div className="ih-form">
      <p style={{ margin: 0 }}>Shopify only allows stores to connect through a registered app. A MarginX administrator must:</p>
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6, fontSize: 13.5 }}>
        <li>Create an app in the <a href="https://partners.shopify.com" target="_blank" rel="noopener noreferrer">Shopify Partner dashboard <ExternalLink size={12} /></a> with scopes <code>read_orders, read_products</code>.</li>
        <li>Set its redirect URL to <code>{avail.appUrl ?? "https://<your-domain>"}/api/v1/integrations/shopify/callback</code>.</li>
        <li>Add to the server environment: {avail.shopify.missing.map(m => <code key={m} style={{ marginRight: 6 }}>{m}</code>)}, then restart MarginX.</li>
      </ol>
      <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>The complete Shopify flow is already built (OAuth, signed webhooks, order and product import). It switches on as soon as these values are present. See docs/INTEGRATIONS.md.</p>
    </div></Card>;
  return <Card title="Connect a Shopify store" sub="You'll be sent to Shopify to approve read-only access, then brought back here.">
    <div className="ih-form">
      <div className="form-grid">
        <Field label="Store domain" htmlFor="shop" error={err} hint="Ends in .myshopify.com"><input id="shop" className="input" value={shop} onChange={e => { setShop(e.target.value); setErr(undefined); }} placeholder="my-store.myshopify.com" /></Field>
        <Field label="Display name" htmlFor="sname" hint="Optional"><input id="sname" className="input" value={name} onChange={e => setName(e.target.value)} maxLength={80} /></Field>
      </div>
      <div className="ih-actions"><Button variant="primary" loading={busy || !avail} onClick={async () => {
        if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shop.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))) { setErr("Enter your store's myshopify.com domain, e.g. my-store.myshopify.com."); return; }
        const r = await run<{ authorizeUrl: string }>("POST", "/integrations", { platform: "shopify", shop: shop.trim(), name: name.trim() });
        if (r.ok) window.location.assign(r.data.authorizeUrl); else setErr(r.error.fields?.shop ?? r.error.message);
      }}>Continue to Shopify <ExternalLink size={14} /></Button></div>
    </div>
  </Card>;
}

export default function Page() { return <Suspense><Connect /></Suspense>; }
