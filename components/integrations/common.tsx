"use client";
import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, CheckCircle2, Copy, Eye, EyeOff, Globe, Loader2, PlugZap, RefreshCcw, ShieldAlert, Unplug, WifiOff, XCircle } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { JOB_TONE, PLATFORM_LABEL, STATUS_LABEL, STATUS_TONE, useHubMutation, type Credentials, type IntegrationView, type JobView, type Platform } from "@/lib/integrations/client";
import { Badge, Button, Field, Modal } from "@/components/ui";
import "@/app/integrations.css";

export const ago = (iso: string | null) => {
  if (!iso) return "Never";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};
export const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";

const MARK: Record<Platform, { bg: string; text: string }> = { shopify: { bg: "#95bf47", text: "S" }, woocommerce: { bg: "#7f54b3", text: "W" }, custom: { bg: "var(--accent)", text: "</>" } };
export function PlatformMark({ p, size = 36 }: { p: Platform; size?: number }) {
  return <span className="ih-mark" style={{ width: size, height: size, background: MARK[p].bg, fontSize: p === "custom" ? size * 0.32 : size * 0.45 }} aria-label={PLATFORM_LABEL[p]}>{MARK[p].text}</span>;
}
export const IntStatusBadge = ({ s }: { s: IntegrationView["status"] }) => <Badge tone={STATUS_TONE[s]} dot>{STATUS_LABEL[s]}</Badge>;
export const JobStatusBadge = ({ s }: { s: string }) => <Badge tone={JOB_TONE[s] ?? ""} dot>{s[0].toUpperCase() + s.slice(1)}</Badge>;

export function JobProgress({ j }: { j: JobView }) {
  const pct = j.progressTotal ? Math.min(100, Math.round(j.progressDone / j.progressTotal * 100)) : null;
  return <div className="ih-progress" role="progressbar" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={`${j.kind} sync progress`}>
    <i className={pct === null ? "indet" : ""} style={pct === null ? undefined : { width: `${pct}%` }} />
  </div>;
}

/** Connection card (Connected Websites + dashboard). */
export function ConnectionCard({ i, onChanged }: { i: IntegrationView; onChanged: () => void }) {
  const { session } = useAuth(); const role = session?.user.role;
  const { run, busy } = useHubMutation(); const [disc, setDisc] = useState(false);
  const live = i.status !== "disconnected";
  return (
    <article className={`ih-card ${i.status}`}>
      <header>
        <PlatformMark p={i.platform} />
        <div className="ih-card-id"><b title={i.name}>{i.name}</b><span>{PLATFORM_LABEL[i.platform]}{i.technology ? ` · ${i.technology}` : ""}</span></div>
        <IntStatusBadge s={i.status} />
      </header>
      <a className="ih-url" href={i.url} target="_blank" rel="noopener noreferrer"><Globe size={13} />{i.url.replace(/^https?:\/\//, "")}</a>
      {i.statusMessage && i.status !== "connected" && <p className={`ih-msg ${i.status === "error" ? "neg" : ""}`}>{i.statusMessage}</p>}
      <dl className="ih-stats">
        <div><dt>Last successful sync</dt><dd>{ago(i.lastSuccessAt)}</dd></div>
        <div><dt>Orders synced</dt><dd>{i.stats.orders.toLocaleString()}</dd></div>
        <div><dt>Sync errors (24 h)</dt><dd className={i.stats.syncErrors ? "neg" : ""}>{i.stats.syncErrors}</dd></div>
        <div><dt>Pending jobs</dt><dd>{i.stats.pendingJobs}</dd></div>
      </dl>
      <footer>
        <Link className="btn sm primary" href={`/integrations/websites?id=${i.id}`}>Manage connection</Link>
        {live && ["admin", "ops"].includes(role ?? "") && i.status === "connected" &&
          <Button size="sm" icon={<RefreshCcw size={14} />} loading={busy} onClick={async () => { const r = await run("POST", `/integrations/${i.id}/sync`, undefined, "Sync queued"); if (r.ok) onChanged(); }}>Sync now</Button>}
        {live && role === "admin" && <Button size="sm" variant="ghost" icon={<Unplug size={14} />} onClick={() => setDisc(true)}>Disconnect</Button>}
      </footer>
      {disc && <DisconnectModal i={i} onClose={() => setDisc(false)} onDone={() => { setDisc(false); onChanged(); }} />}
    </article>
  );
}

export function DisconnectModal({ i, onClose, onDone }: { i: IntegrationView; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useHubMutation(); const [typed, setTyped] = useState("");
  return <Modal title={`Disconnect ${i.name}?`} sub="Stops all syncing for this connection." onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={typed.trim() !== i.name} onClick={async () => { const r = await run("POST", `/integrations/${i.id}/disconnect`, undefined, "Disconnected"); if (r.ok) onDone(); }}>Disconnect</Button></>}>
    <div style={{ display: "grid", gap: 12 }}>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, display: "grid", gap: 4 }}>
        {i.platform === "custom" && <li>All API keys for this website are <b>revoked immediately</b>; its requests will get 401.</li>}
        {i.platform !== "custom" && <li>Stored platform credentials are revoked and webhooks are ignored.</li>}
        <li>Queued sync jobs are cancelled.</li>
        <li><b>Orders already imported stay</b> in MarginX with their history and reconciliation results.</li>
      </ul>
      <Field label={`Type “${i.name}” to confirm`} htmlFor="dconf"><input id="dconf" className="input" value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" /></Field>
    </div>
  </Modal>;
}

/** One-time credential reveal with copy buttons and storage guidance. */
export function CredentialsReveal({ c, appUrl }: { c: Credentials; appUrl?: string | null }) {
  const [show, setShow] = useState(false); const [copied, setCopied] = useState<string | null>(null);
  const copy = async (k: string, v: string) => { try { await navigator.clipboard.writeText(v); setCopied(k); setTimeout(() => setCopied(null), 1500); } catch { /* clipboard blocked */ } };
  const env = `MARGINX_API_BASE=${appUrl ?? (typeof window !== "undefined" ? window.location.origin : "")}/api/v1/integrations\nMARGINX_INTEGRATION_ID=${c.integration_id}\nMARGINX_API_KEY=${c.api_key}\nMARGINX_API_SECRET=${c.api_secret}`;
  const row = (k: string, label: string, v: string, secret = false) => <div className="ih-cred">
    <span>{label}</span>
    <code>{secret && !show ? "•".repeat(Math.min(40, v.length)) : v}</code>
    <span className="ih-cred-btns">
      {secret && <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? "Hide secret" : "Show secret"}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</button>}
      <button type="button" onClick={() => copy(k, v)} aria-label={`Copy ${label}`}>{copied === k ? <Check size={14} /> : <Copy size={14} />}</button>
    </span>
  </div>;
  return <div className="ih-reveal">
    <div className="alert warn"><ShieldAlert size={16} style={{ flex: "none", marginTop: 2 }} /><span><b>Copy these now. The API key and secret are shown only once.</b> MarginX stores only a hash of the key and an encrypted secret; nobody, including admins, can display them again. If they're lost, rotate the credentials.</span></div>
    {row("id", "Integration ID", c.integration_id)}
    {row("key", "API key", c.api_key)}
    {row("secret", "API secret", c.api_secret, true)}
    <div className="ih-env">
      <div><b>Put them in your website's server environment</b> (<code>.env</code>, hosting dashboard or secret manager):</div>
      <pre>{env.replace(c.api_secret, show ? c.api_secret : "•".repeat(20))}</pre>
      <Button size="sm" icon={copied === "env" ? <Check size={14} /> : <Copy size={14} />} onClick={() => copy("env", env)}>Copy as .env</Button>
      <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>Never put these in React/browser code, a public Git repo, or localStorage. Only your website's backend should call MarginX.</p>
    </div>
  </div>;
}

export type TestOutcome = "connected" | "invalid_credentials" | "unreachable" | "invalid_response" | "permission_denied" | "not_configured";
const OUTCOME: Record<TestOutcome, [string, string, React.ReactNode]> = {
  connected: ["Connected successfully", "pos", <CheckCircle2 key="i" size={18} />],
  invalid_credentials: ["Invalid credentials", "neg", <XCircle key="i" size={18} />],
  unreachable: ["Website unreachable", "neg", <WifiOff key="i" size={18} />],
  invalid_response: ["Invalid API response", "neg", <AlertTriangle key="i" size={18} />],
  permission_denied: ["Permission denied", "neg", <ShieldAlert key="i" size={18} />],
  not_configured: ["Nothing to test yet", "warn", <AlertTriangle key="i" size={18} />],
};
/** Runs a REAL verification request on the server and shows its genuine outcome. */
export function TestConnection({ id, onDone }: { id: string; onDone?: () => void }) {
  const { run, busy } = useHubMutation(); const [res, setRes] = useState<{ outcome: TestOutcome; message: string; latencyMs?: number } | null>(null);
  return <div style={{ display: "grid", gap: 10 }}>
    <div><Button icon={busy ? <Loader2 size={15} className="spin" /> : <PlugZap size={15} />} disabled={busy} onClick={async () => {
      setRes(null); const r = await run<{ outcome: TestOutcome; message: string; latencyMs?: number }>("POST", `/integrations/${id}/test`); if (r.ok) { setRes(r.data); onDone?.(); }
    }}>{busy ? "Testing…" : "Test connection"}</Button></div>
    {res && <div className={`ih-test ${OUTCOME[res.outcome][1]}`} role="status">{OUTCOME[res.outcome][2]}<div><b>{OUTCOME[res.outcome][0]}</b><span>{res.message}{res.latencyMs != null ? ` · ${res.latencyMs} ms` : ""}</span></div></div>}
  </div>;
}
