/**
 * Idempotent ingestion of canonical orders/products.
 *  - Unique (integration_id, external_order_id): the same order can never exist twice.
 *  - Content hash: an identical re-send (duplicate webhook, retried request) is a no-op ("skipped").
 *  - Stale protection: an update whose source updated_at is older than the stored one is skipped.
 *  - Only the customer fields needed for COD delivery are kept (name, phone, city, address). Email is dropped.
 */
import { codAmount, marginxStatus, warningsFor, type CanonicalOrder, type CanonicalProduct } from "./mapping";
import { log, newId, now, one, run, sha256, tx, type IntegrationRow, type OrderRow } from "./store";

export type UpsertResult = "imported" | "updated" | "skipped";

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export function upsertOrder(i: IntegrationRow, o: CanonicalOrder, opts: { jobId?: string } = {}): { result: UpsertResult; order: OrderRow; warnings: string[] } {
  const { updated_at, ...content } = o;
  const hash = sha256(stable(content));
  const t = now(); const srcUpdated = updated_at ? updated_at.toISOString() : null;
  const fields = {
    order_number: o.order_number || o.external_order_id, order_date: o.order_date.toISOString(), status: marginxStatus(o.status), external_status: o.status,
    payment_method: o.payment_method, payment_status: o.payment_status, currency: o.currency, cod_amount: codAmount(o), total: o.total,
    subtotal: o.subtotal ?? null, discount: o.discount ?? 0, shipping: o.shipping ?? 0,
    customer_name: o.customer?.name || null, customer_phone: o.customer?.phone || null, city: o.customer?.city || null, address: o.customer?.address || null,
    courier: o.courier || null, tracking: o.tracking || null, items: JSON.stringify(o.items),
  };
  const warnings = warningsFor(o);
  return tx(() => {
    const ex = one<OrderRow>("SELECT * FROM integration_orders WHERE integration_id = ? AND external_order_id = ?", i.id, o.external_order_id);
    if (!ex) {
      const id = newId("eo");
      run(`INSERT INTO integration_orders (id,business_id,integration_id,external_order_id,order_number,order_date,status,external_status,payment_method,payment_status,currency,cod_amount,total,subtotal,discount,shipping,customer_name,customer_phone,city,address,courier,tracking,items,content_hash,version,source_updated_at,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
        id, i.business_id, i.id, o.external_order_id, fields.order_number, fields.order_date, fields.status, fields.external_status, fields.payment_method, fields.payment_status, fields.currency,
        fields.cod_amount, fields.total, fields.subtotal, fields.discount, fields.shipping, fields.customer_name, fields.customer_phone, fields.city, fields.address, fields.courier, fields.tracking, fields.items, hash, srcUpdated, t, t);
      if (warnings.length) log(i, "warn", `Order ${o.external_order_id}: ${warnings.join("; ")}`, { jobId: opts.jobId, ref: o.external_order_id });
      queueOutbound(i, "order.imported", { external_order_id: o.external_order_id, order_number: fields.order_number, status: fields.status });
      return { result: "imported" as const, order: one<OrderRow>("SELECT * FROM integration_orders WHERE id = ?", id)!, warnings };
    }
    if (ex.content_hash === hash || (srcUpdated && ex.source_updated_at && srcUpdated < ex.source_updated_at)) return { result: "skipped" as const, order: ex, warnings: [] };
    run(`UPDATE integration_orders SET order_number=?,order_date=?,status=?,external_status=?,payment_method=?,payment_status=?,currency=?,cod_amount=?,total=?,subtotal=?,discount=?,shipping=?,
         customer_name=?,customer_phone=?,city=?,address=?,courier=?,tracking=?,items=?,content_hash=?,version=version+1,source_updated_at=COALESCE(?,source_updated_at),updated_at=? WHERE id=?`,
      fields.order_number, fields.order_date, fields.status, fields.external_status, fields.payment_method, fields.payment_status, fields.currency, fields.cod_amount, fields.total, fields.subtotal,
      fields.discount, fields.shipping, fields.customer_name, fields.customer_phone, fields.city, fields.address, fields.courier, fields.tracking, fields.items, hash, srcUpdated, t, ex.id);
    if (ex.status !== fields.status) log(i, "info", `Order ${o.external_order_id}: ${ex.status} → ${fields.status}`, { jobId: opts.jobId, ref: o.external_order_id });
    queueOutbound(i, fields.status === "Cancelled" && ex.status !== "Cancelled" ? "order.cancelled" : "order.updated", { external_order_id: o.external_order_id, order_number: fields.order_number, status: fields.status });
    return { result: "updated" as const, order: one<OrderRow>("SELECT * FROM integration_orders WHERE id = ?", ex.id)!, warnings };
  });
}

export function upsertProduct(i: IntegrationRow, p: CanonicalProduct): UpsertResult {
  const hash = sha256(stable(p)); const t = now();
  const ex = one<{ id: string; content_hash: string }>("SELECT id, content_hash FROM integration_products WHERE integration_id = ? AND external_product_id = ?", i.id, p.external_product_id);
  if (!ex) {
    run("INSERT INTO integration_products (id,business_id,integration_id,external_product_id,name,sku,price,cost_price,status,content_hash,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      newId("ep"), i.business_id, i.id, p.external_product_id, p.name, p.sku ?? null, p.price ?? null, p.cost_price ?? null, p.status, hash, t, t);
    return "imported";
  }
  if (ex.content_hash === hash) return "skipped";
  run("UPDATE integration_products SET name=?, sku=?, price=?, cost_price=?, status=?, content_hash=?, updated_at=? WHERE id=?", p.name, p.sku ?? null, p.price ?? null, p.cost_price ?? null, p.status, hash, t, ex.id);
  return "updated";
}

// ---------------- request idempotency (Idempotency-Key header) ----------------
export function idempotencyLookup(integrationId: string, key: string, requestHash: string): { status: number; body: unknown } | "conflict" | null {
  const r = one<{ request_hash: string; status: number; response: string }>("SELECT request_hash, status, response FROM integration_idempotency WHERE integration_id = ? AND idem_key = ?", integrationId, key);
  if (!r) return null;
  if (r.request_hash !== requestHash) return "conflict";
  return { status: r.status, body: JSON.parse(r.response) };
}
export function idempotencyStore(integrationId: string, key: string, requestHash: string, status: number, body: unknown) {
  run("INSERT OR IGNORE INTO integration_idempotency (integration_id,idem_key,request_hash,status,response,created_at) VALUES (?,?,?,?,?,?)", integrationId, key, requestHash, status, JSON.stringify(body), now());
}

// ---------------- outbound events (delivered by the worker in engine.ts) ----------------
export const OUTBOUND_EVENTS = ["order.imported", "order.updated", "order.cancelled", "sync.failed"] as const;
export function queueOutbound(i: IntegrationRow, topic: string, data: Record<string, unknown>) {
  if (i.platform !== "custom" || !i.outbound_url) return;
  const events: string[] = JSON.parse(i.outbound_events || "[]");
  if (!events.includes(topic)) return;
  const id = newId("evt"); const payload = JSON.stringify({ id, type: topic, created_at: now(), integration_id: i.id, data });
  run("INSERT INTO integration_webhook_events (id,business_id,integration_id,direction,provider_event_id,topic,status,payload,payload_hash,next_attempt_at,received_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    newId("whe"), i.business_id, i.id, "out", id, topic, "pending", payload, sha256(payload), now(), now());
}
