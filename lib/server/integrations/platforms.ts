/**
 * Platform clients. Real HTTP calls only: nothing here fakes a response.
 *
 * Shopify: public/custom app with OAuth (authorization code grant).
 *   Requires SHOPIFY_API_KEY, SHOPIFY_API_SECRET and APP_URL (public HTTPS) in the server environment.
 *   Scopes: read_orders, read_products. API version pinned by SHOPIFY_API_VERSION.
 * WooCommerce: REST API v3 with consumer key/secret over HTTPS (Basic auth).
 */
import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";

export const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || "2025-07";
export const SHOPIFY_SCOPES = "read_orders,read_products";
export const SHOPIFY_WEBHOOK_TOPICS = ["orders/create", "orders/updated", "orders/cancelled", "products/update"];
export const WOO_WEBHOOK_TOPICS = ["order.created", "order.updated", "order.deleted", "product.updated"];
const TIMEOUT_MS = 20_000;

export function appUrl(): string | null {
  const u = process.env.APP_URL?.replace(/\/$/, "");
  return u && /^https:\/\//.test(u) ? u : null;
}
export function shopifyConfigured() { return !!(process.env.SHOPIFY_API_KEY && process.env.SHOPIFY_API_SECRET && appUrl()); }
export function missingShopifyConfig(): string[] {
  return [!process.env.SHOPIFY_API_KEY && "SHOPIFY_API_KEY", !process.env.SHOPIFY_API_SECRET && "SHOPIFY_API_SECRET", !appUrl() && "APP_URL (public https URL)"].filter(Boolean) as string[];
}

export class PlatformError extends Error {
  constructor(public kind: "unreachable" | "invalid_credentials" | "permission_denied" | "invalid_response" | "rate_limited" | "not_found", message: string, public retryAfter?: number) { super(message); }
}

// ---------------- SSRF guard for user-supplied URLs ----------------
const PRIVATE = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd]/i, /^fe80/i];
/** In production only public HTTPS hosts are allowed. Local http is allowed in development for testing. */
export async function assertSafeUrl(raw: string): Promise<URL> {
  let u: URL; try { u = new URL(raw); } catch { throw new PlatformError("invalid_response", "That is not a valid URL."); }
  const dev = process.env.NODE_ENV !== "production";
  if (u.protocol !== "https:" && !(dev && u.protocol === "http:")) throw new PlatformError("invalid_response", "The URL must use HTTPS.");
  if (u.username || u.password) throw new PlatformError("invalid_response", "URLs must not contain credentials.");
  if (!dev) {
    const host = u.hostname.replace(/^\[|\]$/g, "");
    const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => { throw new PlatformError("unreachable", `Could not resolve ${host}.`); })).map(a => a.address);
    if (addrs.some(a => PRIVATE.some(re => re.test(a)))) throw new PlatformError("invalid_response", "Private or internal addresses are not allowed.");
  }
  return u;
}

async function http(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), init.timeoutMs ?? TIMEOUT_MS);
  try { return await fetch(url, { ...init, signal: ctrl.signal, redirect: "manual" }); }
  catch (e) { throw new PlatformError("unreachable", (e as Error).name === "AbortError" ? "The website did not respond within 20 seconds." : `Could not reach the website (${(e as Error).message}).`); }
  finally { clearTimeout(t); }
}
async function json(res: Response, what: string) {
  if (res.status === 401) throw new PlatformError("invalid_credentials", `${what}: credentials were rejected (401).`);
  if (res.status === 403) throw new PlatformError("permission_denied", `${what}: permission denied (403). Check the key's access scopes.`);
  if (res.status === 404) throw new PlatformError("not_found", `${what}: endpoint not found (404).`);
  if (res.status === 429) throw new PlatformError("rate_limited", `${what}: rate limited by the platform.`, Number(res.headers.get("retry-after")) || 10);
  if (res.status >= 300 && res.status < 400) throw new PlatformError("invalid_response", `${what}: unexpected redirect (${res.status}). Use the store's canonical HTTPS URL.`);
  if (!res.ok) throw new PlatformError(res.status >= 500 ? "unreachable" : "invalid_response", `${what}: HTTP ${res.status}.`);
  try { return await res.json(); } catch { throw new PlatformError("invalid_response", `${what}: response was not JSON.`); }
}

// ---------------- Shopify ----------------
export const normalizeShop = (s: string) => { const x = s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""); return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(x) ? x : null; };
export function shopifyAuthorizeUrl(shop: string, state: string) {
  const q = new URLSearchParams({ client_id: process.env.SHOPIFY_API_KEY!, scope: SHOPIFY_SCOPES, redirect_uri: `${appUrl()}/api/v1/integrations/shopify/callback`, state });
  return `https://${shop}/admin/oauth/authorize?${q}`;
}
/** Verifies the `hmac` query parameter Shopify adds to OAuth redirects. */
export function verifyShopifyQueryHmac(params: URLSearchParams): boolean {
  const hmac = params.get("hmac"); if (!hmac || !process.env.SHOPIFY_API_SECRET) return false;
  const msg = [...params.entries()].filter(([k]) => k !== "hmac" && k !== "signature").sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("&");
  const digest = crypto.createHmac("sha256", process.env.SHOPIFY_API_SECRET).update(msg).digest("hex");
  return digest.length === hmac.length && crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(hmac));
}
/** Verifies X-Shopify-Hmac-Sha256 (base64 HMAC of the raw body with the app secret). */
export function verifyShopifyWebhook(rawBody: string, header: string | null): boolean {
  if (!header || !process.env.SHOPIFY_API_SECRET) return false;
  const digest = crypto.createHmac("sha256", process.env.SHOPIFY_API_SECRET).update(rawBody, "utf8").digest("base64");
  return digest.length === header.length && crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(header));
}
export async function shopifyExchangeCode(shop: string, code: string): Promise<{ access_token: string; scope: string }> {
  const res = await http(`https://${shop}/admin/oauth/access_token`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ client_id: process.env.SHOPIFY_API_KEY, client_secret: process.env.SHOPIFY_API_SECRET, code }) });
  const j = await json(res, "Shopify token exchange");
  if (!j?.access_token) throw new PlatformError("invalid_response", "Shopify did not return an access token.");
  return j;
}
const shopifyHeaders = (token: string) => ({ "X-Shopify-Access-Token": token, Accept: "application/json", "Content-Type": "application/json" });
export async function shopifyVerify(shop: string, token: string) {
  const j = await json(await http(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/shop.json`, { headers: shopifyHeaders(token) }), "Shopify shop lookup");
  if (!j?.shop?.id) throw new PlatformError("invalid_response", "Shopify response did not include the shop.");
  return { name: j.shop.name as string, currency: j.shop.currency as string };
}
/** One page of orders updated since `since`. Pagination via the Link header (page_info cursor). */
export async function shopifyOrdersPage(shop: string, token: string, opts: { since?: string; pageUrl?: string }) {
  const url = opts.pageUrl ?? `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/orders.json?` + new URLSearchParams({ status: "any", limit: "250", order: "updated_at asc", ...(opts.since ? { updated_at_min: opts.since } : {}) });
  const res = await http(url, { headers: shopifyHeaders(token) });
  const j = await json(res, "Shopify orders");
  const next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1] ?? null;
  return { orders: (j.orders ?? []) as Record<string, unknown>[], next };
}
export async function shopifyRegisterWebhooks(shop: string, token: string) {
  const results: { topic: string; ok: boolean; error?: string }[] = [];
  for (const topic of SHOPIFY_WEBHOOK_TOPICS) {
    const res = await http(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/webhooks.json`, { method: "POST", headers: shopifyHeaders(token),
      body: JSON.stringify({ webhook: { topic, address: `${appUrl()}/api/v1/integrations/shopify/webhooks`, format: "json" } }) });
    // 422 = already registered for this address
    results.push({ topic, ok: res.ok || res.status === 422, error: res.ok || res.status === 422 ? undefined : `HTTP ${res.status}` });
  }
  return results;
}

// ---------------- WooCommerce ----------------
const wooAuth = (ck: string, cs: string) => ({ Authorization: "Basic " + Buffer.from(`${ck}:${cs}`).toString("base64"), Accept: "application/json", "Content-Type": "application/json" });
const wooBase = (storeUrl: string) => storeUrl.replace(/\/$/, "") + "/wp-json/wc/v3";
export async function wooVerify(storeUrl: string, ck: string, cs: string) {
  await assertSafeUrl(storeUrl);
  const res = await http(`${wooBase(storeUrl)}/orders?per_page=1`, { headers: wooAuth(ck, cs) });
  const j = await json(res, "WooCommerce orders");
  if (!Array.isArray(j)) throw new PlatformError("invalid_response", "WooCommerce did not return an order list. Is the REST API enabled?");
  return { reachable: true };
}
export async function wooOrdersPage(storeUrl: string, ck: string, cs: string, opts: { since?: string; page: number }) {
  const q = new URLSearchParams({ per_page: "100", page: String(opts.page), orderby: "modified", order: "asc", ...(opts.since ? { modified_after: opts.since } : {}) });
  const res = await http(`${wooBase(storeUrl)}/orders?${q}`, { headers: wooAuth(ck, cs) });
  const j = await json(res, "WooCommerce orders");
  return { orders: (Array.isArray(j) ? j : []) as Record<string, unknown>[], totalPages: Number(res.headers.get("x-wp-totalpages") ?? 1) };
}
export async function wooProductsPage(storeUrl: string, ck: string, cs: string, page: number) {
  const res = await http(`${wooBase(storeUrl)}/products?per_page=100&page=${page}`, { headers: wooAuth(ck, cs) });
  const j = await json(res, "WooCommerce products");
  return { products: (Array.isArray(j) ? j : []) as Record<string, unknown>[], totalPages: Number(res.headers.get("x-wp-totalpages") ?? 1) };
}
export async function wooRegisterWebhooks(storeUrl: string, ck: string, cs: string, integrationId: string, secret: string) {
  const results: { topic: string; ok: boolean; error?: string }[] = [];
  for (const topic of WOO_WEBHOOK_TOPICS) {
    const res = await http(`${wooBase(storeUrl)}/webhooks`, { method: "POST", headers: wooAuth(ck, cs),
      body: JSON.stringify({ name: `MarginX ${topic}`, topic, delivery_url: `${appUrl()}/api/v1/integrations/woocommerce/webhooks/${integrationId}`, secret, status: "active" }) });
    results.push({ topic, ok: res.ok, error: res.ok ? undefined : `HTTP ${res.status}` });
  }
  return results;
}
/** X-WC-Webhook-Signature = base64(HMAC-SHA256(raw body, webhook secret)). */
export function verifyWooWebhook(rawBody: string, header: string | null, secret: string) {
  if (!header) return false;
  const d = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
  return d.length === header.length && crypto.timingSafeEqual(Buffer.from(d), Buffer.from(header));
}

// ---------------- custom website: outbound calls ----------------
export async function postSigned(url: string, secret: string, body: string, event: string) {
  await assertSafeUrl(url);
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  return http(url, { method: "POST", timeoutMs: 10_000, body, headers: { "Content-Type": "application/json", "User-Agent": "MarginX-Webhooks/1.0", "X-MarginX-Event": event, "X-MarginX-Timestamp": String(ts), "X-MarginX-Signature": `v1=${sig}` } });
}
