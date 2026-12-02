/** Read models for the Integration Hub UI. Credentials never appear in any of these. */
import { listApiKeys } from "./credentials";
import { appUrl, missingShopifyConfig, shopifyConfigured } from "./platforms";
import { all, getSettings, one, type IntegrationRow, type JobRow, type OrderRow } from "./store";

export function integrationView(i: IntegrationRow) {
  const n = (sql: string, ...p: unknown[]) => one<{ n: number }>(sql, ...p)?.n ?? 0;
  const last24 = new Date(Date.now() - 86_400_000).toISOString();
  return {
    id: i.id, platform: i.platform, name: i.name, url: i.url, technology: i.technology, description: i.description,
    status: i.status, statusMessage: i.status_message, createdAt: i.created_at, lastVerifiedAt: i.last_verified_at, lastSyncAt: i.last_sync_at, lastSuccessAt: i.last_success_at,
    credentialsRotatedAt: i.credentials_rotated_at, disconnectedAt: i.disconnected_at, outboundUrl: i.outbound_url, outboundEvents: JSON.parse(i.outbound_events || "[]") as string[],
    stats: {
      orders: n("SELECT COUNT(*) n FROM integration_orders WHERE integration_id=?", i.id),
      products: n("SELECT COUNT(*) n FROM integration_products WHERE integration_id=?", i.id),
      syncErrors: n("SELECT COUNT(*) n FROM integration_sync_jobs WHERE integration_id=? AND status='failed' AND created_at>=?", i.id, last24)
        + n("SELECT COUNT(*) n FROM integration_webhook_events WHERE integration_id=? AND status='failed' AND received_at>=?", i.id, last24),
      failedRequests24h: n("SELECT COUNT(*) n FROM integration_api_usage WHERE integration_id=? AND status>=400 AND at>=?", i.id, last24),
      apiCalls24h: n("SELECT COUNT(*) n FROM integration_api_usage WHERE integration_id=? AND at>=?", i.id, last24),
      pendingJobs: n("SELECT COUNT(*) n FROM integration_sync_jobs WHERE integration_id=? AND status IN ('queued','running')", i.id),
      webhooksIn24h: n("SELECT COUNT(*) n FROM integration_webhook_events WHERE integration_id=? AND direction='in' AND received_at>=?", i.id, last24),
      lastWebhookAt: one<{ t: string }>("SELECT MAX(received_at) t FROM integration_webhook_events WHERE integration_id=? AND direction='in'", i.id)?.t ?? null,
    },
  };
}
export type IntegrationView = ReturnType<typeof integrationView>;

export function jobView(j: JobRow & { integration_name?: string }) {
  return { id: j.id, integrationId: j.integration_id, integrationName: j.integration_name, kind: j.kind, status: j.status, attempts: j.attempts, maxAttempts: j.max_attempts,
    progressTotal: j.progress_total, progressDone: j.progress_done, imported: j.imported, updated: j.updated, skipped: j.skipped, failed: j.failed, error: j.error,
    triggeredBy: j.triggered_by, createdAt: j.created_at, startedAt: j.started_at, finishedAt: j.finished_at, runAfter: j.run_after };
}

export function orderView(o: OrderRow & { integration_name?: string; platform?: string }) {
  return { id: o.id, integrationId: o.integration_id, integrationName: o.integration_name, platform: o.platform, externalOrderId: o.external_order_id, orderNumber: o.order_number,
    orderDate: o.order_date, status: o.status, externalStatus: o.external_status, paymentMethod: o.payment_method, paymentStatus: o.payment_status, currency: o.currency,
    codAmount: o.cod_amount, total: o.total, subtotal: o.subtotal, discount: o.discount, shipping: o.shipping, customerName: o.customer_name, customerPhone: o.customer_phone,
    city: o.city, address: o.address, courier: o.courier, tracking: o.tracking, items: JSON.parse(o.items), version: o.version, createdAt: o.created_at, updatedAt: o.updated_at };
}

interface Filters { integrationId?: string; status?: string; from?: string; to?: string; limit?: number }
const range = (col: string, f: Filters, params: unknown[]) => {
  let w = ""; if (f.from) { w += ` AND ${col} >= ?`; params.push(f.from); } if (f.to) { w += ` AND ${col} <= ?`; params.push(f.to + "T23:59:59.999Z"); } return w;
};

export function listJobs(businessId: string, f: Filters) {
  const p: unknown[] = [businessId]; let w = "j.business_id = ?";
  if (f.integrationId) { w += " AND j.integration_id = ?"; p.push(f.integrationId); }
  if (f.status) { w += " AND j.status = ?"; p.push(f.status); }
  w += range("j.created_at", f, p);
  return all<JobRow & { integration_name: string }>(`SELECT j.*, i.name integration_name FROM integration_sync_jobs j JOIN integrations i ON i.id=j.integration_id WHERE ${w} ORDER BY j.created_at DESC LIMIT ?`, ...p, f.limit ?? 200).map(jobView);
}
export function listLogs(businessId: string, f: Filters & { jobId?: string; level?: string }) {
  const p: unknown[] = [businessId]; let w = "l.business_id = ?";
  if (f.integrationId) { w += " AND l.integration_id = ?"; p.push(f.integrationId); }
  if (f.jobId) { w += " AND l.job_id = ?"; p.push(f.jobId); }
  if (f.level) { w += " AND l.level = ?"; p.push(f.level); }
  w += range("l.created_at", f, p);
  return all<Record<string, unknown>>(`SELECT l.id, l.integration_id integrationId, i.name integrationName, l.job_id jobId, l.level, l.message, l.ref, l.actor, l.created_at createdAt
    FROM integration_sync_logs l JOIN integrations i ON i.id=l.integration_id WHERE ${w} ORDER BY l.created_at DESC LIMIT ?`, ...p, f.limit ?? 300);
}
export function listEvents(businessId: string, f: Filters & { direction?: string }) {
  const p: unknown[] = [businessId]; let w = "e.business_id = ?";
  if (f.integrationId) { w += " AND e.integration_id = ?"; p.push(f.integrationId); }
  if (f.status) { w += " AND e.status = ?"; p.push(f.status); }
  if (f.direction) { w += " AND e.direction = ?"; p.push(f.direction); }
  w += range("e.received_at", f, p);
  return all<Record<string, unknown>>(`SELECT e.id, e.integration_id integrationId, i.name integrationName, i.platform, e.direction, e.provider_event_id providerEventId, e.topic, e.status, e.attempts, e.error,
    e.received_at receivedAt, e.processed_at processedAt, e.next_attempt_at nextAttemptAt FROM integration_webhook_events e JOIN integrations i ON i.id=e.integration_id WHERE ${w} ORDER BY e.received_at DESC LIMIT ?`, ...p, f.limit ?? 200);
}
export function listOrders(businessId: string, f: Filters & { q?: string; since?: string }) {
  const p: unknown[] = [businessId]; let w = "o.business_id = ?";
  if (f.integrationId) { w += " AND o.integration_id = ?"; p.push(f.integrationId); }
  if (f.status) { w += " AND o.status = ?"; p.push(f.status); }
  if (f.since) { w += " AND o.updated_at > ?"; p.push(f.since); }
  if (f.q) { w += " AND (o.order_number LIKE ? OR o.external_order_id LIKE ? OR o.tracking LIKE ?)"; const q = `%${f.q}%`; p.push(q, q, q); }
  w += range("o.order_date", f, p);
  return all<OrderRow & { integration_name: string; platform: string }>(`SELECT o.*, i.name integration_name, i.platform FROM integration_orders o JOIN integrations i ON i.id=o.integration_id WHERE ${w} ORDER BY o.updated_at ASC LIMIT ?`, ...p, f.limit ?? 1000).map(orderView);
}

export function dashboard(businessId: string, f: Filters) {
  const p: unknown[] = [businessId]; let iw = "business_id = ?";
  if (f.integrationId) { iw += " AND integration_id = ?"; p.push(f.integrationId); }
  const dr = (col: string) => { const q: unknown[] = [...p]; return { w: iw + range(col, f, q), q }; };
  const cnt = (table: string, extra: string, col: string) => { const { w, q } = dr(col); return one<{ n: number }>(`SELECT COUNT(*) n FROM ${table} WHERE ${w} ${extra}`, ...q)?.n ?? 0; };
  const integrations = all<IntegrationRow>("SELECT * FROM integrations WHERE business_id = ? ORDER BY created_at DESC", businessId).filter(i => !f.integrationId || i.id === f.integrationId);
  const days: { label: string; succeeded: number; failed: number; orders: number }[] = [];
  for (let d = 13; d >= 0; d--) {
    const day = new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
    days.push({ label: day.slice(5),
      succeeded: one<{ n: number }>(`SELECT COUNT(*) n FROM integration_sync_jobs WHERE ${iw} AND status IN ('succeeded','partial') AND substr(created_at,1,10)=?`, ...p, day)?.n ?? 0,
      failed: one<{ n: number }>(`SELECT COUNT(*) n FROM integration_sync_jobs WHERE ${iw} AND status='failed' AND substr(created_at,1,10)=?`, ...p, day)?.n ?? 0,
      orders: one<{ n: number }>(`SELECT COUNT(*) n FROM integration_orders WHERE ${iw.replace("integration_id", "integration_id")} AND substr(created_at,1,10)=?`, ...p, day)?.n ?? 0 });
  }
  return {
    kpis: {
      connected: integrations.filter(i => i.status === "connected").length, total: integrations.filter(i => i.status !== "disconnected").length,
      needsAttention: integrations.filter(i => ["error", "pending", "requires_setup"].includes(i.status)).length,
      importedOrders: cnt("integration_orders", "", "created_at"), updatedOrders: cnt("integration_orders", "AND version > 1", "updated_at"),
      successfulSyncs: cnt("integration_sync_jobs", "AND status IN ('succeeded','partial')", "created_at"), failedSyncs: cnt("integration_sync_jobs", "AND status='failed'", "created_at"),
      pendingJobs: one<{ n: number }>(`SELECT COUNT(*) n FROM integration_sync_jobs WHERE ${iw} AND status IN ('queued','running')`, ...p)?.n ?? 0,
      apiCalls: cnt("integration_api_usage", "", "at"), apiErrors: cnt("integration_api_usage", "AND status >= 400", "at"),
      webhooksIn: cnt("integration_webhook_events", "AND direction='in'", "received_at"), webhooksFailed: cnt("integration_webhook_events", "AND status='failed'", "received_at"),
      lastSyncAt: integrations.map(i => i.last_success_at).filter(Boolean).sort().at(-1) ?? null,
    },
    daily: days,
    integrations: integrations.map(integrationView),
    recentEvents: listEvents(businessId, { ...f, limit: 12 }),
    recentErrors: listLogs(businessId, { ...f, level: "error", limit: 10 }),
    activeJobs: listJobs(businessId, { integrationId: f.integrationId, limit: 10 }).filter(j => j.status === "queued" || j.status === "running"),
  };
}

export function usage(businessId: string, integrationId?: string) {
  const p: unknown[] = [businessId, new Date(Date.now() - 7 * 86_400_000).toISOString()]; let w = "business_id = ? AND at >= ?";
  if (integrationId) { w += " AND integration_id = ?"; p.push(integrationId); }
  return all<{ endpoint: string; method: string; calls: number; errors: number; avg_ms: number }>(
    `SELECT endpoint, method, COUNT(*) calls, SUM(CASE WHEN status>=400 THEN 1 ELSE 0 END) errors, CAST(AVG(latency_ms) AS INTEGER) avg_ms FROM integration_api_usage WHERE ${w} GROUP BY endpoint, method ORDER BY calls DESC`, ...p);
}

export function platformAvailability(businessId: string) {
  return {
    shopify: { available: shopifyConfigured(), missing: missingShopifyConfig() },
    woocommerce: { available: true, webhooks: !!appUrl(), note: appUrl() ? null : "APP_URL is not a public HTTPS URL, so WooCommerce uses scheduled sync instead of webhooks." },
    custom: { available: true },
    appUrl: appUrl(), settings: getSettings(businessId),
  };
}
export { listApiKeys };
