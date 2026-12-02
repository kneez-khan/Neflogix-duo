/**
 * Centralised data transformation: every platform payload becomes ONE canonical shape
 * (CanonicalOrder / CanonicalProduct), validated with Zod, before anything is stored.
 *
 * Financial rules enforced here:
 *  - An imported order is never "Delivered" and never "paid by the courier". Website statuses map
 *    only to Pending / In Transit / Cancelled. Delivery and COD receipt come from courier settlements.
 *  - cod_amount = what the courier must collect at the door: the order total for unpaid COD, otherwise 0.
 *    Total already includes shipping and discounts; those are stored separately for reference only,
 *    so they are never added again.
 *  - Selling price is never used as product cost. cost_price is only stored when the source sends it explicitly.
 */
import { z } from "zod";

const money = z.coerce.number().finite().min(0).max(100_000_000).transform(n => Math.round(n * 100) / 100);
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => z.union([z.string(), z.number()]).transform(v => String(v).trim()).pipe(z.string().max(max)).optional().nullable();

export const PAYMENT_STATUSES = ["pending", "paid", "partially_paid", "refunded", "voided", "unknown"] as const;
export const CanonicalItem = z.object({
  external_product_id: optText(64),
  sku: optText(64),
  name: text(200).min(1, "Item name is required."),
  quantity: z.coerce.number().int().min(1).max(10_000),
  unit_price: money,
  discount: money.optional().default(0),
});
export const CanonicalOrder = z.object({
  external_order_id: z.union([z.string(), z.number()]).transform(v => String(v).trim()).pipe(z.string().min(1, "external_order_id is required.").max(64).regex(/^[\w.:#/-]+$/, "external_order_id has invalid characters.")),
  order_number: optText(64),
  order_date: z.coerce.date({ message: "order_date must be an ISO date." }).refine(d => d.getTime() < Date.now() + 86_400_000, "order_date is in the future."),
  status: text(40).min(1).default("pending"),
  payment_method: text(60).default("unknown"),
  payment_status: z.string().trim().toLowerCase().pipe(z.enum(PAYMENT_STATUSES)).default("unknown"),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "currency must be a 3-letter ISO code."),
  total: money,
  subtotal: money.optional().nullable(),
  discount: money.optional().default(0),
  shipping: money.optional().default(0),
  cod_amount: money.optional().nullable(),
  customer: z.object({
    name: optText(120), phone: optText(30), city: optText(80), address: optText(300),
  }).partial().optional().default({}),
  courier: optText(60),
  tracking: optText(60),
  items: z.array(CanonicalItem).min(1, "An order needs at least one item.").max(500),
  updated_at: z.coerce.date().optional().nullable(),
});
export type CanonicalOrder = z.infer<typeof CanonicalOrder>;

export const CanonicalProduct = z.object({
  external_product_id: z.union([z.string(), z.number()]).transform(v => String(v).trim()).pipe(z.string().min(1).max(64)),
  name: text(200).min(1),
  sku: optText(64),
  price: money.optional().nullable(),
  cost_price: money.optional().nullable(),
  status: z.string().trim().toLowerCase().pipe(z.enum(["active", "draft", "archived"])).default("active"),
});
export type CanonicalProduct = z.infer<typeof CanonicalProduct>;

/** MarginX order status for an imported order. Never Delivered or Returned: those come from courier evidence. */
export function marginxStatus(externalStatus: string): "Pending" | "In Transit" | "Cancelled" {
  const s = externalStatus.toLowerCase().replace(/[\s_-]+/g, "");
  if (/(cancel|refund|fail|void|trash)/.test(s)) return "Cancelled";
  if (/(ship|fulfil|dispatch|transit|complete|deliver|outfordelivery)/.test(s)) return "In Transit";
  return "Pending";
}
const COD_RE = /\b(cod|cash[\s_-]*on[\s_-]*delivery)\b/i;
export function isCod(paymentMethod: string) { return COD_RE.test(paymentMethod) || paymentMethod.trim().toLowerCase() === "cod"; }

/** Amount the courier must collect. Unpaid COD → total (or explicit cod_amount); prepaid/paid → 0. */
export function codAmount(o: CanonicalOrder): number {
  if (o.cod_amount != null) return o.cod_amount;
  if (!isCod(o.payment_method)) return 0;
  return ["paid", "refunded", "voided"].includes(o.payment_status) ? 0 : o.total;
}

/** Sanity checks that don't block import but are logged. */
export function warningsFor(o: CanonicalOrder): string[] {
  const w: string[] = [];
  const itemsTotal = Math.round(o.items.reduce((s, i) => s + i.quantity * i.unit_price - (i.discount ?? 0), 0) * 100) / 100;
  if (o.subtotal != null && Math.abs(o.subtotal - itemsTotal) > 1) w.push(`subtotal ${o.subtotal} differs from item lines ${itemsTotal}`);
  const expected = Math.round(((o.subtotal ?? itemsTotal) - o.discount + o.shipping) * 100) / 100;
  if (Math.abs(expected - o.total) > 1) w.push(`total ${o.total} ≠ subtotal − discount + shipping (${expected}); total is used as sent`);
  if (o.cod_amount != null && o.cod_amount > o.total) w.push("cod_amount exceeds order total");
  return w;
}

// ---------------- custom website: user-defined field mapping ----------------
export type MappingEntity = "order" | "item" | "product";
export interface FieldMapping { entity: MappingEntity; target: string; source: string }
export const ORDER_TARGETS = ["external_order_id", "order_number", "order_date", "status", "payment_method", "payment_status", "currency", "total", "subtotal", "discount", "shipping", "cod_amount",
  "customer.name", "customer.phone", "customer.city", "customer.address", "courier", "tracking", "items", "updated_at"] as const;
export const ITEM_TARGETS = ["external_product_id", "sku", "name", "quantity", "unit_price", "discount"] as const;
export const PRODUCT_TARGETS = ["external_product_id", "name", "sku", "price", "cost_price", "status"] as const;
/** Defaults: canonical names map to themselves. Examples of custom names are shown in the UI. */
export const DEFAULT_MAPPINGS: FieldMapping[] = [
  ...ORDER_TARGETS.map(t => ({ entity: "order" as const, target: t, source: t })),
  ...ITEM_TARGETS.map(t => ({ entity: "item" as const, target: t, source: t })),
  ...PRODUCT_TARGETS.map(t => ({ entity: "product" as const, target: t, source: t })),
];
const SOURCE_RE = /^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*|\[\d+\])*$/;
export const validSourcePath = (s: string) => SOURCE_RE.test(s) && s.length <= 120;

function getPath(obj: unknown, p: string): unknown {
  let cur: unknown = obj;
  for (const part of p.replace(/\[(\d+)\]/g, ".$1").split(".")) {
    if (cur == null || typeof cur !== "object" || !Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
function setPath(obj: Record<string, unknown>, p: string, v: unknown) {
  const parts = p.split("."); let cur = obj;
  for (const k of parts.slice(0, -1)) { cur[k] = (cur[k] as Record<string, unknown>) ?? {}; cur = cur[k] as Record<string, unknown>; }
  cur[parts.at(-1)!] = v;
}
function applyMapping(src: unknown, targets: readonly string[], map: Map<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const t of targets) { const v = getPath(src, map.get(t) ?? t); if (v !== undefined) setPath(out, t, v); }
  return out;
}
export function mapCustomOrder(raw: unknown, mappings: FieldMapping[]) {
  const om = new Map(mappings.filter(m => m.entity === "order").map(m => [m.target, m.source]));
  const im = new Map(mappings.filter(m => m.entity === "item").map(m => [m.target, m.source]));
  const o = applyMapping(raw, ORDER_TARGETS, om);
  if (Array.isArray(o.items)) o.items = o.items.map(it => applyMapping(it, ITEM_TARGETS, im));
  return CanonicalOrder.safeParse(o);
}
export function mapCustomProduct(raw: unknown, mappings: FieldMapping[]) {
  const pm = new Map(mappings.filter(m => m.entity === "product").map(m => [m.target, m.source]));
  return CanonicalProduct.safeParse(applyMapping(raw, PRODUCT_TARGETS, pm));
}

// ---------------- Shopify (Admin REST order/product resources) ----------------
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export function mapShopifyOrder(o: J) {
  const ship = o.shipping_address ?? o.billing_address ?? {};
  const gateways: string[] = o.payment_gateway_names ?? (o.gateway ? [o.gateway] : []);
  const f = (o.fulfillments ?? [])[0] ?? {};
  const fin: string = o.financial_status ?? "unknown";
  return CanonicalOrder.safeParse({
    external_order_id: o.id, order_number: o.name ?? o.order_number, order_date: o.created_at,
    status: o.cancelled_at ? "cancelled" : o.fulfillment_status === "fulfilled" ? "fulfilled" : o.fulfillment_status ?? "pending",
    payment_method: gateways.join(", ") || "unknown",
    payment_status: fin === "paid" ? "paid" : fin === "partially_paid" ? "partially_paid" : fin === "refunded" || fin === "partially_refunded" ? "refunded" : fin === "voided" ? "voided" : fin === "pending" || fin === "authorized" ? "pending" : "unknown",
    currency: o.currency, total: o.total_price, subtotal: o.subtotal_price, discount: o.total_discounts ?? 0,
    shipping: o.total_shipping_price_set?.shop_money?.amount ?? (o.shipping_lines ?? []).reduce((s: number, l: J) => s + Number(l.price ?? 0), 0),
    customer: { name: ship.name ?? [ship.first_name, ship.last_name].filter(Boolean).join(" "), phone: ship.phone ?? o.phone, city: ship.city, address: [ship.address1, ship.address2].filter(Boolean).join(", ") },
    courier: f.tracking_company ?? null, tracking: f.tracking_number ?? null,
    items: (o.line_items ?? []).map((li: J) => ({ external_product_id: li.product_id, sku: li.sku || null, name: li.title ?? li.name, quantity: li.quantity, unit_price: li.price, discount: li.total_discount ?? 0 })),
    updated_at: o.updated_at,
  });
}
export function mapShopifyProduct(p: J) {
  const v = (p.variants ?? [])[0] ?? {};
  return CanonicalProduct.safeParse({ external_product_id: p.id, name: p.title, sku: v.sku || null, price: v.price ?? null, cost_price: null, status: p.status ?? "active" });
}

// ---------------- WooCommerce (REST v3) ----------------
export function mapWooOrder(o: J) {
  const ship = o.shipping?.address_1 ? o.shipping : o.billing ?? {};
  return CanonicalOrder.safeParse({
    external_order_id: o.id, order_number: o.number, order_date: o.date_created_gmt ? o.date_created_gmt + "Z" : o.date_created,
    status: o.status, payment_method: o.payment_method || o.payment_method_title || "unknown",
    payment_status: o.status === "refunded" ? "refunded" : o.date_paid_gmt || o.date_paid ? "paid" : "pending",
    currency: o.currency, total: o.total, discount: o.discount_total ?? 0, shipping: o.shipping_total ?? 0,
    customer: { name: [ship.first_name, ship.last_name].filter(Boolean).join(" "), phone: o.billing?.phone ?? ship.phone, city: ship.city, address: [ship.address_1, ship.address_2].filter(Boolean).join(", ") },
    items: (o.line_items ?? []).map((li: J) => ({ external_product_id: li.product_id, sku: li.sku || null, name: li.name, quantity: li.quantity, unit_price: li.price ?? (Number(li.subtotal) / Math.max(1, li.quantity)) })),
    updated_at: o.date_modified_gmt ? o.date_modified_gmt + "Z" : o.date_modified,
  });
}
export function mapWooProduct(p: J) {
  return CanonicalProduct.safeParse({ external_product_id: p.id, name: p.name, sku: p.sku || null, price: p.price === "" ? null : p.price, cost_price: null, status: p.status === "publish" ? "active" : p.status === "draft" ? "draft" : "archived" });
}

export const issuesOf = (e: z.ZodError) => e.issues.slice(0, 10).map(i => ({ field: i.path.join(".") || "(root)", message: i.message }));
