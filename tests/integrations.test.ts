/**
 * Integration Hub tests: real route handler (dispatch), real SQLite (in-memory), real HTTP.
 * Third-party platforms are replaced by LOCAL SANDBOX SERVERS started in this file:
 *  - a WooCommerce REST v3 stand-in that checks Basic auth and serves paginated orders
 *  - a "custom website" that verifies MarginX's outbound signatures
 * No real store, customer or financial record is touched.
 *
 *   npm run test:integrations
 */
import "./integrations.env"; // first: selects the in-memory database before store.ts loads

import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { NextRequest } from "next/server";
import { dispatch } from "../lib/server/integrations/router";
import { runDue } from "../lib/server/integrations/engine";
import { codAmount, CanonicalOrder, mapShopifyOrder, marginxStatus } from "../lib/server/integrations/mapping";
import { one, run } from "../lib/server/integrations/store";
import { issueSignedToken } from "../lib/server/security";

const BASE = "http://localhost:3000/api/v1/integrations/";
// Real signed server tokens: the server rejects unsigned "demo.*" tokens.
const token = (uid: string) => issueSignedToken(uid, 3_600_000).token;
const ADMIN = token("u1"), FIN = token("u2"), OPS = token("u3"), VIEWER = token("u4"), WH = token("u6");

async function portal(method: string, path: string, tok: string, body?: unknown) {
  const res = await dispatch(new NextRequest(BASE + "hub/" + path, { method, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), ["hub", ...path.split("?")[0].split("/").filter(Boolean)]);
  return { status: res.status, body: await res.json() as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
interface Creds { integration_id: string; api_key: string; api_secret: string }
async function api(method: string, path: string, c: Creds, body?: unknown, opts: { ts?: number; secret?: string; integration?: string; idem?: string; raw?: string } = {}) {
  const raw = opts.raw ?? (body === undefined ? "" : JSON.stringify(body));
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", opts.secret ?? c.api_secret).update(`${ts}.${raw}`).digest("hex");
  const headers: Record<string, string> = { authorization: `Bearer ${c.api_key}`, "x-marginx-integration": opts.integration ?? c.integration_id, "x-marginx-timestamp": String(ts), "x-marginx-signature": `v1=${sig}`, "content-type": "application/json" };
  if (opts.idem) headers["idempotency-key"] = opts.idem;
  const res = await dispatch(new NextRequest(BASE + path, { method, headers, body: method === "GET" ? undefined : raw }), path.split("?")[0].split("/").filter(Boolean));
  return { status: res.status, body: await res.json() as any, headers: res.headers }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const order = (id: string, extra: Record<string, unknown> = {}) => ({ external_order_id: id, order_number: `#${id}`, order_date: "2026-11-30T10:00:00Z", status: "processing", payment_method: "cod", payment_status: "pending",
  currency: "PKR", subtotal: 3000, discount: 200, shipping: 250, total: 3050, customer: { name: "Test Buyer", phone: "+92 300 0000000", city: "Lahore", address: "Street 1", email: "dropped@example.com" },
  courier: "SWX", tracking: `SWX${id}`, items: [{ sku: "ZL-MUG-05", name: "Mug pair", quantity: 1, unit_price: 3000 }], ...extra });

// ---------------- sandbox servers ----------------
function listen(handler: http.RequestListener): Promise<{ url: string; close: () => void }> {
  return new Promise(r => { const s = http.createServer(handler); s.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, close: () => s.close() })); });
}
const CK = "ck_" + "a".repeat(40), CS = "cs_" + "b".repeat(40);
let wooMode: "ok" | "500" | "html" = "ok";
const wooOrders = Array.from({ length: 230 }, (_, k) => ({ id: 5000 + k, number: String(5000 + k), date_created_gmt: "2026-11-20T08:00:00", date_modified_gmt: `2026-11-2${k % 9}T09:00:00`, status: k % 10 === 0 ? "cancelled" : "processing",
  payment_method: k % 3 ? "cod" : "stripe", date_paid_gmt: k % 3 ? null : "2026-11-20T08:01:00", currency: "PKR", total: "2500.00", discount_total: "0.00", shipping_total: "200.00",
  billing: { first_name: "Woo", last_name: "Buyer", phone: "0300", city: "Karachi", address_1: "Block 2" }, shipping: {}, line_items: [{ product_id: 77, sku: "W-1", name: "Widget", quantity: 1, price: 2300, subtotal: "2300" }] }));

test("Integration Hub", async t => {
  const woo = await listen((req, res) => {
    const auth = "Basic " + Buffer.from(`${CK}:${CS}`).toString("base64");
    if (wooMode === "500") { res.writeHead(500); return res.end("down"); }
    if (wooMode === "html") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<html>"); }
    if (req.headers.authorization !== auth) { res.writeHead(401, { "content-type": "application/json" }); return res.end('{"code":"woocommerce_rest_cannot_view"}'); }
    const u = new URL(req.url!, "http://x");
    if (u.pathname.endsWith("/orders")) { const per = Number(u.searchParams.get("per_page")), page = Number(u.searchParams.get("page") ?? 1);
      res.writeHead(200, { "content-type": "application/json", "x-wp-totalpages": String(Math.ceil(wooOrders.length / per)) }); return res.end(JSON.stringify(wooOrders.slice((page - 1) * per, page * per))); }
    if (u.pathname.endsWith("/products")) { res.writeHead(200, { "content-type": "application/json", "x-wp-totalpages": "1" }); return res.end(JSON.stringify([{ id: 77, name: "Widget", sku: "W-1", price: "2300", status: "publish" }])); }
    res.writeHead(404); res.end();
  });
  let siteMode: "ok" | "401" | "html" = "ok"; const received: { event: string; valid: boolean }[] = []; let siteSecret = "";
  const site = await listen((req, res) => { let b = ""; req.on("data", d => (b += d)); req.on("end", () => {
    const ts = req.headers["x-marginx-timestamp"]; const sig = String(req.headers["x-marginx-signature"] ?? "").replace("v1=", "");
    const valid = !!siteSecret && sig === crypto.createHmac("sha256", siteSecret).update(`${ts}.${b}`).digest("hex");
    received.push({ event: String(req.headers["x-marginx-event"]), valid });
    if (siteMode === "401" || !valid) { res.writeHead(401); return res.end(); }
    if (siteMode === "html") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<p>hi</p>"); }
    res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); }); });
  t.after(() => { woo.close(); site.close(); });

  let C: Creds; let intId = "";
  await t.test("Custom website: connect wizard, roles, secrets shown once", async () => {
    assert.equal((await portal("POST", "integrations", FIN, { platform: "custom", name: "Shop", url: "https://shop.example.com", technology: "Next.js" })).status, 403);
    assert.equal((await portal("POST", "integrations", WH, { platform: "custom", name: "Shop", url: "https://shop.example.com", technology: "Next.js" })).status, 403);
    assert.equal((await portal("POST", "integrations", ADMIN, { platform: "custom", name: "S", url: "not a url", technology: "Next.js" })).status, 400);
    const r = await portal("POST", "integrations", ADMIN, { platform: "custom", name: "Zarqa Web", url: "https://shop.example.com/", technology: "Next.js" });
    assert.equal(r.status, 201); C = r.body.credentials; intId = C.integration_id;
    assert.match(C.api_key, /^mxk_live_/); assert.match(C.api_secret, /^mxs_/);
    assert.equal(r.body.integration.status, "pending", "not connected until a real verified request arrives");
    assert.equal((await portal("POST", "integrations", ADMIN, { platform: "custom", name: "Dup", url: "https://shop.example.com", technology: "React" })).status, 409);
    const d = await portal("GET", `integrations/${intId}`, ADMIN);
    assert.ok(!JSON.stringify(d.body).includes(C.api_key) && !JSON.stringify(d.body).includes(C.api_secret), "credentials never returned again");
    assert.equal(d.body.keys[0].keyPrefix, C.api_key.slice(0, 13));
    const row = one<{ key_hash: string; secret_enc: string }>("SELECT key_hash, secret_enc FROM integration_credentials WHERE integration_id=?", intId)!;
    assert.ok(!row.secret_enc.includes(C.api_secret) && row.key_hash !== C.api_key, "key hashed, secret encrypted at rest");
  });

  await t.test("Website API authentication", async () => {
    assert.equal((await api("POST", "verify", { ...C, api_key: "mxk_live_" + "x".repeat(32) }, {})).body.error.code, "INVALID_CREDENTIALS");
    assert.equal((await api("POST", "verify", C, {}, { secret: "wrong" })).body.error.code, "INVALID_SIGNATURE");
    assert.equal((await api("POST", "verify", C, {}, { ts: Math.floor(Date.now() / 1000) - 600 })).body.error.code, "INVALID_SIGNATURE", "replay window");
    assert.equal((await api("POST", "verify", C, {}, { integration: "int_other" })).status, 401);
    const v = await api("POST", "verify", C, {}); assert.equal(v.status, 200); assert.equal(v.body.status, "connected");
    assert.equal((await portal("GET", `integrations/${intId}`, FIN)).body.status, "connected");
  });

  await t.test("Orders: mapping, idempotency, duplicates, updates, cancellations, financial rules", async () => {
    const r = await api("POST", "orders", C, { order: { ...order("1001"), business_id: "biz_attacker" } });
    assert.equal(r.status, 201); assert.equal(r.body.result, "imported");
    assert.equal(r.body.order.marginx_status, "Pending"); assert.equal(r.body.order.cod_amount, 3050, "COD to collect = total (shipping/discount not added twice)");
    const stored = one<{ business_id: string; customer_name: string; items: string }>("SELECT * FROM integration_orders WHERE external_order_id='1001'")!;
    assert.equal(stored.business_id, "biz_01", "business derived from credentials, body business_id ignored");
    assert.ok(!JSON.stringify(stored).includes("dropped@example.com"), "customer email not stored");
    assert.equal((await api("POST", "orders", C, order("1001"))).body.result, "skipped", "duplicate re-send is a no-op");
    const i1 = await api("POST", "orders", C, order("1002"), { idem: "idem-key-0001" });
    const i2 = await api("POST", "orders", C, order("1002"), { idem: "idem-key-0001" });
    assert.equal(i2.headers.get("idempotent-replay"), "true"); assert.deepEqual(i2.body, i1.body);
    assert.equal((await api("POST", "orders", C, order("1003"), { idem: "idem-key-0001" })).status, 409);
    assert.equal((await api("POST", "orders", C, order("1001", { status: "delivered", payment_status: "paid", updated_at: "2026-12-01T00:00:00Z" }))).body.order.marginx_status, "In Transit", "website 'delivered' is never MarginX Delivered");
    assert.equal((await api("POST", "orders", C, order("1001", { status: "processing", updated_at: "2026-11-30T00:00:00Z" }))).body.result, "skipped", "stale update ignored");
    const cx = await api("POST", "orders", C, order("1001", { status: "cancelled", updated_at: "2026-12-02T00:00:00Z" }));
    assert.equal(cx.body.result, "updated", JSON.stringify(cx.body)); assert.equal(cx.body.order.marginx_status, "Cancelled");
    assert.equal(one<{ n: number }>("SELECT COUNT(*) n FROM integration_orders WHERE external_order_id='1001'")!.n, 1, "never duplicated");
    const bad = await api("POST", "orders", C, { external_order_id: "x", currency: "rupees", total: -5, items: [] });
    assert.equal(bad.status, 400); assert.ok(bad.body.error.issues.length >= 2);
    assert.equal((await api("POST", "orders", C, undefined, { raw: "{not json" })).body.error.code, "INVALID_JSON");
    const g = await api("GET", "orders?limit=10", C); assert.equal(g.status, 200); assert.equal(g.body.orders.length, 2);
  });

  await t.test("Financial rules (unit)", () => {
    const base = CanonicalOrder.parse(order("u"));
    assert.equal(codAmount({ ...base, payment_method: "stripe", payment_status: "paid" }), 0, "prepaid → nothing to collect");
    assert.equal(codAmount({ ...base, payment_method: "Cash on Delivery (COD)", payment_status: "paid" }), 0);
    for (const s of ["delivered", "completed", "fulfilled", "out for delivery"]) assert.equal(marginxStatus(s), "In Transit");
    for (const s of ["refunded", "cancelled", "failed"]) assert.equal(marginxStatus(s), "Cancelled");
    const sp = mapShopifyOrder({ id: 9, name: "#9", created_at: "2026-11-01T00:00:00Z", financial_status: "pending", payment_gateway_names: ["Cash on Delivery (COD)"], currency: "PKR", total_price: "1500.00", subtotal_price: "1400.00", total_discounts: "0.00", line_items: [{ product_id: 1, title: "A", quantity: 1, price: "1400.00" }] });
    assert.ok(sp.success); assert.equal(codAmount(sp.data!), 1500);
  });

  await t.test("Field mapping for custom payloads", async () => {
    assert.equal((await portal("PUT", `integrations/${intId}/mappings`, OPS, { mappings: [] })).status, 403);
    assert.equal((await portal("PUT", `integrations/${intId}/mappings`, ADMIN, { mappings: [{ entity: "order", target: "total", source: "bad path!" }] })).status, 400);
    const m = await portal("PUT", `integrations/${intId}/mappings`, ADMIN, { mappings: [{ entity: "order", target: "external_order_id", source: "website_order_id" }, { entity: "order", target: "total", source: "order_total" }, { entity: "order", target: "customer.phone", source: "customer_phone" }, { entity: "item", target: "quantity", source: "product_quantity" }, { entity: "item", target: "sku", source: "product_sku" }] });
    assert.equal(m.status, 200, JSON.stringify(m.body));
    const r = await api("POST", "orders", C, { website_order_id: "W-77", order_date: "2026-11-29", status: "pending", payment_method: "cod", currency: "PKR", order_total: 999, customer_phone: "0301", items: [{ product_sku: "S1", name: "Thing", product_quantity: 2, unit_price: 499.5 }] });
    assert.equal(r.status, 201); assert.equal(r.body.order.external_order_id, "W-77"); assert.equal(r.body.order.cod_amount, 999);
  });

  await t.test("Bulk import (large) runs as a background job with progress", async () => {
    const orders = Array.from({ length: 1500 }, (_, k) => ({ website_order_id: `B${k}`, order_date: "2026-11-28", status: "pending", payment_method: "cod", currency: "PKR", order_total: 100 + k, items: [{ product_sku: "S", name: "n", product_quantity: 1, unit_price: 100 + k }] }));
    orders.push(orders[0]); orders.push({ website_order_id: "", currency: "PKR" } as never);
    const r = await api("POST", "orders/bulk", C, { orders }); assert.equal(r.status, 202, JSON.stringify(r.body));
    await runDue();
    const h = await api("GET", `sync-history?job_id=${r.body.job_id}`, C);
    const j = h.body.jobs[0]; assert.equal(j.status, "partial"); assert.equal(j.imported, 1500); assert.equal(j.skipped, 1); assert.equal(j.failed, 1); assert.equal(j.progressDone, 1502);
    assert.equal((await api("POST", "orders/bulk", C, { orders: Array(2001).fill({}) })).status, 400, "per-request cap");
  });

  await t.test("Products: never infer cost from price", async () => {
    const r = await api("POST", "products", C, { products: [{ external_product_id: "P1", name: "Mug", sku: "M1", price: 1800 }, { external_product_id: "P2", name: "Lamp", price: 3500, cost_price: 1750 }, { name: "" }] });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.imported, 2); assert.equal(r.body.failed.length, 1);
    assert.equal(one<{ cost_price: number | null }>("SELECT cost_price FROM integration_products WHERE external_product_id='P1'")!.cost_price, null);
  });

  await t.test("Custom website: Test Connection gives genuine results; outbound webhooks are signed", async () => {
    assert.equal((await portal("POST", `integrations/${intId}/test`, OPS)).body.outcome, "not_configured");
    const p = await portal("PATCH", `integrations/${intId}`, ADMIN, { outboundUrl: site.url + "/marginx", outboundEvents: ["order.imported", "order.cancelled"] }); assert.equal(p.status, 200);
    siteSecret = "not-the-secret"; assert.equal((await portal("POST", `integrations/${intId}/test`, OPS)).body.outcome, "permission_denied");
    siteSecret = C.api_secret; assert.equal((await portal("POST", `integrations/${intId}/test`, OPS)).body.outcome, "connected");
    siteMode = "html"; assert.equal((await portal("POST", `integrations/${intId}/test`, OPS)).body.outcome, "invalid_response"); siteMode = "ok";
    await api("POST", "orders", C, { website_order_id: "W-OUT", order_date: "2026-11-29", currency: "PKR", order_total: 10, payment_method: "cod", items: [{ name: "x", product_quantity: 1, unit_price: 10 }] });
    await runDue();
    assert.ok(received.some(r => r.event === "order.imported" && r.valid), "outbound order.imported delivered with a valid signature");
    const ev = await portal("GET", `events?integrationId=${intId}&direction=out`, FIN); assert.ok(ev.body.some((e: { status: string }) => e.status === "delivered"));
    const dead = await portal("POST", "integrations", ADMIN, { platform: "custom", name: "Dead", url: "https://dead.example.com", technology: "PHP" });
    await portal("PATCH", `integrations/${dead.body.credentials.integration_id}`, ADMIN, { outboundUrl: "http://127.0.0.1:1/x" });
    assert.equal((await portal("POST", `integrations/${dead.body.credentials.integration_id}/test`, OPS)).body.outcome, "unreachable");
  });

  await t.test("Rotation & revocation", async () => {
    const r = await portal("POST", `integrations/${intId}/rotate`, ADMIN, { graceHours: 1 });
    const N: Creds = r.body.credentials; siteSecret = N.api_secret;
    assert.equal((await api("POST", "verify", C, {})).status, 200, "old key still valid during grace");
    assert.equal((await api("POST", "verify", N, {})).status, 200);
    const r2 = await portal("POST", `integrations/${intId}/rotate`, ADMIN, { graceHours: 0 }); const N2: Creds = r2.body.credentials;
    assert.equal((await api("POST", "verify", C, {})).status, 401); assert.equal((await api("POST", "verify", N, {})).status, 401);
    assert.equal((await api("POST", "verify", N2, {})).status, 200); C = N2; siteSecret = N2.api_secret;
  });

  await t.test("Tenant isolation: another business can't see or touch this integration", async () => {
    process.env.DEFAULT_BUSINESS_ID = "biz_02";
    const other = await portal("POST", "integrations", ADMIN, { platform: "custom", name: "Other Biz", url: "https://other.example.com", technology: "Laravel" });
    const list2 = await portal("GET", "integrations", ADMIN); const g = await portal("GET", `integrations/${intId}`, ADMIN);
    const ord2 = await portal("GET", "orders", ADMIN);
    process.env.DEFAULT_BUSINESS_ID = "biz_01";
    assert.equal(list2.body.length, 1); assert.equal(g.status, 404, "biz_02 can't read biz_01's integration"); assert.equal(ord2.body.length, 0);
    const O: Creds = other.body.credentials;
    await api("POST", "orders", O, order("X-1"));
    assert.equal(one<{ business_id: string }>("SELECT business_id FROM integration_orders WHERE external_order_id='X-1'")!.business_id, "biz_02");
    assert.ok(!(await portal("GET", "orders", ADMIN)).body.some((o: { externalOrderId: string }) => o.externalOrderId === "X-1"));
    assert.equal((await portal("POST", `integrations/${O.integration_id}/disconnect`, ADMIN)).status, 404);
  });

  let wooId = "";
  await t.test("WooCommerce: genuine verification outcomes, incremental pull, webhooks", async () => {
    const body = (extra = {}) => ({ platform: "woocommerce", name: "Woo Store", url: woo.url, consumerKey: CK, consumerSecret: CS, initialDays: 30, ...extra });
    const badKey = await portal("POST", "integrations", ADMIN, body({ consumerSecret: "cs_" + "c".repeat(40) }));
    assert.equal(badKey.status, 422); assert.equal(badKey.body.error.outcome, "invalid_credentials");
    assert.equal((await portal("POST", "integrations", ADMIN, body({ url: "http://127.0.0.1:1" }))).body.error.outcome, "unreachable");
    wooMode = "html"; assert.equal((await portal("POST", "integrations", ADMIN, body())).body.error.outcome, "invalid_response"); wooMode = "ok";
    assert.equal((await portal("POST", "integrations", ADMIN, body({ consumerKey: "nope" }))).status, 400);
    const r = await portal("POST", "integrations", ADMIN, body()); assert.equal(r.status, 201); wooId = r.body.integration.id;
    assert.equal(r.body.integration.status, "connected");
    await runDue();
    const v = (await portal("GET", `integrations/${wooId}`, FIN)).body;
    assert.equal(v.stats.orders, 230); assert.equal(v.stats.products, 1);
    assert.equal(one<{ n: number }>("SELECT COUNT(*) n FROM integration_orders WHERE integration_id=? AND status='Cancelled'", wooId)!.n, 23);
    assert.equal(one<{ cod_amount: number }>("SELECT cod_amount FROM integration_orders WHERE external_order_id='5000'")!.cod_amount, 0, "Stripe-paid order: nothing to collect");
    const again = await portal("POST", `integrations/${wooId}/sync`, OPS); assert.equal(again.status, 202); await runDue();
    assert.equal((await portal("GET", `integrations/${wooId}`, FIN)).body.stats.orders, 230, "resync never duplicates");

    const secret = (await import("../lib/server/integrations/credentials")).platformSecret(wooId, "webhook_secret")!;
    const raw = JSON.stringify({ ...wooOrders[1], status: "cancelled", date_modified_gmt: "2026-12-01T00:00:00" });
    const sig = crypto.createHmac("sha256", secret).update(raw).digest("base64");
    const hook = (s: string, id = "d-1") => dispatch(new NextRequest(`${BASE}woocommerce/webhooks/${wooId}`, { method: "POST", body: raw, headers: { "x-wc-webhook-signature": s, "x-wc-webhook-topic": "order.updated", "x-wc-webhook-delivery-id": id } }), ["woocommerce", "webhooks", wooId]);
    assert.equal((await hook("bad")).status, 401);
    assert.equal(((await (await hook(sig)).json()) as { duplicate: boolean }).duplicate, false);
    assert.equal(((await (await hook(sig)).json()) as { duplicate: boolean }).duplicate, true, "replayed delivery ignored");
    await runDue();
    assert.equal(one<{ status: string }>("SELECT status FROM integration_orders WHERE external_order_id='5001'")!.status, "Cancelled");
  });

  await t.test("Failures: retry with backoff, interrupted sync resumes, manual retry", async () => {
    wooMode = "500";
    const s = await portal("POST", `integrations/${wooId}/sync`, OPS); const jobId = s.body.job.id;
    await runDue();
    let j = one<{ status: string; attempts: number; run_after: string; error: string }>("SELECT * FROM integration_sync_jobs WHERE id=?", jobId)!;
    assert.equal(j.status, "queued"); assert.equal(j.attempts, 1); assert.ok(Date.parse(j.run_after) > Date.now(), "backoff scheduled"); assert.match(j.error, /HTTP 500/);
    run("UPDATE integration_sync_jobs SET max_attempts=1, run_after=? WHERE id=?", new Date(0).toISOString(), jobId);
    await runDue();
    j = one("SELECT * FROM integration_sync_jobs WHERE id=?", jobId)!; assert.equal(j.status, "failed");
    wooMode = "ok";
    assert.equal((await portal("POST", `jobs/${jobId}/retry`, VIEWER)).status, 403);
    const rt = await portal("POST", `jobs/${jobId}/retry`, OPS); assert.equal(rt.status, 202); await runDue();
    assert.equal(one<{ status: string }>("SELECT status FROM integration_sync_jobs WHERE id=?", rt.body.id)!.status, "succeeded");
    // interrupted: a job stuck 'running' with an expired lock is reclaimed
    const s2 = await portal("POST", `integrations/${wooId}/sync`, OPS);
    run("UPDATE integration_sync_jobs SET status='running', attempts=1, locked_until=? WHERE id=?", new Date(Date.now() - 1000).toISOString(), s2.body.job.id);
    await runDue();
    assert.equal(one<{ status: string }>("SELECT status FROM integration_sync_jobs WHERE id=?", s2.body.job.id)!.status, "succeeded");
  });

  await t.test("Shopify: honest 'requires setup', webhook signature enforcement", async () => {
    const r = await portal("POST", "integrations", ADMIN, { platform: "shopify", shop: "demo-store.myshopify.com" });
    assert.equal(r.status, 422); assert.equal(r.body.error.code, "REQUIRES_SETUP"); assert.ok(r.body.error.missing.includes("SHOPIFY_API_KEY"));
    process.env.SHOPIFY_API_SECRET = "shpss_test";
    const raw = JSON.stringify({ id: 1 }); const good = crypto.createHmac("sha256", "shpss_test").update(raw).digest("base64");
    const sh = (h: string) => dispatch(new NextRequest(`${BASE}shopify/webhooks`, { method: "POST", body: raw, headers: { "x-shopify-hmac-sha256": h, "x-shopify-shop-domain": "unknown.myshopify.com", "x-shopify-topic": "orders/create", "x-shopify-event-id": "e1" } }), ["shopify", "webhooks"]);
    assert.equal((await sh("bad")).status, 401); assert.equal((await sh(good)).status, 200);
    delete process.env.SHOPIFY_API_SECRET;
  });

  await t.test("Rate limiting, monitoring, disconnect", async () => {
    await portal("PUT", "settings", ADMIN, { scheduledSyncMinutes: 15, initialImportDays: 30, maxOrdersPerSync: 5000, apiRateLimitPerMinute: 10, signatureRequired: true, webhookRetryMax: 6 });
    const codes: number[] = []; for (let k = 0; k < 12; k++) codes.push((await api("GET", "status", C)).status);
    assert.ok(codes.includes(429));
    const d = await portal("GET", "", FIN); assert.equal(d.status, 200); assert.ok(d.body.kpis.importedOrders >= 1700); assert.ok(d.body.kpis.apiCalls > 0); assert.ok(d.body.kpis.failedSyncs >= 1);
    assert.equal((await portal("GET", "", WH)).status, 403);
    assert.equal((await portal("POST", `integrations/${intId}/disconnect`, OPS)).status, 403);
    assert.equal((await portal("POST", `integrations/${intId}/disconnect`, ADMIN)).body.status, "disconnected");
    assert.equal((await api("POST", "verify", C, {})).status, 401, "credentials revoked on disconnect");
    assert.ok(one<{ n: number }>("SELECT COUNT(*) n FROM integration_orders WHERE integration_id=?", intId)!.n > 0, "imported orders kept");
    assert.ok((await portal("GET", `logs?integrationId=${intId}&level=security`, ADMIN)).body.length >= 3, "security events logged");
  });
});

test("Security: forged unsigned session tokens are rejected by the real server", async () => {
  const forged = `demo.u1.${Date.now() + 3_600_000}.x`; // anyone can type this; it has no signature
  const r = await dispatch(new NextRequest(BASE + "hub/integrations", { headers: { authorization: `Bearer ${forged}` } }), ["hub", "integrations"]);
  assert.equal(r.status, 401, "unsigned demo token must not grant admin access");
  const tampered = token("u4").replace(/\.u4\./, ".u1."); // viewer token edited to claim admin
  const r2 = await dispatch(new NextRequest(BASE + "hub/integrations", { method: "POST", headers: { authorization: `Bearer ${tampered}`, "content-type": "application/json" }, body: "{}" }), ["hub", "integrations"]);
  assert.equal(r2.status, 401, "signature binds the user id");
});
