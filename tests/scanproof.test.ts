/**
 * MarginX ScanProof — API integration tests.
 * Runs the real API stack (lib/mock/server.ts → lib/scanproof/server.ts) in Node:
 * authentication, RBAC, validation, lifecycle, evidence integrity, disputes, analytics and
 * the Order Management / COD integrations. IndexedDB is absent in Node, so the store uses
 * its in-memory fallback; all other logic (WebCrypto, hashing, signing) is identical.
 *
 *   npm run test:scanproof
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { handle } from "../lib/mock/server";
import { DEMO_PASSWORD } from "../lib/mock/data";

type R = { status: number; body: any };
const call = (method: string, path: string, token?: string, body?: unknown) => handle(method, "/api/v1" + path, body, token) as Promise<R>;
async function login(email: string) { const r = await call("POST", "/auth/login", undefined, { email, password: DEMO_PASSWORD }); assert.equal(r.status, 200, `login ${email}`); return r.body.token as string; }
/** Minimal byte arrays that pass magic-byte sniffing. Random tails make each "photo" unique. */
const jpeg = () => { const b = new Uint8Array(512); crypto.getRandomValues(b); b.set([0xff, 0xd8, 0xff, 0xe0]); return "data:image/jpeg;base64," + Buffer.from(b).toString("base64"); };
const png = () => { const b = new Uint8Array(256); crypto.getRandomValues(b); b.set([0x89, 0x50, 0x4e, 0x47]); return Buffer.from(b).toString("base64"); };
const dev = { userAgent: "node-test", platform: "test", online: true };

test("ScanProof end-to-end", async t => {
  const admin = await login("admin@demo.pk"), fin = await login("finance@demo.pk"), ops = await login("ops@demo.pk");
  const viewer = await login("viewer@demo.pk"), wh = await login("warehouse@demo.pk"), cr = await login("courier@demo.pk");

  const orders = (await call("GET", "/orders", admin)).body as any[];
  const o1 = orders.find(o => o.status === "Pending" && o.courierId === "c1") ?? orders.find(o => o.courierId === "c1" && o.status !== "Cancelled");
  const o2 = orders.find(o => o.courierId !== "c1" && o.status !== "Cancelled");
  const cancelled = orders.find(o => o.status === "Cancelled");
  assert.ok(o1 && o2, "seed orders available");

  let qr1: any, payload1 = "", parcelId = "";
  await t.test("QR generation: permission, uniqueness, opaque payload", async () => {
    assert.equal((await call("POST", "/scanproof/qr", wh, { orderId: o1.id })).status, 403, "warehouse cannot generate");
    assert.equal((await call("POST", "/scanproof/qr", viewer, { orderId: o1.id })).status, 403, "viewer cannot generate");
    const r = await call("POST", "/scanproof/qr", admin, { orderId: o1.id }); assert.equal(r.status, 201); qr1 = r.body; parcelId = r.body ? (await call("GET", `/scanproof/by-order/${o1.id}`, admin)).body.parcelId : "";
    assert.equal((await call("POST", "/scanproof/qr", admin, { orderId: o1.id })).status, 409, "no second active QR");
    if (cancelled) assert.equal((await call("POST", "/scanproof/qr", admin, { orderId: cancelled.id })).status, 422, "cancelled not eligible");
    const l = await call("POST", "/scanproof/qr/labels", wh, { qrIds: [qr1.id] }); assert.equal(l.status, 200);
    payload1 = l.body[0].payload;
    assert.match(payload1, /^MXP1\.[A-Za-z0-9_-]{22}$/, "payload is prefix + 128-bit token");
    for (const leak of [o1.orderNo, o1.tracking, o1.customer, String(o1.cod), o1.phone]) assert.ok(!payload1.includes(leak), `payload leaks ${leak}`);
    assert.equal((await call("POST", "/scanproof/qr/labels", cr, { qrIds: [qr1.id] })).status, 403, "courier cannot print labels");
  });

  await t.test("Bulk generation skips duplicates, cancelled and unknown orders", async () => {
    const ids = [o2.id, o1.id, "does-not-exist", ...(cancelled ? [cancelled.id] : [])];
    const r = await call("POST", "/scanproof/qr/bulk", ops, { orderIds: ids }); assert.equal(r.status, 201);
    assert.equal(r.body.created.length, 1);
    assert.equal(r.body.skipped.length, ids.length - 1);
    assert.equal((await call("POST", "/scanproof/qr/bulk", admin, { orderIds: Array.from({ length: 501 }, (_, i) => `x${i}`) })).status, 400, "bulk cap 500");
  });

  await t.test("Scanning: accepted, duplicate, invalid, unauthorized, forbidden", async () => {
    const a = await call("POST", "/scanproof/scan", wh, { code: payload1, purpose: "packing", method: "camera", device: dev });
    assert.equal(a.body.result, "accepted"); assert.equal(a.body.parcel.orderNo, o1.orderNo); assert.ok(a.body.checks.length >= 4);
    assert.equal(a.body.parcel.customerFirstName, o1.customer.split(" ")[0], "only first name exposed");
    assert.equal((await call("POST", "/scanproof/scan", wh, { code: payload1, purpose: "packing", method: "camera", device: dev })).body.result, "duplicate");
    assert.equal((await call("POST", "/scanproof/scan", wh, { code: payload1, purpose: "lookup", method: "camera" })).body.result, "accepted", "different checkpoint is not a duplicate");
    assert.equal((await call("POST", "/scanproof/scan", wh, { code: "MXP1.AAAAAAAAAAAAAAAAAAAAAA", purpose: "lookup", method: "camera" })).body.result, "invalid");
    assert.equal((await call("POST", "/scanproof/scan", wh, { code: "<script>alert(1)</script>", purpose: "lookup", method: "manual" })).body.result, "invalid");
    assert.equal((await call("POST", "/scanproof/scan", wh, { code: o1.tracking, purpose: "lookup", method: "manual" })).body.result, "duplicate", "same person, same checkpoint, inside the window");
    const man = await call("POST", "/scanproof/scan", ops, { code: o1.tracking, purpose: "lookup", method: "manual" });
    assert.equal(man.body.result, "accepted", "manual reference by tracking"); assert.match(man.body.message, /QR not presented/);
    const p2 = (await call("GET", `/scanproof/by-order/${o2.id}`, admin)).body;
    const lab2 = (await call("POST", "/scanproof/qr/labels", admin, { qrIds: [(await call("GET", `/scanproof/parcels/${p2.parcelId}`, admin)).body.parcel.qr.id] })).body[0].payload;
    assert.equal((await call("POST", "/scanproof/scan", cr, { code: lab2, purpose: "lookup", method: "camera" })).body.result, "unauthorized", "courier of another company");
    assert.equal((await call("POST", "/scanproof/scan", viewer, { code: payload1, purpose: "lookup", method: "camera" })).status, 403, "viewer cannot scan");
    assert.equal((await call("POST", "/scanproof/scan", wh, { code: "", purpose: "lookup" })).status, 400);
    const scans = (await call("GET", "/scanproof/scans", admin)).body as any[];
    assert.ok(scans.some(s => s.result === "duplicate") && scans.some(s => s.result === "invalid") && scans.some(s => s.result === "unauthorized"));
    assert.ok(scans.every(s => !("codeHash" in s)), "raw/hashed codes not exposed");
    assert.ok(scans[0].device, "device log linked");
  });

  await t.test("Lifecycle: invalid transitions and proof requirements are enforced", async () => {
    assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/status`, wh, { to: "READY_FOR_DISPATCH" })).status, 422, "skip ahead blocked");
    assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/status`, cr, { to: "AWAITING_PACKING" })).status, 403, "courier cannot start packing");
    assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/status`, wh, { to: "AWAITING_PACKING" })).status, 200);
    assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/status`, wh, { to: "DELIVERED" })).status, 422);
  });

  let packingProofId = "", photoId = "", photoData = "";
  await t.test("Packing proof: secure upload validation", async () => {
    const url = (stage: string, extra: object) => call("POST", `/scanproof/parcels/${parcelId}/proofs`, wh, { stage, condition: "Intact", ...extra });
    assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/proofs`, cr, { stage: "packing", condition: "Intact", files: [{ dataUrl: jpeg() }] })).status, 403, "courier cannot record packing");
    assert.equal((await url("packing", { files: [] })).status, 400, "photo required");
    assert.equal((await url("packing", { files: [{ dataUrl: "data:image/jpeg;base64," + png() }] })).status, 400, "content/type mismatch rejected");
    assert.equal((await url("packing", { files: [{ dataUrl: "data:image/jpeg;base64," + Buffer.from("not an image at all").toString("base64") }] })).status, 400, "non-image rejected");
    assert.equal((await url("packing", { files: [{ dataUrl: "data:image/svg+xml;base64," + Buffer.from("<svg/>").toString("base64") }] })).status, 400, "svg rejected");
    const big = new Uint8Array(2.6 * 1024 * 1024); big.set([0xff, 0xd8, 0xff]);
    assert.equal((await url("packing", { files: [{ dataUrl: "data:image/jpeg;base64," + Buffer.from(big).toString("base64") }] })).status, 400, "oversize rejected");
    photoData = jpeg();
    const ok = await url("packing", { files: [{ dataUrl: photoData, name: "../../etc/passwd.jpg" }, { dataUrl: jpeg() }], notes: "Sealed with tamper tape" });
    assert.equal(ok.status, 201); assert.equal(ok.body.parcel.status, "PACKING_PROOF_UPLOADED");
    assert.ok(!ok.body.proof.attachments[0].originalName.includes("/"), "filename sanitised");
    assert.match(ok.body.proof.attachments[0].sha256, /^[0-9a-f]{64}$/);
    packingProofId = ok.body.proof.id; photoId = ok.body.proof.attachments[0].id;
    assert.equal((await url("packing", { files: [{ dataUrl: photoData }] })).status, 400, "same photo twice rejected");
  });

  await t.test("Evidence access: signed expiring links bound to the user", async () => {
    const link = (await call("GET", `/scanproof/attachments/${photoId}/link`, fin)).body;
    assert.ok(link.sig && link.exp > Date.now());
    const f = await call("GET", `/scanproof/files/${link.fileId}?exp=${link.exp}&sig=${encodeURIComponent(link.sig)}`, fin);
    assert.equal(f.status, 200); assert.equal(f.body.dataUrl, photoData, "stored bytes are exactly what was uploaded");
    assert.equal((await call("GET", `/scanproof/files/${link.fileId}?exp=${link.exp}&sig=${encodeURIComponent(link.sig)}`, admin)).status, 403, "link is bound to the requesting user");
    assert.equal((await call("GET", `/scanproof/files/${link.fileId}?exp=${link.exp + 1000}&sig=${encodeURIComponent(link.sig)}`, fin)).status, 403, "tampered expiry rejected");
    assert.equal((await call("GET", `/scanproof/files/${link.fileId}?exp=${Date.now() - 1}&sig=${encodeURIComponent(link.sig)}`, fin)).status, 403, "expired rejected");
    assert.equal((await call("GET", `/scanproof/attachments/${photoId}/link`, viewer)).status, 403, "viewer cannot view evidence");
  });

  await t.test("Verification: separation of duties, reasons required", async () => {
    assert.equal((await call("POST", `/scanproof/proofs/${packingProofId}/verify`, wh, { decision: "verified" })).status, 403);
    assert.equal((await call("POST", `/scanproof/proofs/${packingProofId}/verify`, fin, { decision: "rejected", note: "" })).status, 400);
    const v = await call("POST", `/scanproof/proofs/${packingProofId}/verify`, fin, { decision: "verified", note: "Label visible" });
    assert.equal(v.status, 200); assert.equal(v.body.verification, "verified");
    assert.equal((await call("POST", `/scanproof/proofs/${packingProofId}/attachments`, wh, { files: [{ dataUrl: jpeg() }] })).status, 422, "reviewed proof is locked");
  });

  await t.test("Dispatch → delivery: courier handover and delivery evidence", async () => {
    assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/status`, wh, { to: "READY_FOR_DISPATCH" })).status, 200);
    const bad = await call("POST", `/scanproof/parcels/${parcelId}/proofs`, cr, { stage: "dispatch", courierId: "c2", trackingNo: o1.tracking, files: [{ dataUrl: jpeg() }] });
    assert.equal(bad.status, 400, "courier cannot hand over to another company"); assert.ok(bad.body.error.fields.courierId);
    const h = await call("POST", `/scanproof/parcels/${parcelId}/proofs`, cr, { stage: "dispatch", courierId: "c1", trackingNo: o1.tracking, files: [{ dataUrl: jpeg() }] });
    assert.equal(h.status, 201); assert.equal(h.body.parcel.status, "HANDED_OVER");
    for (const to of ["IN_TRANSIT", "OUT_FOR_DELIVERY"]) assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/status`, cr, { to })).status, 200, to);
    assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/status`, cr, { to: "DELIVERED" })).body.error.code, "PROOF_REQUIRED");
    assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/status`, cr, { to: "DELIVERY_FAILED" })).status, 400, "failure reason required");
    const d = await call("POST", `/scanproof/parcels/${parcelId}/proofs`, cr, { stage: "delivery", deliverySource: "courier_confirmation", deliveryReference: "POD-1" });
    assert.equal(d.status, 201, "courier confirmation without a photo is allowed but labelled");
    assert.equal((await call("POST", `/scanproof/parcels/${parcelId}/status`, cr, { to: "DELIVERED" })).status, 200);
    const det = (await call("GET", `/scanproof/parcels/${parcelId}`, admin)).body;
    assert.equal(det.parcel.status, "DELIVERED");
    assert.ok(det.gaps.some((g: any) => g.stage === "delivery" && /confirmation only/.test(g.reason)), "confirmation-only delivery flagged as evidence gap");
    assert.ok(det.timeline.length >= 8); assert.ok(det.history.some((h: any) => h.action === "Verified"));
  });

  await t.test("QR revoke & regenerate", async () => {
    const parcel = (await call("GET", `/scanproof/parcels/${parcelId}`, admin)).body.parcel;
    assert.equal((await call("POST", `/scanproof/qr/${parcel.qr.id}/revoke`, admin, { reason: "x" })).status, 400, "reason required");
    assert.equal((await call("POST", `/scanproof/qr/${parcel.qr.id}/regenerate`, admin, { reason: "Label smudged" })).status, 201);
    assert.equal((await call("POST", "/scanproof/scan", ops, { code: payload1, purpose: "lookup", method: "camera" })).body.result, "revoked", "old label stops working");
    const qrs = (await call("GET", `/scanproof/parcels/${parcelId}`, admin)).body.qrHistory;
    assert.equal(qrs.length, 2); assert.equal(qrs[0].version, 2);
    const np = (await call("POST", "/scanproof/qr/labels", admin, { qrIds: [qrs[0].id] })).body[0].payload;
    assert.notEqual(np, payload1);
    assert.equal((await call("POST", "/scanproof/scan", ops, { code: np, purpose: "lookup", method: "camera" })).body.result, "accepted");
  });

  let disputeId = "";
  await t.test("Disputes: auto-attached evidence, legal hold, resolution restores status", async () => {
    assert.equal((await call("POST", "/scanproof/disputes", ops, { parcelId, reason: "Not delivered" })).status, 403, "ops can view but not open disputes");
    assert.equal((await call("POST", "/scanproof/disputes", fin, { parcelId, reason: "Bogus" })).status, 400);
    const r = await call("POST", "/scanproof/disputes", fin, { parcelId, reason: "COD not remitted", amount: "1500.50", assigneeId: "u2", note: "Customer says paid" });
    assert.equal(r.status, 201); disputeId = r.body.id;
    assert.ok(r.body.notes.some((n: any) => n.kind === "evidence" && /3 proof record/.test(n.text)), "evidence auto-attached");
    assert.equal((await call("POST", "/scanproof/disputes", fin, { parcelId, reason: "Other" })).status, 409, "one open dispute per parcel");
    const b = (await call("GET", `/scanproof/disputes/${disputeId}`, fin)).body;
    assert.equal(b.parcel.status, "DISPUTED"); assert.equal(b.proofs.length, 3); assert.ok(b.scans.length > 0 && b.staff.length >= 3);
    assert.ok(b.order.customer, "finance sees the full customer name in the bundle");
    assert.equal((await call("POST", `/scanproof/attachments/${photoId}/delete`, admin, { reason: "Wrong parcel" })).body.error.code, "LEGAL_HOLD");
    assert.equal((await call("PATCH", `/scanproof/disputes/${disputeId}`, fin, { action: "status", status: "Closed" })).status, 422, "must resolve first");
    assert.equal((await call("PATCH", `/scanproof/disputes/${disputeId}`, fin, { action: "status", status: "Resolved - seller", note: "" })).status, 400);
    assert.equal((await call("PATCH", `/scanproof/disputes/${disputeId}`, fin, { action: "assign", assigneeId: "u6" })).status, 400, "warehouse cannot be assignee");
    assert.equal((await call("PATCH", `/scanproof/disputes/${disputeId}`, fin, { action: "status", status: "Resolved - seller", note: "Courier credited in next batch" })).status, 200);
    assert.equal((await call("GET", `/scanproof/parcels/${parcelId}`, admin)).body.parcel.status, "DELIVERED", "status restored");
    assert.equal((await call("PATCH", `/scanproof/disputes/${disputeId}`, fin, { action: "status", status: "Closed" })).status, 200);
    const del = await call("POST", `/scanproof/attachments/${photoId}/delete`, admin, { reason: "Uploaded to wrong parcel" });
    assert.equal(del.status, 200); assert.equal(del.body.deleted, true);
    const after = (await call("GET", `/scanproof/parcels/${parcelId}`, admin)).body;
    assert.ok(after.proofs.flatMap((p: any) => p.attachments).some((a: any) => a.id === photoId && a.deleted), "soft-deleted photo kept for admin");
    assert.ok(after.history.some((h: any) => h.action === "Soft-deleted"));
    const finView = (await call("GET", `/scanproof/parcels/${parcelId}`, fin)).body;
    assert.ok(!finView.proofs.flatMap((p: any) => p.attachments).some((a: any) => a.id === photoId), "removed photo hidden from non-admins");
  });

  await t.test("Analytics are computed from records", async () => {
    const a = (await call("GET", "/scanproof/analytics", admin)).body;
    assert.equal(a.kpis.qrGenerated, 3); assert.equal(a.kpis.qrActive, 2); assert.equal(a.kpis.qrRevoked, 1);
    assert.ok(a.kpis.duplicateAttempts >= 1); assert.equal(a.kpis.packing.done, 1); assert.equal(a.kpis.dispatch.done, 1);
    assert.equal(a.kpis.delivery.done, 0, "confirmation-only delivery does not count as photo evidence");
    assert.ok(a.kpis.missingEvidence >= 1);
    assert.equal((await call("GET", "/scanproof/analytics", cr)).status, 403, "courier has no analytics");
    const cp = (await call("GET", "/scanproof/parcels", cr)).body as any[];
    assert.ok(cp.length >= 1 && cp.every(p => p.courierId === "c1"), "courier sees only own company's parcels");
    assert.equal((await call("GET", `/scanproof/parcels/${(await call("GET", `/scanproof/by-order/${o2.id}`, admin)).body.parcelId}`, cr)).status, 404, "other company's parcel is invisible");
    assert.equal((await call("GET", "/scanproof/analytics", wh)).status, 403, "warehouse has no analytics");
  });

  await t.test("Integrations: order import auto-QR, COD panel, finance APIs closed to staff roles", async () => {
    const imp = await call("POST", "/orders/import", admin, { rows: [{ order_id: "ZL-99001", order_date: "2026-11-30", tracking_no: "SWX9900001", courier: "SWX", status: "Pending", cod_amount: "2500", weight_kg: "1", city: "Lahore", sku: "ZL-MUG-05", qty: "1", unit_cost: "800" }] });
    assert.equal(imp.status, 201); assert.equal(imp.body.qrGenerated, 1, "eligible imported order got a QR automatically");
    const by = (await call("GET", `/scanproof/by-order/${imp.body.created[0]}`, admin)).body; assert.ok(by.qrActive);
    const withRecon = (await call("GET", `/scanproof/parcels/${parcelId}`, fin)).body.parcel;
    assert.ok("recon" in withRecon, "COD reconciliation linked on parcel");
    for (const p of ["/orders", "/discrepancies", "/dashboard/summary", "/settlements"]) assert.equal((await call("GET", p, wh)).status, 403, `warehouse blocked from ${p}`);
    assert.equal((await call("GET", "/orders", cr)).status, 403);
    const audit = (await call("GET", "/audit-log", admin)).body as any[];
    assert.ok(audit.some(e => e.category === "ScanProof" && e.action === "Generated QR code"));
    assert.ok(audit.some(e => e.category === "ScanProof" && e.outcome === "Denied"), "rejected scans audited");
  });

  await t.test("Settings: admin only, validated", async () => {
    assert.equal((await call("PATCH", "/scanproof/settings", fin, {})).status, 403);
    const s = (await call("GET", "/scanproof/settings", admin)).body;
    assert.equal((await call("PATCH", "/scanproof/settings", admin, { ...s, duplicateWindowSec: 5 })).status, 400);
    assert.equal((await call("PATCH", "/scanproof/settings", admin, { ...s, allowManualReference: false })).status, 200);
    assert.equal((await call("POST", "/scanproof/scan", wh, { code: o1.orderNo, purpose: "lookup", method: "manual" })).body.result, "invalid", "manual reference disabled");
  });

  await t.test("Rate limiting", async () => {
    let limited = 0;
    for (let i = 0; i < 45; i++) if ((await call("POST", "/scanproof/scan", ops, { code: `ZZ-${i}0000`, purpose: "lookup", method: "manual" })).status === 429) limited++;
    assert.ok(limited > 0, "scan rate limit triggers");
  });
});
