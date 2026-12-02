/**
 * Integration Hub → MarginX order engine bridge (lib/mock/server.ts mergeHubOrders).
 * Checks that imported orders enter Orders / Dashboard / Reconciliation under the existing
 * financial rules, without being treated as delivered or paid.
 *
 *   npm run test:integrations
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, mergeHubOrders, hubBridgeStats } from "../lib/mock/server";
import { DEMO_PASSWORD } from "../lib/mock/data";

const hubOrder = (id: string, extra: Record<string, unknown> = {}) => ({
  id: `eo_${id}`, integrationId: "int_test", integrationName: "Test Store", platform: "custom", externalOrderId: id, orderNumber: `WEB-${id}`,
  orderDate: "2026-11-29T10:00:00Z", status: "Pending", externalStatus: "delivered", paymentMethod: "cod", paymentStatus: "pending", currency: "PKR",
  codAmount: 3050, total: 3050, discount: 200, shipping: 250, customerName: "Test Buyer", customerPhone: "0300", city: "Lahore", address: "St 1", courier: "SWX",
  tracking: `SWXW${id}`, items: [{ sku: "ZL-MUG-05", name: "Mug pair", quantity: 1, unit_price: 3000 }], version: 1, updatedAt: "2026-11-29T10:00:00Z", ...extra,
});

test("Imported orders enter the financial workflow correctly", async () => {
  const login = await handle("POST", "/api/v1/auth/login", { email: "finance@demo.pk", password: DEMO_PASSWORD });
  const tok = (login.body as { token: string }).token;
  const get = async (p: string) => (await handle("GET", "/api/v1" + p, undefined, tok)).body as any; // eslint-disable-line @typescript-eslint/no-explicit-any

  const before = await get("/dashboard/summary");
  assert.equal(mergeHubOrders([hubOrder("1"), hubOrder("2", { courier: "Unknown Couriers Ltd" }), hubOrder("3", { status: "Cancelled", courier: "Indus Express" })]), 2);

  const orders = await get("/orders") as { id: string; orderNo: string; status: string; cod: number; cogs: number; courierName: string; source?: { externalOrderId: string; total: number } }[];
  const o1 = orders.find(o => o.orderNo === "WEB-1")!;
  assert.ok(o1, "imported order appears in Orders");
  assert.equal(o1.status, "Pending", "website said 'delivered', MarginX keeps it Pending until settlement evidence");
  assert.equal(o1.cod, 3050, "COD to collect = order total; shipping/discount not added again");
  assert.equal(o1.cogs, 0, "cost is never inferred from selling price");
  assert.equal(o1.source?.externalOrderId, "1", "external reference preserved");
  assert.equal(orders.find(o => o.orderNo === "WEB-3")?.courierName, "Indus Express", "courier resolved by name");
  assert.ok(!orders.some(o => o.orderNo === "WEB-2"), "unknown courier is held back, not guessed");
  assert.ok(hubBridgeStats().unmatchedCourier.some(x => x.courier === "Unknown Couriers Ltd"));

  const after = await get("/dashboard/summary");
  assert.equal(after.kpis.totalOrders, before.kpis.totalOrders + 2);
  assert.equal(after.kpis.pending, before.kpis.pending + 1, "counted as pending, not delivered");
  assert.equal(after.kpis.delivered, before.kpis.delivered);
  assert.equal(after.kpis.expectedCod, before.kpis.expectedCod, "an imported order doesn't create expected/received COD by itself");
  assert.equal(after.kpis.receivedCod, before.kpis.receivedCod, "COD is not assumed received");

  // Reconciliation treats it as awaiting settlement, never as matched/paid.
  const rec = await get("/reconciliations") as { results: { orderNo: string; type: string; actualNet: number | null }[] };
  const r1 = rec.results.find(r => r.orderNo === "WEB-1");
  assert.ok(!r1 || (r1.type === "PENDING" && r1.actualNet === null), "pending until a courier settlement line exists");

  // Idempotent: same version again changes nothing; a newer version updates in place (no duplicate).
  assert.equal(mergeHubOrders([hubOrder("1")]), 0);
  assert.equal(mergeHubOrders([hubOrder("1", { version: 2, status: "Cancelled" })]), 1);
  const again = await get("/orders") as { orderNo: string; status: string }[];
  assert.equal(again.filter(o => o.orderNo === "WEB-1").length, 1, "never duplicated");
  assert.equal(again.find(o => o.orderNo === "WEB-1")!.status, "Cancelled", "cancellation flows through");
});
