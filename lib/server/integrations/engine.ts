/**
 * Integration Hub engine: integration lifecycle, durable job queue + worker, inbound webhook
 * processing, outbound webhook delivery, connection testing and monitoring views.
 *
 * Queue semantics: jobs live in integration_sync_jobs. A worker claims a job by setting status
 * 'running' and a lock (locked_until). A job whose lock expires (process crashed / request
 * interrupted) is reclaimed and resumes from the saved cursor. Failures retry with exponential
 * backoff up to max_attempts. Webhook endpoints only store + enqueue, then return 200 at once.
 */
import { DEFAULT_MAPPINGS, issuesOf, mapCustomOrder, mapCustomProduct, mapShopifyOrder, mapShopifyProduct, mapWooOrder, mapWooProduct, type FieldMapping } from "./mapping";
import { upsertOrder, upsertProduct } from "./ingest";
import { currentSecret, issueApiCredentials, platformSecret, revokeAllCredentials, storePlatformSecret, type IssuedCredentials } from "./credentials";
import {
  appUrl, assertSafeUrl, PlatformError, postSigned, shopifyOrdersPage, shopifyRegisterWebhooks, shopifyVerify, wooOrdersPage, wooProductsPage, wooRegisterWebhooks, wooVerify,
} from "./platforms";
import { all, getSettings, log, newId, now, one, run, sha256, type IntegrationRow, type JobRow } from "./store";
import crypto from "node:crypto";

export type JobKind = "initial" | "scheduled" | "manual" | "webhook" | "push" | "bulk" | "retry";
const LOCK_MS = 5 * 60_000;

// ---------------- lifecycle ----------------
export interface Actor { id: string; name: string; businessId: string }

export function createCustomIntegration(a: Actor, input: { name: string; url: string; technology: string; description?: string }): { integration: IntegrationRow; credentials: IssuedCredentials } {
  const t = now(); const id = newId("int");
  run(`INSERT INTO integrations (id,business_id,platform,name,url,technology,description,status,status_message,created_by,created_at,updated_at,sync_settings)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, a.businessId, "custom", input.name, input.url, input.technology, input.description ?? null, "pending",
    "Waiting for the website to make its first authenticated request.", a.id, t, t, JSON.stringify({ importProducts: true }));
  const i = one<IntegrationRow>("SELECT * FROM integrations WHERE id = ?", id)!;
  for (const m of DEFAULT_MAPPINGS) run("INSERT INTO integration_field_mappings (integration_id,business_id,entity,target,source,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)", id, a.businessId, m.entity, m.target, m.source, t, a.id);
  const credentials = issueApiCredentials(i, a.id);
  log(i, "info", "Custom website integration created; API credentials issued", { actor: a.name });
  return { integration: i, credentials };
}

export async function createWooIntegration(a: Actor, input: { name: string; url: string; consumerKey: string; consumerSecret: string; initialDays: number }) {
  await wooVerify(input.url, input.consumerKey, input.consumerSecret); // throws PlatformError with a precise reason
  const t = now(); const id = newId("int");
  run(`INSERT INTO integrations (id,business_id,platform,name,url,technology,status,status_message,created_by,created_at,updated_at,last_verified_at,sync_settings)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, a.businessId, "woocommerce", input.name, input.url.replace(/\/$/, ""), "WooCommerce", "connected", "Credentials verified against the WooCommerce REST API.", a.id, t, t, t,
    JSON.stringify({ initialDays: input.initialDays, importProducts: true }));
  const i = one<IntegrationRow>("SELECT * FROM integrations WHERE id = ?", id)!;
  storePlatformSecret(i, "woo_keys", JSON.stringify({ ck: input.consumerKey, cs: input.consumerSecret }), a.id);
  const whSecret = crypto.randomBytes(24).toString("base64url"); storePlatformSecret(i, "webhook_secret", whSecret, a.id);
  let webhookNote = "Real-time webhooks need a public HTTPS APP_URL; scheduled sync is active instead.";
  if (appUrl()) {
    const r = await wooRegisterWebhooks(i.url, input.consumerKey, input.consumerSecret, i.id, whSecret).catch(e => [{ topic: "*", ok: false, error: (e as Error).message }]);
    webhookNote = r.every(x => x.ok) ? "Webhooks registered for order and product events." : `Some webhooks could not be registered: ${r.filter(x => !x.ok).map(x => `${x.topic} (${x.error})`).join(", ")}. Scheduled sync still runs.`;
  }
  log(i, "info", `WooCommerce connected. ${webhookNote}`, { actor: a.name });
  enqueueJob(i, "initial", { since: new Date(Date.now() - input.initialDays * 86_400_000).toISOString() }, a.name);
  return { integration: i, webhookNote };
}

export async function finishShopifyInstall(a: Actor, shop: string, name: string, token: string, scope: string) {
  const info = await shopifyVerify(shop, token);
  const t = now();
  const existing = one<IntegrationRow>("SELECT * FROM integrations WHERE business_id=? AND platform='shopify' AND url=? AND status<>'disconnected'", a.businessId, `https://${shop}`);
  const id = existing?.id ?? newId("int");
  if (existing) run("UPDATE integrations SET status='connected', status_message=?, last_verified_at=?, updated_at=? WHERE id=?", `Reauthorized · scopes: ${scope}`, t, t, id);
  else run(`INSERT INTO integrations (id,business_id,platform,name,url,technology,status,status_message,created_by,created_at,updated_at,last_verified_at,sync_settings)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, a.businessId, "shopify", name || info.name, `https://${shop}`, "Shopify", "connected", `Authorized · scopes: ${scope}`, a.id, t, t, t, JSON.stringify({ initialDays: 30 }));
  const i = one<IntegrationRow>("SELECT * FROM integrations WHERE id = ?", id)!;
  storePlatformSecret(i, "shopify_token", token, a.id);
  const wh = await shopifyRegisterWebhooks(shop, token).catch(e => [{ topic: "*", ok: false, error: (e as Error).message }]);
  log(i, wh.every(x => x.ok) ? "info" : "warn", wh.every(x => x.ok) ? "Shopify webhooks registered" : `Webhook registration issues: ${wh.filter(x => !x.ok).map(x => `${x.topic} ${x.error}`).join(", ")}`, { actor: a.name });
  if (!existing) enqueueJob(i, "initial", { since: new Date(Date.now() - getSettings(a.businessId).initialImportDays * 86_400_000).toISOString() }, a.name);
  return i;
}

export function disconnectIntegration(i: IntegrationRow, by: string) {
  const t = now();
  revokeAllCredentials(i, by);
  run("UPDATE integrations SET status='disconnected', status_message='Disconnected; credentials revoked. Imported orders are kept.', disconnected_at=?, updated_at=? WHERE id=?", t, t, i.id);
  run("UPDATE integration_sync_jobs SET status='cancelled', finished_at=? WHERE integration_id=? AND status IN ('queued','running')", t, i.id);
  run("UPDATE integration_webhook_events SET status='failed', error='integration disconnected' WHERE integration_id=? AND direction='out' AND status='pending'", i.id);
  log(i, "security", "Integration disconnected", { actor: by });
}

export function markVerified(i: IntegrationRow, how: string) {
  const t = now();
  run("UPDATE integrations SET status='connected', status_message=?, last_verified_at=?, updated_at=? WHERE id=? AND status<>'disconnected'", how, t, t, i.id);
}

// ---------------- jobs ----------------
export function enqueueJob(i: IntegrationRow, kind: JobKind, payload: unknown = null, by = "system", total?: number): JobRow {
  const id = newId("job");
  run("INSERT INTO integration_sync_jobs (id,business_id,integration_id,kind,status,run_after,payload,triggered_by,created_at,progress_total) VALUES (?,?,?,?,?,?,?,?,?,?)",
    id, i.business_id, i.id, kind, "queued", now(), payload == null ? null : JSON.stringify(payload), by, now(), total ?? null);
  kick();
  return one<JobRow>("SELECT * FROM integration_sync_jobs WHERE id = ?", id)!;
}
export function retryJob(j: JobRow, by: string) {
  if (!["failed", "partial", "cancelled"].includes(j.status)) return null;
  const i = one<IntegrationRow>("SELECT * FROM integrations WHERE id = ?", j.integration_id)!;
  if (i.status === "disconnected") return null;
  return enqueueJob(i, "retry", j.payload ? { ...JSON.parse(j.payload), retryOf: j.id } : { retryOf: j.id }, by, j.progress_total ?? undefined);
}

function claim(): JobRow | undefined {
  const t = now();
  const j = one<JobRow>(`SELECT * FROM integration_sync_jobs WHERE (status='queued' AND run_after <= ?) OR (status='running' AND locked_until < ?) ORDER BY run_after LIMIT 1`, t, t);
  if (!j) return undefined;
  const res = run("UPDATE integration_sync_jobs SET status='running', attempts=attempts+1, started_at=COALESCE(started_at, ?), locked_until=? WHERE id=? AND (status='queued' OR (status='running' AND locked_until < ?))",
    t, new Date(Date.now() + LOCK_MS).toISOString(), j.id, t);
  if (!res.changes) return undefined;
  if (j.status === "running") log({ business_id: j.business_id, id: j.integration_id }, "warn", "Resuming an interrupted sync job", { jobId: j.id });
  return one<JobRow>("SELECT * FROM integration_sync_jobs WHERE id = ?", j.id);
}

let running = false;
/** Process due jobs (and pending outbound webhooks). Safe to call often. */
export async function runDue(max = 10) {
  if (running) return; running = true;
  try {
    for (let n = 0; n < max; n++) { const j = claim(); if (!j) break; await execute(j); }
    await deliverOutbound(20);
  } finally { running = false; }
}
function kick() { if (process.env.INTEGRATIONS_WORKER !== "off") setTimeout(() => void runDue(), 0); }

type Counts = { imported: number; updated: number; skipped: number; failed: number };
const bump = (c: Counts, r: "imported" | "updated" | "skipped") => { c[r]++; };
function progress(j: JobRow, c: Counts, done: number, total?: number) {
  run("UPDATE integration_sync_jobs SET imported=?, updated=?, skipped=?, failed=?, progress_done=?, progress_total=COALESCE(?, progress_total), locked_until=? WHERE id=?",
    c.imported, c.updated, c.skipped, c.failed, done, total ?? null, new Date(Date.now() + LOCK_MS).toISOString(), j.id);
}

async function execute(j: JobRow) {
  const i = one<IntegrationRow>("SELECT * FROM integrations WHERE id = ?", j.integration_id);
  if (!i || i.status === "disconnected") { run("UPDATE integration_sync_jobs SET status='cancelled', finished_at=? WHERE id=?", now(), j.id); return; }
  const payload = j.payload ? JSON.parse(j.payload) : {};
  const c: Counts = { imported: j.imported, updated: j.updated, skipped: j.skipped, failed: j.failed };
  run("UPDATE integrations SET last_sync_at=?, updated_at=? WHERE id=?", now(), now(), i.id);
  try {
    let more = false;
    if (j.kind === "webhook") await processInbound(i, j, payload.eventId, c);
    else if (j.kind === "bulk" || j.kind === "push" || (j.kind === "retry" && payload.orders)) processBulk(i, j, payload.orders ?? [], c);
    else if (i.platform === "shopify") more = await pullShopify(i, j, payload, c);
    else if (i.platform === "woocommerce") more = await pullWoo(i, j, payload, c);
    else await requestCustomPush(i, j);
    const status = more ? "partial" : c.failed ? "partial" : "succeeded";
    run("UPDATE integration_sync_jobs SET status=?, finished_at=?, error=?, locked_until=NULL WHERE id=?", status, now(), c.failed ? `${c.failed} record(s) failed validation; see logs` : null, j.id);
    if (status === "succeeded" || c.imported + c.updated + c.skipped > 0) run("UPDATE integrations SET last_success_at=?, status=CASE WHEN status='error' THEN 'connected' ELSE status END, updated_at=? WHERE id=?", now(), now(), i.id);
    log(i, c.failed ? "warn" : "info", `${j.kind} sync ${status}: ${c.imported} new, ${c.updated} updated, ${c.skipped} unchanged, ${c.failed} failed`, { jobId: j.id });
    if (more) enqueueJob(i, j.kind === "initial" ? "initial" : "scheduled", JSON.parse(one<JobRow>("SELECT payload FROM integration_sync_jobs WHERE id=?", j.id)?.payload ?? "{}"), "system (continuation)");
  } catch (e) {
    const pe = e instanceof PlatformError ? e : null; const msg = (e as Error).message;
    const fatal = pe?.kind === "invalid_credentials" || pe?.kind === "permission_denied";
    const attempts = j.attempts;
    if (!fatal && attempts < j.max_attempts) {
      const delay = Math.min(3_600_000, (pe?.retryAfter ? pe.retryAfter * 1000 : 0) || 30_000 * 2 ** (attempts - 1));
      run("UPDATE integration_sync_jobs SET status='queued', run_after=?, error=?, locked_until=NULL WHERE id=?", new Date(Date.now() + delay).toISOString(), msg, j.id);
      log(i, "warn", `Sync attempt ${attempts} failed (${msg}); retrying in ${Math.round(delay / 1000)}s`, { jobId: j.id });
    } else {
      run("UPDATE integration_sync_jobs SET status='failed', error=?, finished_at=?, locked_until=NULL WHERE id=?", msg, now(), j.id);
      if (fatal) run("UPDATE integrations SET status='error', status_message=?, updated_at=? WHERE id=?", msg, now(), now(), i.id);
      log(i, "error", `Sync failed: ${msg}`, { jobId: j.id });
      const { queueOutbound } = await import("./ingest"); queueOutbound(i, "sync.failed", { job_id: j.id, error: msg });
    }
  }
}

function processBulk(i: IntegrationRow, j: JobRow, orders: unknown[], c: Counts) {
  const maps = mappingsOf(i.id);
  const start = j.progress_done;
  for (let k = start; k < orders.length; k++) {
    const p = mapCustomOrder(orders[k], maps);
    if (!p.success) { c.failed++; log(i, "error", `Row ${k + 1}: ${issuesOf(p.error).map(x => `${x.field}: ${x.message}`).join("; ")}`, { jobId: j.id }); }
    else bump(c, upsertOrder(i, p.data, { jobId: j.id }).result);
    if ((k + 1) % 50 === 0 || k === orders.length - 1) progress(j, c, k + 1, orders.length);
  }
}

async function pullShopify(i: IntegrationRow, j: JobRow, payload: { since?: string; pageUrl?: string }, c: Counts) {
  const token = platformSecret(i.id, "shopify_token"); if (!token) throw new PlatformError("invalid_credentials", "No Shopify access token stored. Reconnect the store.");
  const shop = i.url.replace(/^https:\/\//, ""); const max = getSettings(i.business_id).maxOrdersPerSync;
  let since = payload.since ?? i.cursor ?? undefined; let pageUrl = payload.pageUrl; let done = j.progress_done; let maxSeen = since;
  while (done < max) {
    const page = await shopifyOrdersPage(shop, token, { since, pageUrl });
    for (const raw of page.orders) {
      const p = mapShopifyOrder(raw);
      if (!p.success) { c.failed++; log(i, "error", `Shopify order ${String(raw.id)}: ${issuesOf(p.error).map(x => `${x.field}: ${x.message}`).join("; ")}`, { jobId: j.id }); continue; }
      bump(c, upsertOrder(i, p.data, { jobId: j.id }).result);
      const u = p.data.updated_at?.toISOString(); if (u && (!maxSeen || u > maxSeen)) maxSeen = u;
    }
    done += page.orders.length; progress(j, c, done);
    if (maxSeen) run("UPDATE integrations SET cursor=? WHERE id=?", maxSeen, i.id); // resume point if interrupted
    if (!page.next) return false;
    pageUrl = page.next; since = undefined;
    run("UPDATE integration_sync_jobs SET payload=? WHERE id=?", JSON.stringify({ pageUrl }), j.id);
  }
  return true;
}

async function pullWoo(i: IntegrationRow, j: JobRow, payload: { since?: string; page?: number; products?: boolean }, c: Counts) {
  const keys = platformSecret(i.id, "woo_keys"); if (!keys) throw new PlatformError("invalid_credentials", "No WooCommerce keys stored. Reconnect the store.");
  const { ck, cs } = JSON.parse(keys) as { ck: string; cs: string }; const max = getSettings(i.business_id).maxOrdersPerSync;
  // Overlap the cursor by 5 minutes; duplicates are harmless because ingestion is idempotent.
  const since = payload.since ?? (i.cursor ? new Date(Date.parse(i.cursor) - 300_000).toISOString().slice(0, 19) : undefined);
  let page = payload.page ?? 1; let done = j.progress_done; let maxSeen = i.cursor ?? undefined;
  while (done < max) {
    const r = await wooOrdersPage(i.url, ck, cs, { since: since?.slice(0, 19), page });
    for (const raw of r.orders) {
      const p = mapWooOrder(raw);
      if (!p.success) { c.failed++; log(i, "error", `WooCommerce order ${String(raw.id)}: ${issuesOf(p.error).map(x => `${x.field}: ${x.message}`).join("; ")}`, { jobId: j.id }); continue; }
      bump(c, upsertOrder(i, p.data, { jobId: j.id }).result);
      const u = p.data.updated_at?.toISOString(); if (u && (!maxSeen || u > maxSeen)) maxSeen = u;
    }
    done += r.orders.length; progress(j, c, done);
    if (maxSeen) run("UPDATE integrations SET cursor=? WHERE id=?", maxSeen, i.id);
    if (page >= r.totalPages || !r.orders.length) break;
    page++; run("UPDATE integration_sync_jobs SET payload=? WHERE id=?", JSON.stringify({ since, page }), j.id);
  }
  if (done >= max) return true;
  if (j.kind === "initial" || j.kind === "manual") {
    let pp = 1;
    for (;;) { const r = await wooProductsPage(i.url, ck, cs, pp); for (const raw of r.products) { const p = mapWooProduct(raw); if (p.success) upsertProduct(i, p.data); } if (pp >= r.totalPages || !r.products.length) break; pp++; }
  }
  return false;
}

/** Custom websites push data; "Sync now" asks the website (via its webhook endpoint) to push. */
async function requestCustomPush(i: IntegrationRow, j: JobRow) {
  if (!i.outbound_url) throw new PlatformError("not_found", "Custom websites push orders to MarginX. To use Sync Now, configure a webhook endpoint on your website so MarginX can ask it to resend recent orders.");
  const secret = currentSecret(i.id); if (!secret) throw new PlatformError("invalid_credentials", "No active API secret to sign the request.");
  const body = JSON.stringify({ id: newId("evt"), type: "sync.requested", created_at: now(), integration_id: i.id, data: { since: i.last_success_at ?? null, job_id: j.id } });
  const res = await postSigned(i.outbound_url, secret, body, "sync.requested");
  if (!res.ok) throw new PlatformError(res.status === 401 || res.status === 403 ? "permission_denied" : "invalid_response", `Website answered HTTP ${res.status} to sync.requested.`);
  log(i, "info", "Asked the website to push recent orders (sync.requested delivered)", { jobId: j.id });
}

// ---------------- inbound webhooks ----------------
export function recordInbound(i: IntegrationRow, providerEventId: string, topic: string, rawBody: string): { duplicate: boolean; id: string } {
  const id = newId("whe");
  const r = run(`INSERT OR IGNORE INTO integration_webhook_events (id,business_id,integration_id,direction,provider_event_id,topic,status,payload,payload_hash,received_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?)`, id, i.business_id, i.id, "in", providerEventId.slice(0, 200), topic.slice(0, 80), "received", rawBody.slice(0, 1_000_000), sha256(rawBody), now());
  if (!r.changes) { log(i, "info", `Duplicate webhook ${providerEventId} (${topic}) ignored`); return { duplicate: true, id }; }
  enqueueJob(i, "webhook", { eventId: id }, `webhook:${topic}`);
  return { duplicate: false, id };
}
async function processInbound(i: IntegrationRow, j: JobRow, eventId: string, c: Counts) {
  const ev = one<{ id: string; topic: string; payload: string; status: string }>("SELECT id, topic, payload, status FROM integration_webhook_events WHERE id = ?", eventId);
  if (!ev || ev.status === "processed") return;
  run("UPDATE integration_webhook_events SET status='processing', attempts=attempts+1 WHERE id=?", ev.id);
  try {
    const body = JSON.parse(ev.payload); const topic = ev.topic;
    if (/product/.test(topic)) {
      const p = i.platform === "shopify" ? mapShopifyProduct(body) : i.platform === "woocommerce" ? mapWooProduct(body) : mapCustomProduct(body, mappingsOf(i.id));
      if (p.success) upsertProduct(i, p.data); else throw new Error(issuesOf(p.error).map(x => x.message).join("; "));
    } else if (i.platform === "woocommerce" && topic === "order.deleted") {
      // Woo sends only {id}; mark the order cancelled rather than deleting financial history.
      run("UPDATE integration_orders SET status='Cancelled', external_status='deleted', version=version+1, updated_at=? WHERE integration_id=? AND external_order_id=?", now(), i.id, String(body.id));
    } else {
      const p = i.platform === "shopify" ? mapShopifyOrder(body) : i.platform === "woocommerce" ? mapWooOrder(body) : mapCustomOrder(body, mappingsOf(i.id));
      if (!p.success) throw new Error(issuesOf(p.error).map(x => `${x.field}: ${x.message}`).join("; "));
      bump(c, upsertOrder(i, p.data, { jobId: j.id }).result);
    }
    run("UPDATE integration_webhook_events SET status='processed', processed_at=?, error=NULL WHERE id=?", now(), ev.id);
  } catch (e) {
    c.failed++;
    run("UPDATE integration_webhook_events SET status='failed', error=? WHERE id=?", (e as Error).message.slice(0, 500), ev.id);
    log(i, "error", `Webhook ${ev.topic} could not be processed: ${(e as Error).message}`, { jobId: j.id });
  }
}

// ---------------- outbound webhooks (custom websites) ----------------
async function deliverOutbound(max: number) {
  const due = all<{ id: string; integration_id: string; topic: string; payload: string; attempts: number }>(
    "SELECT id, integration_id, topic, payload, attempts FROM integration_webhook_events WHERE direction='out' AND status='pending' AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT ?", now(), max);
  for (const ev of due) {
    const i = one<IntegrationRow>("SELECT * FROM integrations WHERE id=?", ev.integration_id); const secret = currentSecret(ev.integration_id);
    if (!i?.outbound_url || !secret || i.status === "disconnected") { run("UPDATE integration_webhook_events SET status='failed', error='no endpoint or credentials' WHERE id=?", ev.id); continue; }
    let err: string | null = null;
    try { const r = await postSigned(i.outbound_url, secret, ev.payload, ev.topic); if (!r.ok) err = `HTTP ${r.status}`; } catch (e) { err = (e as Error).message; }
    const attempts = ev.attempts + 1; const maxA = getSettings(i.business_id).webhookRetryMax;
    if (!err) run("UPDATE integration_webhook_events SET status='delivered', attempts=?, processed_at=?, error=NULL WHERE id=?", attempts, now(), ev.id);
    else run("UPDATE integration_webhook_events SET status=?, attempts=?, error=?, next_attempt_at=? WHERE id=?", attempts >= maxA ? "failed" : "pending", attempts, err.slice(0, 300),
      new Date(Date.now() + Math.min(6 * 3_600_000, 60_000 * 2 ** attempts)).toISOString(), ev.id);
  }
}
export function retryWebhookEvent(businessId: string, id: string) {
  return run("UPDATE integration_webhook_events SET status = CASE direction WHEN 'out' THEN 'pending' ELSE status END, next_attempt_at=? WHERE id=? AND business_id=? AND status='failed'", now(), id, businessId).changes > 0
    && (() => { const ev = one<{ direction: string; integration_id: string; id: string }>("SELECT direction, integration_id, id FROM integration_webhook_events WHERE id=?", id)!;
      if (ev.direction === "in") { const i = one<IntegrationRow>("SELECT * FROM integrations WHERE id=?", ev.integration_id)!; run("UPDATE integration_webhook_events SET status='received' WHERE id=?", id); enqueueJob(i, "webhook", { eventId: id }, "manual retry"); }
      else kick(); return true; })();
}

// ---------------- connection test (real requests only) ----------------
export type TestOutcome = "connected" | "invalid_credentials" | "unreachable" | "invalid_response" | "permission_denied" | "not_configured";
export async function testConnection(i: IntegrationRow): Promise<{ outcome: TestOutcome; message: string; latencyMs?: number }> {
  const t0 = Date.now();
  const done = (outcome: TestOutcome, message: string) => {
    if (outcome === "connected") markVerified(i, `Test connection succeeded ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`);
    else if (outcome !== "not_configured") run("UPDATE integrations SET status=CASE WHEN status='connected' THEN 'error' ELSE status END, status_message=?, updated_at=? WHERE id=?", message, now(), i.id);
    log(i, outcome === "connected" ? "info" : "warn", `Test connection: ${outcome} · ${message}`);
    return { outcome, message, latencyMs: Date.now() - t0 };
  };
  try {
    if (i.platform === "shopify") { const tok = platformSecret(i.id, "shopify_token"); if (!tok) return done("invalid_credentials", "No access token stored. Reconnect the store."); const s = await shopifyVerify(i.url.replace(/^https:\/\//, ""), tok); return done("connected", `Shopify store “${s.name}” responded.`); }
    if (i.platform === "woocommerce") { const k = platformSecret(i.id, "woo_keys"); if (!k) return done("invalid_credentials", "No API keys stored."); const { ck, cs } = JSON.parse(k); await wooVerify(i.url, ck, cs); return done("connected", "WooCommerce REST API accepted the stored keys."); }
    if (!i.outbound_url) return done("not_configured", "MarginX can't call this website yet. Add a webhook endpoint URL, or send a signed POST /verify from your server to confirm the credentials.");
    const secret = currentSecret(i.id); if (!secret) return done("invalid_credentials", "No active API secret. Rotate credentials first.");
    const body = JSON.stringify({ id: newId("evt"), type: "test.ping", created_at: now(), integration_id: i.id, data: {} });
    const res = await postSigned(i.outbound_url, secret, body, "test.ping");
    if (res.status === 401 || res.status === 403) return done("permission_denied", `Website rejected the signed ping (HTTP ${res.status}). Check that it verifies X-MarginX-Signature with the current API secret.`);
    if (!res.ok) return done("invalid_response", `Website answered HTTP ${res.status}. It must reply 2xx.`);
    const j = await res.json().catch(() => null) as { ok?: unknown } | null;
    if (!j || j.ok !== true) return done("invalid_response", 'Website replied, but not with JSON {"ok": true}.');
    return done("connected", "Website verified the signature and answered {\"ok\": true}.");
  } catch (e) {
    const pe = e instanceof PlatformError ? e : new PlatformError("unreachable", (e as Error).message);
    return done(pe.kind === "not_found" || pe.kind === "rate_limited" ? "invalid_response" : pe.kind, pe.message);
  }
}
export { assertSafeUrl };

// ---------------- mappings ----------------
export function mappingsOf(integrationId: string): FieldMapping[] {
  return all<FieldMapping>("SELECT entity, target, source FROM integration_field_mappings WHERE integration_id = ?", integrationId);
}

// ---------------- scheduler (in-process; /api/v1/integrations/cron covers serverless) ----------------
const G = globalThis as unknown as { __mxIntegrationTimer?: ReturnType<typeof setInterval> };
export function scheduleTick() {
  for (const i of all<IntegrationRow>("SELECT * FROM integrations WHERE status='connected' AND platform IN ('shopify','woocommerce')")) {
    const mins = getSettings(i.business_id).scheduledSyncMinutes;
    const busy = one("SELECT 1 FROM integration_sync_jobs WHERE integration_id=? AND status IN ('queued','running')", i.id);
    if (!busy && (!i.last_sync_at || Date.now() - Date.parse(i.last_sync_at) > mins * 60_000)) enqueueJob(i, "scheduled", null, "scheduler");
  }
  return runDue(25);
}
export function ensureWorker() {
  if (process.env.INTEGRATIONS_WORKER === "off" || G.__mxIntegrationTimer) return;
  G.__mxIntegrationTimer = setInterval(() => { void scheduleTick().catch(() => {}); }, 20_000);
  G.__mxIntegrationTimer.unref?.();
}
