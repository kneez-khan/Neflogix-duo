/**
 * /api/v1/integrations/* dispatcher.
 *
 * Two authentication modes:
 *  - Website API (custom websites): API key + HMAC signature (see credentials.ts). Business derived from the key.
 *  - Portal (Integration Hub UI): MarginX session (lib/server/security.ts) + role checks:
 *      manage (connect, credentials, mappings, settings, disconnect): admin
 *      operate (sync now, retry, test connection): admin, ops
 *      view (dashboards, history, logs): admin, finance, ops
 *  - Platform webhooks: Shopify / WooCommerce signatures. Cron: CRON_SECRET bearer.
 */
import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, type AuthUser } from "@/lib/server/security";
import { businessKeyForUser } from "@/lib/server/db";
import type { Role } from "@/lib/types";
import { authenticateApiRequest, listApiKeys, platformSecret, revokeKey, rotateApiCredentials } from "./credentials";
import {
  createCustomIntegration, createWooIntegration, disconnectIntegration, enqueueJob, ensureWorker, finishShopifyInstall, mappingsOf, markVerified, recordInbound, retryJob,
  retryWebhookEvent, runDue, scheduleTick, testConnection, type Actor,
} from "./engine";
import { idempotencyLookup, idempotencyStore, OUTBOUND_EVENTS, upsertOrder, upsertProduct } from "./ingest";
import { issuesOf, ITEM_TARGETS, mapCustomOrder, mapCustomProduct, ORDER_TARGETS, PRODUCT_TARGETS, validSourcePath } from "./mapping";
import { assertSafeUrl, normalizeShop, PlatformError, shopifyAuthorizeUrl, shopifyConfigured, shopifyExchangeCode, verifyShopifyQueryHmac, verifyShopifyWebhook, verifyWooWebhook } from "./platforms";
import { all, getIntegration, getSettings, log, newId, now, one, run, saveSettings, sha256, type IntegrationRow, type JobRow } from "./store";
import { dashboard, integrationView, jobView, listEvents, listJobs, listLogs, listOrders, platformAvailability, usage } from "./views";

/** Demo tenancy: every portal user belongs to one business. Production: from the JWT business_id claim. */
export const businessOf = (u: AuthUser) => process.env.DEFAULT_BUSINESS_ID || businessKeyForUser(u.id);
const MANAGE: Role[] = ["admin"], OPERATE: Role[] = ["admin", "ops"], VIEW: Role[] = ["admin", "finance", "ops"];
const LIMITS = { default: 256 * 1024, bulk: 5 * 1024 * 1024, products: 1024 * 1024 };

const err = (status: number, code: string, message: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>) =>
  NextResponse.json({ error: { code, message, requestId: `req_${crypto.randomBytes(5).toString("hex")}`, ...extra } }, { status, headers });
const ok = (data: unknown, status = 200) => NextResponse.json(data, { status });
function parse(raw: string): { ok: true; value: unknown } | { ok: false } {
  if (!raw.trim()) return { ok: true, value: {} };
  try { return { ok: true, value: JSON.parse(raw) }; } catch { return { ok: false }; }
}
const zodErr = (e: z.ZodError) => err(400, "VALIDATION_ERROR", e.issues[0]?.message ?? "Invalid request.", { issues: issuesOf(e) });

export async function dispatch(req: NextRequest, segs: string[]): Promise<NextResponse> {
  ensureWorker();
  const [a, b, c, d] = segs; const m = req.method;
  try {
    // ----- platform webhooks / OAuth / cron (own authentication) -----
    if (a === "shopify" && b === "webhooks" && m === "POST") return shopifyWebhook(req);
    if (a === "shopify" && b === "callback" && m === "GET") return shopifyCallback(req);
    if (a === "woocommerce" && b === "webhooks" && c && m === "POST") return wooWebhook(req, c);
    if (a === "cron") return cron(req);

    // ----- portal (session) -----
    if (a === "hub" || a === "connect" || (a === "sync" && m === "POST" && !req.headers.get("x-marginx-integration"))) return portal(req, a === "hub" ? segs.slice(1) : segs);

    // ----- website API (API key + signature) -----
    return websiteApi(req, a, b, c, d);
  } catch (e) {
    console.error("[integrations]", e);
    return err(500, "INTERNAL", "Unexpected error.");
  }
}

// =====================================================================
// Website API
// =====================================================================
const OrdersBody = z.union([z.object({ order: z.unknown() }), z.record(z.string(), z.unknown())]);
const BulkBody = z.object({ orders: z.array(z.unknown()).min(1).max(2000, "Send at most 2,000 orders per bulk request.") });
const ProductsBody = z.object({ products: z.array(z.unknown()).min(1).max(1000, "Send at most 1,000 products per request.") });
const OutboundBody = z.object({ url: z.string().trim().url().max(500), events: z.array(z.enum([...OUTBOUND_EVENTS])).min(1).default([...OUTBOUND_EVENTS]) });
const RotateBody = z.object({ grace_hours: z.number().int().min(0).max(168).default(24) });

async function websiteApi(req: NextRequest, a?: string, b?: string, c?: string, _d?: string): Promise<NextResponse> {
  const t0 = Date.now(); const m = req.method;
  const kind = a === "orders" && b === "bulk" ? "bulk" : a === "products" ? "products" : "default";
  const raw = await req.text();
  if (Buffer.byteLength(raw) > LIMITS[kind]) return err(413, "PAYLOAD_TOO_LARGE", `Request body exceeds ${LIMITS[kind] / 1024} KB.`);
  const auth = authenticateApiRequest({ authorization: req.headers.get("authorization"), integration: req.headers.get("x-marginx-integration"), timestamp: req.headers.get("x-marginx-timestamp"), signature: req.headers.get("x-marginx-signature") }, raw);
  const endpoint = "/" + [a, b].filter(Boolean).join("/");
  const record = (res: NextResponse, i?: IntegrationRow) => {
    if (i) run("INSERT INTO integration_api_usage (id,business_id,integration_id,method,endpoint,status,latency_ms,ip,at) VALUES (?,?,?,?,?,?,?,?,?)",
      newId("use"), i.business_id, i.id, m, endpoint, res.status, Date.now() - t0, (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null, now());
    return res;
  };
  if (!auth.ok) return record(err(auth.status, auth.code, auth.message, {}, auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : undefined), auth.integration);
  const i = auth.integration;
  const body = parse(raw); if (!body.ok) return record(err(400, "INVALID_JSON", "Request body must be valid JSON."), i);

  // Idempotency-Key (POST only): same key + same body → same stored response; same key + different body → 409.
  const idem = m === "POST" ? req.headers.get("idempotency-key") : null;
  const reqHash = sha256(`${m} ${endpoint} ${raw}`);
  if (idem) {
    if (!/^[\w.:-]{8,100}$/.test(idem)) return record(err(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be 8–100 characters [A-Za-z0-9_.:-]."), i);
    const hit = idempotencyLookup(i.id, idem, reqHash);
    if (hit === "conflict") return record(err(409, "IDEMPOTENCY_CONFLICT", "This Idempotency-Key was already used with a different request body."), i);
    if (hit) { const r = NextResponse.json(hit.body, { status: hit.status, headers: { "Idempotent-Replay": "true" } }); return record(r, i); }
  }
  const done = (status: number, data: unknown) => { if (idem && status < 500) idempotencyStore(i.id, idem, reqHash, status, data); return record(ok(data, status), i); };
  const firstContact = () => { if (i.status === "pending" || i.status === "error") markVerified(i, "Verified by an authenticated, signed request from the website."); };

  if (a === "verify" && m === "POST") {
    firstContact(); log(i, "info", "Website verified its credentials (POST /verify)");
    return done(200, { ok: true, integration_id: i.id, name: i.name, status: "connected", server_time: now() });
  }
  if (a === "status" && m === "GET") {
    const v = integrationView(one<IntegrationRow>("SELECT * FROM integrations WHERE id=?", i.id)!);
    return record(ok({ integration_id: v.id, name: v.name, status: v.status, last_success_at: v.lastSuccessAt, orders: v.stats.orders, products: v.stats.products, pending_jobs: v.stats.pendingJobs, webhook_url: v.outboundUrl }), i);
  }
  if (a === "orders" && !b && m === "POST") {
    const p = OrdersBody.safeParse(body.value); if (!p.success) return record(zodErr(p.error), i);
    const src = "order" in (p.data as object) ? (p.data as { order: unknown }).order : p.data;
    const mapped = mapCustomOrder(src, mappingsOf(i.id));
    if (!mapped.success) { log(i, "warn", `Rejected order: ${issuesOf(mapped.error).map(x => `${x.field}: ${x.message}`).join("; ")}`); return record(zodErr(mapped.error), i); }
    firstContact();
    const r = upsertOrder(i, mapped.data);
    run("UPDATE integrations SET last_sync_at=?, last_success_at=?, updated_at=? WHERE id=?", now(), now(), now(), i.id);
    return done(r.result === "imported" ? 201 : 200, { result: r.result, order: { id: r.order.id, external_order_id: r.order.external_order_id, order_number: r.order.order_number, marginx_status: r.order.status, cod_amount: r.order.cod_amount, version: r.order.version }, warnings: r.warnings });
  }
  if (a === "orders" && !b && m === "GET") {
    const q = req.nextUrl.searchParams; const limit = Math.min(200, Math.max(1, Number(q.get("limit")) || 50));
    const rows = listOrders(i.business_id, { integrationId: i.id, since: q.get("updated_after") ?? undefined, limit }).map(o => ({ external_order_id: o.externalOrderId, order_number: o.orderNumber, marginx_status: o.status, external_status: o.externalStatus, cod_amount: o.codAmount, total: o.total, currency: o.currency, version: o.version, updated_at: o.updatedAt }));
    return record(ok({ orders: rows, next_updated_after: rows.at(-1)?.updated_at ?? null }), i);
  }
  if (a === "orders" && b === "bulk" && m === "POST") {
    const p = BulkBody.safeParse(body.value); if (!p.success) return record(zodErr(p.error), i);
    firstContact();
    const job = enqueueJob(i, "bulk", { orders: p.data.orders }, "api:bulk", p.data.orders.length);
    return done(202, { job_id: job.id, status: job.status, total: p.data.orders.length, status_url: `/api/v1/integrations/sync-history?job_id=${job.id}` });
  }
  if (a === "products" && m === "POST") {
    const p = ProductsBody.safeParse(body.value); if (!p.success) return record(zodErr(p.error), i);
    firstContact(); const maps = mappingsOf(i.id); const res = { imported: 0, updated: 0, skipped: 0, failed: [] as { index: number; issues: unknown }[] };
    p.data.products.forEach((x, k) => { const mp = mapCustomProduct(x, maps); if (!mp.success) res.failed.push({ index: k, issues: issuesOf(mp.error) }); else res[upsertProduct(i, mp.data)]++; });
    return done(res.failed.length && !res.imported && !res.updated && !res.skipped ? 400 : 200, res);
  }
  if (a === "webhooks" && m === "POST") {
    const p = OutboundBody.safeParse(body.value); if (!p.success) return record(zodErr(p.error), i);
    try { await assertSafeUrl(p.data.url); } catch (e) { return record(err(400, "VALIDATION_ERROR", (e as Error).message), i); }
    run("UPDATE integrations SET outbound_url=?, outbound_events=?, updated_at=? WHERE id=?", p.data.url, JSON.stringify(p.data.events), now(), i.id);
    log(i, "info", `Webhook endpoint set to ${p.data.url} (${p.data.events.join(", ")})`, { actor: "website" });
    return done(200, { ok: true, url: p.data.url, events: p.data.events });
  }
  if (a === "sync-history" && m === "GET") {
    const jobId = req.nextUrl.searchParams.get("job_id");
    const jobs = (jobId ? all<JobRow>("SELECT * FROM integration_sync_jobs WHERE id=? AND integration_id=?", jobId, i.id) : all<JobRow>("SELECT * FROM integration_sync_jobs WHERE integration_id=? ORDER BY created_at DESC LIMIT 50", i.id)).map(jobView);
    return record(ok({ jobs }), i);
  }
  if (a === "sync" && m === "POST") {
    const job = enqueueJob(i, "manual", null, "api:sync"); return done(202, { job_id: job.id, status: job.status });
  }
  if (a === "credentials" && b === "rotate" && m === "POST") {
    const p = RotateBody.safeParse(body.value); if (!p.success) return record(zodErr(p.error), i);
    const cr = rotateApiCredentials(i, "website (API)", p.data.grace_hours);
    return record(ok({ integration_id: cr.integrationId, api_key: cr.apiKey, api_secret: cr.apiSecret, previous_key_valid_until: p.data.grace_hours ? new Date(Date.now() + p.data.grace_hours * 3_600_000).toISOString() : null, warning: "Store these now. The secret is never shown again." }), i);
  }
  if (a === "disconnect" && m === "POST") { disconnectIntegration(i, "website (API)"); return record(ok({ ok: true, status: "disconnected" }), i); }
  void c;
  return record(err(404, "NOT_FOUND", `No endpoint ${m} /api/v1/integrations${endpoint}.`), i);
}

// =====================================================================
// Portal (Integration Hub UI)
// =====================================================================
const CreateBody = z.discriminatedUnion("platform", [
  z.object({ platform: z.literal("custom"), name: z.string().trim().min(2).max(80), url: z.string().trim().url("Enter the full website URL, e.g. https://shop.example.com").max(300),
    technology: z.enum(["React", "Next.js", "Node.js", "Laravel", "PHP", "WordPress", "Other"]), description: z.string().trim().max(500).optional() }),
  z.object({ platform: z.literal("woocommerce"), name: z.string().trim().min(2).max(80), url: z.string().trim().url().max(300),
    consumerKey: z.string().trim().regex(/^ck_[a-f0-9]{40}$/, "Consumer key looks like ck_ followed by 40 hex characters."), consumerSecret: z.string().trim().regex(/^cs_[a-f0-9]{40}$/, "Consumer secret looks like cs_ followed by 40 hex characters."),
    initialDays: z.number().int().min(1).max(365).default(30) }),
  z.object({ platform: z.literal("shopify"), name: z.string().trim().max(80).optional().default(""), shop: z.string().trim().min(3).max(120) }),
]);
const MappingsBody = z.object({ mappings: z.array(z.object({ entity: z.enum(["order", "item", "product"]), target: z.string(), source: z.string().trim() })).max(80) });
const SettingsBody = z.object({ scheduledSyncMinutes: z.number().int().min(5).max(1440), initialImportDays: z.number().int().min(1).max(365), maxOrdersPerSync: z.number().int().min(100).max(50_000),
  apiRateLimitPerMinute: z.number().int().min(10).max(1200), signatureRequired: z.boolean(), webhookRetryMax: z.number().int().min(1).max(12) });
const PatchBody = z.object({ name: z.string().trim().min(2).max(80).optional(), description: z.string().trim().max(500).optional(), outboundUrl: z.string().trim().url().max(500).nullable().optional(),
  outboundEvents: z.array(z.enum([...OUTBOUND_EVENTS])).optional() });

async function portal(req: NextRequest, s: string[]): Promise<NextResponse> {
  const user = authenticateRequest(req);
  if (!user) return err(401, "UNAUTHENTICATED", "Sign in to use the Integration Hub.");
  const biz = businessOf(user); const m = req.method; const q = req.nextUrl.searchParams;
  const actor: Actor = { id: user.id, name: user.name, businessId: biz };
  const need = (roles: Role[]) => roles.includes(user.role) || user.role === "superadmin" ? null : err(403, "FORBIDDEN", "Your role does not have permission for this action.");
  const filters = { integrationId: q.get("integrationId") || undefined, status: q.get("status") || undefined, from: q.get("from") || undefined, to: q.get("to") || undefined };
  const readBody = async () => { const raw = await req.text(); if (Buffer.byteLength(raw) > LIMITS.default) return null; const p = parse(raw); return p.ok ? p.value : null; };
  const [a, b, c] = s;

  if (m === "GET" && !a) { const f = need(VIEW); if (f) return f; return ok(dashboard(biz, filters)); }
  if (m === "GET" && a === "availability") { const f = need(VIEW); if (f) return f; return ok(platformAvailability(biz)); }
  if (a === "settings") {
    if (m === "GET") { const f = need(VIEW); if (f) return f; return ok(getSettings(biz)); }
    const f = need(MANAGE); if (f) return f;
    const p = SettingsBody.safeParse(await readBody()); if (!p.success) return zodErr(p.error);
    saveSettings(biz, p.data, user.name); return ok(getSettings(biz));
  }
  if (m === "GET" && a === "jobs") { const f = need(VIEW); if (f) return f; return ok(listJobs(biz, filters)); }
  if (m === "POST" && a === "jobs" && b && c === "retry") {
    const f = need(OPERATE); if (f) return f;
    const j = one<JobRow>("SELECT * FROM integration_sync_jobs WHERE id=? AND business_id=?", b, biz); if (!j) return err(404, "NOT_FOUND", "Job not found.");
    const nj = retryJob(j, user.name); if (!nj) return err(422, "NOT_RETRYABLE", "Only failed, partial or cancelled jobs of connected integrations can be retried.");
    return ok(jobView(nj), 202);
  }
  if (m === "GET" && a === "logs") { const f = need(VIEW); if (f) return f; return ok(listLogs(biz, { ...filters, jobId: q.get("jobId") || undefined, level: q.get("level") || undefined })); }
  if (m === "GET" && a === "events") { const f = need(VIEW); if (f) return f; return ok(listEvents(biz, { ...filters, direction: q.get("direction") || undefined })); }
  if (m === "POST" && a === "events" && b && c === "retry") { const f = need(OPERATE); if (f) return f; return retryWebhookEvent(biz, b) ? ok({ ok: true }, 202) : err(422, "NOT_RETRYABLE", "Only failed events can be retried."); }
  if (m === "GET" && a === "usage") { const f = need(VIEW); if (f) return f; return ok(usage(biz, filters.integrationId)); }
  if (m === "GET" && a === "orders") {
    // Also used by the portal's order engine to merge imported orders (bridge). Any signed-in role may read
    // its own business's orders except staff-only roles.
    if (["warehouse", "courier"].includes(user.role)) return err(403, "FORBIDDEN", "Your role does not have permission for this action.");
    return ok(listOrders(biz, { ...filters, since: q.get("since") || undefined, q: q.get("q") || undefined, limit: Math.min(5000, Number(q.get("limit")) || 1000) }));
  }

  // ----- create / connect -----
  if (m === "POST" && (a === "connect" || (a === "integrations" && !b))) {
    const f = need(MANAGE); if (f) return f;
    const p = CreateBody.safeParse(await readBody()); if (!p.success) return zodErr(p.error);
    const v = p.data;
    if (v.platform === "custom") {
      try { await assertSafeUrl(v.url); } catch (e) { return err(400, "VALIDATION_ERROR", (e as Error).message, { fields: { url: (e as Error).message } }); }
      if (one("SELECT 1 FROM integrations WHERE business_id=? AND platform='custom' AND url=? AND status<>'disconnected'", biz, v.url.replace(/\/$/, ""))) return err(409, "CONFLICT", "This website is already connected.");
      const r = createCustomIntegration(actor, { ...v, url: v.url.replace(/\/$/, "") });
      return ok({ integration: integrationView(r.integration), credentials: { integration_id: r.credentials.integrationId, api_key: r.credentials.apiKey, api_secret: r.credentials.apiSecret, shown_once: true } }, 201);
    }
    if (v.platform === "woocommerce") {
      if (one("SELECT 1 FROM integrations WHERE business_id=? AND platform='woocommerce' AND url=? AND status<>'disconnected'", biz, v.url.replace(/\/$/, ""))) return err(409, "CONFLICT", "This store is already connected.");
      try { const r = await createWooIntegration(actor, v); return ok({ integration: integrationView(r.integration), note: r.webhookNote }, 201); }
      catch (e) { const pe = e instanceof PlatformError ? e : null; return err(422, `CONNECT_${(pe?.kind ?? "failed").toUpperCase()}`, (e as Error).message, { outcome: pe?.kind ?? "failed" }); }
    }
    // Shopify: start OAuth. Nothing is created until Shopify redirects back with a valid code.
    if (!shopifyConfigured()) return err(422, "REQUIRES_SETUP", "Shopify isn't configured on this server yet.", { missing: platformAvailability(biz).shopify.missing });
    const shop = normalizeShop(v.shop); if (!shop) return err(400, "VALIDATION_ERROR", "Enter your store's myshopify.com domain, e.g. my-store.myshopify.com.", { fields: { shop: "Invalid domain." } });
    const state = crypto.randomBytes(24).toString("base64url");
    run("DELETE FROM integration_oauth_states WHERE created_at < ?", new Date(Date.now() - 15 * 60_000).toISOString());
    run("INSERT INTO integration_oauth_states (state,business_id,user_id,shop,name,created_at) VALUES (?,?,?,?,?,?)", state, biz, user.id, shop, v.name, now());
    return ok({ authorizeUrl: shopifyAuthorizeUrl(shop, state) });
  }
  if (m === "POST" && a === "sync") { // POST /integrations/sync {integrationId}
    const f = need(OPERATE); if (f) return f;
    const body = await readBody() as { integrationId?: string } | null; const i = body?.integrationId ? getIntegration(biz, body.integrationId) : undefined;
    if (!i) return err(404, "NOT_FOUND", "Integration not found.");
    return syncNow(i, user.name);
  }

  // ----- per integration -----
  if (a === "integrations" && m === "GET" && !b) { const f = need(VIEW); if (f) return f; return ok(all<IntegrationRow>("SELECT * FROM integrations WHERE business_id=? ORDER BY created_at DESC", biz).map(integrationView)); }
  const i = a === "integrations" && b ? getIntegration(biz, b) : undefined;
  if (a === "integrations" && b && !i) return err(404, "NOT_FOUND", "Integration not found."); // also hides other businesses' integrations
  if (i) {
    if (m === "GET" && !c) { const f = need(VIEW); if (f) return f; return ok({ ...integrationView(i), keys: user.role === "admin" ? listApiKeys(i.id, biz) : [], mappings: mappingsOf(i.id) }); }
    if (m === "PATCH" && !c) {
      const f = need(MANAGE); if (f) return f;
      const p = PatchBody.safeParse(await readBody()); if (!p.success) return zodErr(p.error);
      if (p.data.outboundUrl) { try { await assertSafeUrl(p.data.outboundUrl); } catch (e) { return err(400, "VALIDATION_ERROR", (e as Error).message, { fields: { outboundUrl: (e as Error).message } }); } }
      run("UPDATE integrations SET name=COALESCE(?,name), description=COALESCE(?,description), outbound_url=CASE WHEN ? THEN ? ELSE outbound_url END, outbound_events=COALESCE(?,outbound_events), updated_at=? WHERE id=?",
        p.data.name ?? null, p.data.description ?? null, p.data.outboundUrl !== undefined ? 1 : 0, p.data.outboundUrl ?? null, p.data.outboundEvents ? JSON.stringify(p.data.outboundEvents) : null, now(), i.id);
      log(i, "info", "Integration settings updated", { actor: user.name });
      return ok(integrationView(getIntegration(biz, i.id)!));
    }
    if (i.status === "disconnected" && m !== "GET") return err(422, "DISCONNECTED", "This integration is disconnected. Connect it again to make changes.");
    if (m === "POST" && c === "test") { const f = need(OPERATE); if (f) return f; return ok(await testConnection(i)); }
    if (m === "POST" && c === "sync") { const f = need(OPERATE); if (f) return f; return syncNow(i, user.name); }
    if (m === "POST" && c === "rotate") {
      const f = need(MANAGE); if (f) return f;
      if (i.platform !== "custom") return err(422, "NOT_SUPPORTED", "Rotate credentials in the platform (Shopify/WooCommerce) and reconnect.");
      const body = await readBody() as { graceHours?: number } | null; const g = Math.max(0, Math.min(168, Number(body?.graceHours ?? 0)));
      const cr = rotateApiCredentials(i, user.name, g);
      return ok({ credentials: { integration_id: cr.integrationId, api_key: cr.apiKey, api_secret: cr.apiSecret, shown_once: true }, previousValidUntil: g ? new Date(Date.now() + g * 3_600_000).toISOString() : null });
    }
    if (m === "POST" && c === "revoke-key") {
      const f = need(MANAGE); if (f) return f;
      const body = await readBody() as { credentialId?: string } | null;
      return body?.credentialId && revokeKey(i, body.credentialId, user.name) ? ok({ ok: true }) : err(404, "NOT_FOUND", "Active key not found.");
    }
    if (m === "POST" && c === "disconnect") { const f = need(MANAGE); if (f) return f; disconnectIntegration(i, user.name); return ok(integrationView(getIntegration(biz, i.id)!)); }
    if (c === "mappings") {
      if (m === "GET") { const f = need(VIEW); if (f) return f; return ok({ mappings: mappingsOf(i.id), targets: { order: ORDER_TARGETS, item: ITEM_TARGETS, product: PRODUCT_TARGETS } }); }
      const f = need(MANAGE); if (f) return f;
      if (i.platform !== "custom") return err(422, "NOT_SUPPORTED", "Field mapping is only used for custom websites.");
      const p = MappingsBody.safeParse(await readBody()); if (!p.success) return zodErr(p.error);
      const valid = { order: ORDER_TARGETS as readonly string[], item: ITEM_TARGETS as readonly string[], product: PRODUCT_TARGETS as readonly string[] };
      const bad = p.data.mappings.find(x => !valid[x.entity].includes(x.target) || !validSourcePath(x.source));
      if (bad) return err(400, "VALIDATION_ERROR", `Invalid mapping for ${bad.entity}.${bad.target}: use a field name or dotted path like order.total.`);
      for (const x of p.data.mappings) run("INSERT INTO integration_field_mappings (integration_id,business_id,entity,target,source,updated_at,updated_by) VALUES (?,?,?,?,?,?,?) ON CONFLICT(integration_id,entity,target) DO UPDATE SET source=excluded.source, updated_at=excluded.updated_at, updated_by=excluded.updated_by",
        i.id, biz, x.entity, x.target, x.source, now(), user.name);
      log(i, "info", `Field mappings updated (${p.data.mappings.length})`, { actor: user.name });
      return ok({ mappings: mappingsOf(i.id) });
    }
  }
  return err(404, "NOT_FOUND", "Not found.");
}

function syncNow(i: IntegrationRow, by: string) {
  if (i.status === "disconnected") return err(422, "DISCONNECTED", "This integration is disconnected.");
  const busy = one<JobRow>("SELECT * FROM integration_sync_jobs WHERE integration_id=? AND status IN ('queued','running') AND kind IN ('manual','initial','scheduled','retry') LIMIT 1", i.id);
  if (busy) return ok({ job: jobView(busy), alreadyRunning: true }, 202);
  return ok({ job: jobView(enqueueJob(i, "manual", null, by)) }, 202);
}

// =====================================================================
// Platform webhooks, OAuth callback, cron
// =====================================================================
async function shopifyWebhook(req: NextRequest) {
  const raw = await req.text();
  if (Buffer.byteLength(raw) > LIMITS.bulk) return err(413, "PAYLOAD_TOO_LARGE", "Too large.");
  if (!verifyShopifyWebhook(raw, req.headers.get("x-shopify-hmac-sha256"))) return err(401, "INVALID_SIGNATURE", "Invalid webhook signature.");
  const shop = normalizeShop(req.headers.get("x-shopify-shop-domain") ?? ""); const topic = req.headers.get("x-shopify-topic") ?? "unknown";
  const eventId = req.headers.get("x-shopify-event-id") ?? req.headers.get("x-shopify-webhook-id");
  if (!shop || !eventId) return err(400, "INVALID_WEBHOOK", "Missing shop domain or event id.");
  const i = one<IntegrationRow>("SELECT * FROM integrations WHERE platform='shopify' AND url=? AND status<>'disconnected'", `https://${shop}`);
  if (!i) return ok({ ok: true, ignored: "unknown shop" }); // 200 so Shopify stops retrying for an uninstalled shop
  if (!parse(raw).ok) return err(400, "INVALID_JSON", "Invalid JSON.");
  const r = recordInbound(i, eventId, topic.replace("/", "."), raw);
  return ok({ ok: true, duplicate: r.duplicate });
}
async function wooWebhook(req: NextRequest, integrationId: string) {
  const raw = await req.text();
  if (Buffer.byteLength(raw) > LIMITS.bulk) return err(413, "PAYLOAD_TOO_LARGE", "Too large.");
  const i = one<IntegrationRow>("SELECT * FROM integrations WHERE id=? AND platform='woocommerce'", integrationId);
  // WooCommerce sends an unsigned "webhook_id=…" ping when a webhook is created.
  if (i && /^webhook_id=\d+$/.test(raw.trim())) return ok({ ok: true });
  const secret = i ? platformSecret(i.id, "webhook_secret") : null;
  if (!i || !secret || !verifyWooWebhook(raw, req.headers.get("x-wc-webhook-signature"), secret)) return err(401, "INVALID_SIGNATURE", "Invalid webhook signature.");
  if (i.status === "disconnected") return ok({ ok: true, ignored: "disconnected" });
  const deliveryId = req.headers.get("x-wc-webhook-delivery-id"); const topic = req.headers.get("x-wc-webhook-topic") ?? "unknown";
  const body = parse(raw); if (!body.ok) return err(400, "INVALID_JSON", "Invalid JSON.");
  const ev = deliveryId ?? sha256(`${topic}:${raw}`); // Woo retries reuse the delivery id
  const r = recordInbound(i, ev, topic, raw);
  return ok({ ok: true, duplicate: r.duplicate });
}
async function shopifyCallback(req: NextRequest) {
  const q = req.nextUrl.searchParams; const back = (status: string, msg?: string) => NextResponse.redirect(new URL(`/integrations/connect?shopify=${status}${msg ? `&message=${encodeURIComponent(msg)}` : ""}`, req.url));
  if (!verifyShopifyQueryHmac(q)) return back("error", "Shopify's signature on the redirect was invalid.");
  const st = one<{ business_id: string; user_id: string; shop: string; name: string; created_at: string }>("SELECT * FROM integration_oauth_states WHERE state=?", q.get("state") ?? "");
  run("DELETE FROM integration_oauth_states WHERE state=?", q.get("state") ?? "");
  const shop = normalizeShop(q.get("shop") ?? "");
  if (!st || !shop || st.shop !== shop || Date.parse(st.created_at) < Date.now() - 15 * 60_000) return back("error", "The authorization request expired or didn't match. Start again.");
  try {
    const tok = await shopifyExchangeCode(shop, q.get("code") ?? "");
    const { getServerUserById } = await import("@/lib/server/security");
    const u = getServerUserById(st.user_id); if (!u) return back("error", "Your session is no longer valid.");
    const i = await finishShopifyInstall({ id: u.id, name: u.name, businessId: st.business_id }, shop, st.name, tok.access_token, tok.scope);
    return back("connected", i.id);
  } catch (e) { return back("error", (e as Error).message); }
}
async function cron(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!secret || given.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret))) return err(401, "UNAUTHENTICATED", "Invalid cron secret.");
  await scheduleTick(); await runDue(50);
  return ok({ ok: true, at: now() });
}
