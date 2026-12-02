/**
 * MarginX ScanProof API (routes under /api/v1/scanproof/*).
 * Called by lib/mock/server.ts, which handles authentication and the audit trail; this module
 * enforces authorisation, validation, rate limits, lifecycle rules and evidence integrity.
 * Records persist in IndexedDB (lib/scanproof/store.ts). The production equivalent is the
 * schema in supabase/migrations/20261202000000_scanproof.sql.
 *
 * Evidence principle: a photo or a scan is EVIDENCE, not proof of delivery. The API keeps three
 * things separate: uploaded evidence, courier confirmation, and reviewer verification.
 */
import type { Courier, Order, ReconResult, Role, User } from "../types";
import {
  ALLOWED_MIME, CONDITIONS, DISPUTE_REASONS, DISPUTE_STATUSES, MAX_FILES_PER_PROOF, MAX_STORED_BYTES, PROOF_ROLES, PROOF_TRANSITION,
  QR_PREFIX, STAGE_LABEL, STATUS_LABEL, TRANSITIONS, spCan,
  type AttachmentDto, type DeliverySource, type DisputeDto, type DisputeReason, type DisputeStatus, type PackageCondition, type ParcelDto, type ParcelStatus,
  type ProofDto, type ProofStage, type QrCodeDto, type ScanDto, type ScanPurpose, type ScanResult, type SpAction, type TimelineDto, type VerificationState,
} from "./model";
import { blobToDataUrl, dataUrlToBytes, newToken, openToken, randomId, sealToken, sha256Hex, signLink, sniffImage, store, verifyLink } from "./store";

// ---------------- context from the core API ----------------
export interface CoreDb { orders: Order[]; couriers: Courier[]; users: User[]; results: ReconResult[] }
export interface SpResponse { status: number; body: unknown; headers?: Record<string, string>; audit?: { action: string; target: string; details?: string } }
interface Ctx { db: CoreDb; user: User; method: string; seg: string[]; q: URLSearchParams; body: any }

// ---------------- stored row shapes ----------------
interface ParcelRow { id: string; orderId: string; orderNo: string; tracking: string; courierId: string; status: ParcelStatus; statusBeforeDispute?: ParcelStatus; visited: ParcelStatus[]; createdAt: string; updatedAt: string; createdBy: string; deletedAt?: string }
interface QrRow { id: string; parcelId: string; orderId: string; tokenHash: string; tokenSealed: string; version: number; status: "active" | "revoked"; createdAt: string; createdBy: string; revokedAt?: string; revokedBy?: string; revokeReason?: string }
interface ScanRow { id: string; at: string; parcelId?: string; qrId?: string; userId: string; actor: string; actorRole: Role; result: ScanResult; purpose: ScanPurpose; method: "camera" | "manual"; message: string; codeHash: string; deviceLogId?: string }
interface ProofRow { id: string; parcelId: string; stage: ProofStage; createdAt: string; createdBy: string; createdById: string; createdByRole: Role; condition?: PackageCondition; courierId?: string; trackingNo?: string; deliverySource?: DeliverySource; deliveryReference?: string; recipientName?: string; returnReason?: string; issues?: string[]; notes?: string; verification: VerificationState; verifiedBy?: string; verifiedAt?: string; verificationNote?: string }
interface AttachmentRow { id: string; proofId: string; parcelId: string; stage: ProofStage; fileId: string; mime: string; bytes: number; width: number; height: number; sha256: string; originalName: string; uploadedBy: string; uploadedById: string; uploadedAt: string; deletedAt?: string; deletedBy?: string; deletedReason?: string }
interface TimelineRow extends Omit<TimelineDto, "actorRole"> { actorRole: Role | "system" }
interface VerificationRow { id: string; proofId: string; parcelId: string; decision: "verified" | "rejected"; note: string; by: string; byId: string; at: string }
interface DisputeRow { id: string; ref: string; parcelId: string; reason: DisputeReason; status: DisputeStatus; amount: number; reconResultId?: string; createdAt: string; createdBy: string; createdById: string; assigneeId?: string; notes: DisputeDto["notes"]; updatedAt: string }
interface DeviceRow { id: string; at: string; userId: string; userAgent: string; platform: string; method: "camera" | "manual"; camera?: string; screen?: string; online?: boolean }
interface HistoryRow { id: string; at: string; entity: "attachment" | "proof"; entityId: string; parcelId: string; action: string; by: string; byId: string; detail: string }
export interface SpSettings {
  id: "settings"; autoGenerateOnImport: boolean; eligibleStatuses: string[]; duplicateWindowSec: number; allowManualReference: boolean;
  minPackingPhotos: number; minDispatchPhotos: number; minReturnPhotos: number; linkTtlSec: number; defaultLabelFormat: "a4" | "thermal";
  updatedAt?: string; updatedBy?: string;
}
const DEFAULT_SETTINGS: SpSettings = {
  id: "settings", autoGenerateOnImport: true, eligibleStatuses: ["Pending", "In Transit"], duplicateWindowSec: 120, allowManualReference: true,
  minPackingPhotos: 1, minDispatchPhotos: 1, minReturnPhotos: 1, linkTtlSec: 300, defaultLabelFormat: "a4",
};
const settings = () => ({ ...DEFAULT_SETTINGS, ...(store.get<SpSettings>("meta", "settings") ?? {}) });

// ---------------- helpers ----------------
const ok = (body: unknown, status = 200, audit?: SpResponse["audit"]): SpResponse => ({ status, body, audit });
const fail = (status: number, code: string, message: string, fields?: Record<string, string>): SpResponse =>
  ({ status, body: { error: { code, message, fields, requestId: `req_${Math.random().toString(36).slice(2, 10)}` } } });
const forbid = (msg = "Your role does not have permission for this action.") => fail(403, "FORBIDDEN", msg);
const now = () => new Date().toISOString();
const str = (v: unknown, max = 500) => typeof v === "string" ? v.trim().slice(0, max) : "";
const need = (u: User, a: SpAction) => spCan(u.role, a) ? null : forbid();

// Sliding-window rate limits per user and bucket (production: Upstash, ARCHITECTURE §8C).
const RATE: Record<string, [number, number]> = { scan: [40, 60_000], upload: [20, 60_000], qr: [30, 60_000], link: [240, 60_000], write: [60, 60_000] };
const hits = new Map<string, number[]>();
function limited(u: User, bucket: keyof typeof RATE): SpResponse | null {
  const [max, win] = RATE[bucket]; const k = `${u.id}|${bucket}`; const t = Date.now();
  const arr = (hits.get(k) ?? []).filter(x => t - x < win);
  if (arr.length >= max) { hits.set(k, arr); return { ...fail(429, "RATE_LIMITED", "Too many requests."), headers: { "retry-after": String(Math.ceil((win - (t - arr[0])) / 1000)) } }; }
  arr.push(t); hits.set(k, arr); return null;
}

/** Courier Staff only see parcels of their own courier company. */
const inScope = (u: User, p: ParcelRow) => u.role !== "courier" || (!!u.courierId && p.courierId === u.courierId);
const liveParcels = () => store.filter<ParcelRow>("parcels", p => !p.deletedAt);
const activeQr = (parcelId: string) => store.find<QrRow>("parcel_qr_codes", q => q.parcelId === parcelId && q.status === "active");
const proofsOf = (parcelId: string) => store.filter<ProofRow>("parcel_proofs", p => p.parcelId === parcelId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
const attachmentsOf = (proofId: string) => store.filter<AttachmentRow>("proof_attachments", a => a.proofId === proofId).sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt));
const livePhotos = (proofId: string) => attachmentsOf(proofId).filter(a => !a.deletedAt);
const openDispute = (parcelId: string) => store.find<DisputeRow>("parcel_disputes", d => d.parcelId === parcelId && !["Resolved - seller", "Resolved - courier", "Closed"].includes(d.status));
const userName = (db: CoreDb, id?: string) => db.users.find(u => u.id === id)?.name;

async function addTimeline(p: ParcelRow, e: Omit<TimelineRow, "id" | "parcelId" | "at" | "status"> & { status?: ParcelStatus }) {
  await store.put<TimelineRow>("parcel_timeline", { id: randomId("tl"), parcelId: p.id, at: now(), status: e.status ?? p.status, ...e });
}
async function setStatus(p: ParcelRow, to: ParcelStatus, u: User | null, event: string, extra: Partial<TimelineRow> = {}) {
  const from = p.status; p.status = to; p.updatedAt = now();
  if (!p.visited.includes(to)) p.visited.push(to);
  await store.put("parcels", p);
  await addTimeline(p, { status: to, fromStatus: from, event, actor: u?.name ?? "System", actorRole: u?.role ?? "system", ...extra });
}
async function history(u: User, entity: HistoryRow["entity"], entityId: string, parcelId: string, action: string, detail: string) {
  await store.put<HistoryRow>("evidence_history", { id: randomId("eh"), at: now(), entity, entityId, parcelId, action, by: u.name, byId: u.id, detail });
}

// ---------------- DTO builders ----------------
function qrDto(db: CoreDb, q: QrRow, p: ParcelRow): QrCodeDto {
  return { id: q.id, orderId: p.orderId, orderNo: p.orderNo, tracking: p.tracking, courierId: p.courierId, courierName: db.couriers.find(c => c.id === p.courierId)?.name ?? "—",
    status: q.status, version: q.version, createdAt: q.createdAt, createdBy: q.createdBy, revokedAt: q.revokedAt, revokedBy: q.revokedBy, revokeReason: q.revokeReason, parcelStatus: p.status };
}
function attDto(a: AttachmentRow): AttachmentDto {
  return { id: a.id, proofId: a.proofId, parcelId: a.parcelId, stage: a.stage, mime: a.mime, bytes: a.bytes, width: a.width, height: a.height, sha256: a.sha256,
    originalName: a.originalName, uploadedBy: a.uploadedBy, uploadedAt: a.uploadedAt, deleted: !!a.deletedAt, deletedReason: a.deletedReason };
}
function proofDto(db: CoreDb, p: ProofRow, includeDeleted = false): ProofDto {
  const { createdById: _c, ...rest } = p;
  return { ...rest, courierName: p.courierId ? db.couriers.find(c => c.id === p.courierId)?.name : undefined,
    attachments: attachmentsOf(p.id).filter(a => includeDeleted || !a.deletedAt).map(attDto) };
}
function parcelVerification(parcelId: string): VerificationState {
  const ps = proofsOf(parcelId); if (!ps.length) return "unreviewed";
  if (ps.some(p => p.verification === "rejected")) return "rejected";
  return ps.every(p => p.verification === "verified") ? "verified" : "unreviewed";
}
function parcelDto(db: CoreDb, p: ParcelRow): ParcelDto {
  const o = db.orders.find(x => x.id === p.orderId); const q = activeQr(p.id);
  const proofs = proofsOf(p.id); const counts = { packing: 0, dispatch: 0, delivery: 0, return: 0 } as Record<ProofStage, number>;
  let photos = 0; for (const pr of proofs) { counts[pr.stage]++; photos += livePhotos(pr.id).length; }
  const r = db.results.find(x => x.orderId === p.orderId && x.type !== "DUPLICATE_SETTLEMENT");
  return {
    id: p.id, orderId: p.orderId, orderNo: p.orderNo, tracking: p.tracking, courierId: p.courierId, courierName: db.couriers.find(c => c.id === p.courierId)?.name ?? "—",
    // Only the first name is exposed to scanning staff (data minimisation).
    customerFirstName: o?.customer.split(" ")[0] ?? "—", city: o?.city ?? "—", product: o?.product ?? "Order no longer in the current dataset", qty: o?.qty ?? 0, cod: o?.cod ?? 0, orderStatus: o?.status ?? "Unknown",
    status: p.status, statusBeforeDispute: p.statusBeforeDispute, updatedAt: p.updatedAt, createdAt: p.createdAt,
    qr: q ? qrDto(db, q, p) : null, proofCounts: counts, photoCount: photos, scanCount: store.filter<ScanRow>("parcel_scans", s => s.parcelId === p.id).length,
    verification: parcelVerification(p.id), openDisputeId: openDispute(p.id)?.id,
    recon: r ? { id: r.id, type: r.type, status: r.status, variance: r.variance, expectedNet: r.expectedNet, actualNet: r.actualNet } : null,
  };
}
function scanDto(s: ScanRow): ScanDto {
  const p = s.parcelId ? store.get<ParcelRow>("parcels", s.parcelId) : undefined;
  return { id: s.id, at: s.at, parcelId: s.parcelId, orderNo: p?.orderNo, tracking: p?.tracking, qrId: s.qrId, result: s.result, purpose: s.purpose, method: s.method, actor: s.actor, actorRole: s.actorRole, message: s.message, deviceLogId: s.deviceLogId };
}
function disputeDto(db: CoreDb, d: DisputeRow): DisputeDto {
  const p = store.get<ParcelRow>("parcels", d.parcelId)!;
  return { id: d.id, ref: d.ref, parcelId: d.parcelId, orderNo: p?.orderNo ?? "—", tracking: p?.tracking ?? "—", courierName: db.couriers.find(c => c.id === p?.courierId)?.name ?? "—",
    reason: d.reason, status: d.status, amount: d.amount, reconResultId: d.reconResultId, createdAt: d.createdAt, createdBy: d.createdBy,
    assignee: userName(db, d.assigneeId), assigneeId: d.assigneeId, notes: d.notes, updatedAt: d.updatedAt };
}
/** Evidence gaps: a stage the parcel (or the courier file) says happened, with no usable photo evidence. */
function gapsOf(db: CoreDb, p: ParcelRow): { stage: ProofStage; reason: string }[] {
  const o = db.orders.find(x => x.id === p.orderId); const proofs = proofsOf(p.id);
  const usable = (st: ProofStage) => proofs.some(x => x.stage === st && x.verification !== "rejected" && livePhotos(x.id).length > 0);
  const gaps: { stage: ProofStage; reason: string }[] = [];
  const v = new Set(p.visited);
  if ((v.has("PACKING_PROOF_UPLOADED") || v.has("READY_FOR_DISPATCH")) && !usable("packing")) gaps.push({ stage: "packing", reason: "Packing photos deleted or rejected" });
  if (v.has("HANDED_OVER") && !usable("dispatch")) gaps.push({ stage: "dispatch", reason: "No usable handover photo" });
  if ((v.has("DELIVERED") || o?.status === "Delivered") && !usable("delivery"))
    gaps.push({ stage: "delivery", reason: v.has("DELIVERED") ? "Delivered on courier confirmation only, no photo" : "Courier file says Delivered; no delivery evidence in ScanProof" });
  if ((v.has("RETURNED_TO_WAREHOUSE") || o?.status === "Returned") && !usable("return"))
    gaps.push({ stage: "return", reason: o?.status === "Returned" && !v.has("RETURNED_TO_WAREHOUSE") ? "Courier file says Returned; parcel not checked in" : "No usable return photo" });
  return gaps;
}

// ---------------- QR issuance ----------------
async function issueQr(db: CoreDb, o: Order, u: User | null, version = 1): Promise<{ parcel: ParcelRow; qr: QrRow }> {
  let parcel = store.find<ParcelRow>("parcels", p => p.orderId === o.id && !p.deletedAt);
  const t = now(); const by = u?.name ?? "System (auto on import)";
  if (!parcel) {
    parcel = await store.put<ParcelRow>("parcels", { id: randomId("pcl"), orderId: o.id, orderNo: o.orderNo, tracking: o.tracking, courierId: o.courierId, status: "QR_GENERATED", visited: ["QR_GENERATED"], createdAt: t, updatedAt: t, createdBy: by });
  }
  // Unique token: regenerate on the (astronomically unlikely) hash collision.
  let token = newToken(); let hash = await sha256Hex(token);
  while (store.find<QrRow>("parcel_qr_codes", q => q.tokenHash === hash)) { token = newToken(); hash = await sha256Hex(token); }
  const qr = await store.put<QrRow>("parcel_qr_codes", { id: randomId("qr"), parcelId: parcel.id, orderId: o.id, tokenHash: hash, tokenSealed: await sealToken(token), version, status: "active", createdAt: t, createdBy: by });
  await addTimeline(parcel, { event: version === 1 ? "QR code generated" : `QR code regenerated (v${version})`, actor: by, actorRole: u?.role ?? "system" });
  return { parcel, qr };
}
const eligible = (o: Order) => settings().eligibleStatuses.includes(o.status);

/** Order Management hook: auto-generate QR codes for newly created/imported eligible orders. */
export async function onOrdersCreated(db: CoreDb, orders: Order[], u: User): Promise<number> {
  await store.init();
  if (!settings().autoGenerateOnImport) return 0;
  let n = 0;
  for (const o of orders) {
    if (!eligible(o)) continue;
    const p = store.find<ParcelRow>("parcels", x => x.orderId === o.id && !x.deletedAt);
    if (p && activeQr(p.id)) continue;
    await issueQr(db, o, null); n++;
  }
  void u; return n;
}

// ---------------- scanning ----------------
async function resolveCode(db: CoreDb, raw: string): Promise<{ qr?: QrRow; parcel?: ParcelRow; result?: ScanResult; viaReference?: boolean }> {
  const code = raw.trim();
  if (code.startsWith(QR_PREFIX)) {
    const token = code.slice(QR_PREFIX.length);
    if (!/^[A-Za-z0-9_-]{22}$/.test(token)) return { result: "invalid" };
    const hash = await sha256Hex(token);
    const qr = store.find<QrRow>("parcel_qr_codes", q => q.tokenHash === hash);
    if (!qr) return { result: "invalid" };
    const parcel = store.get<ParcelRow>("parcels", qr.parcelId);
    if (!parcel || parcel.deletedAt) return { result: "not_found", qr };
    return qr.status === "revoked" ? { result: "revoked", qr, parcel } : { qr, parcel };
  }
  // Manual reference entry: order number or tracking number.
  if (!/^[A-Za-z0-9-]{4,40}$/.test(code)) return { result: "invalid" };
  const up = code.toUpperCase();
  const parcel = liveParcels().find(p => p.orderNo.toUpperCase() === up || p.tracking.toUpperCase() === up);
  if (!parcel) return { result: db.orders.some(o => o.orderNo.toUpperCase() === up || o.tracking.toUpperCase() === up) ? "not_found" : "invalid", viaReference: true };
  return { parcel, qr: activeQr(parcel.id), viaReference: true };
}

function checksFor(db: CoreDb, p: ParcelRow, purpose: ScanPurpose, u: User) {
  const q = activeQr(p.id); const proofs = proofsOf(p.id); const has = (s: ProofStage) => proofs.some(x => x.stage === s && livePhotos(x.id).length > 0);
  const o = db.orders.find(x => x.id === p.orderId);
  const c: { label: string; ok: boolean; detail: string }[] = [
    { label: "QR code active", ok: !!q, detail: q ? `Version ${q.version}` : "No active QR — regenerate before printing" },
    { label: "Order found", ok: !!o, detail: o ? `${o.orderNo} · ${o.status}` : "Order is not in the current order list" },
    { label: "Courier assignment", ok: u.role !== "courier" || p.courierId === u.courierId, detail: db.couriers.find(x => x.id === p.courierId)?.name ?? "—" },
    { label: "No open dispute", ok: !openDispute(p.id), detail: openDispute(p.id)?.ref ?? "None" },
  ];
  if (purpose === "dispatch") c.push({ label: "Packing proof on file", ok: has("packing"), detail: has("packing") ? "Photos present" : "Upload packing proof before handover" });
  if (purpose === "delivery") c.push({ label: "Handover proof on file", ok: has("dispatch"), detail: has("dispatch") ? "Photos present" : "No handover photo" });
  if (purpose === "return") c.push({ label: "Return initiated", ok: ["RETURN_INITIATED", "RETURNED_TO_WAREHOUSE"].includes(p.status), detail: STATUS_LABEL[p.status] });
  return c;
}

async function scan(ctx: Ctx): Promise<SpResponse> {
  const { db, user: u, body } = ctx;
  const d = need(u, "sp:scan"); if (d) return d;
  const rl = limited(u, "scan"); if (rl) return rl;
  const code = str(body?.code, 200);
  const purpose: ScanPurpose = ["lookup", "packing", "dispatch", "delivery", "return"].includes(body?.purpose) ? body.purpose : "lookup";
  const method: "camera" | "manual" = body?.method === "camera" ? "camera" : "manual";
  if (!code) return fail(400, "VALIDATION_ERROR", "Scan or type a code.", { code: "Required." });
  const s = settings();

  const dev = body?.device ?? {};
  const device = await store.put<DeviceRow>("scan_device_logs", { id: randomId("dev"), at: now(), userId: u.id, userAgent: str(dev.userAgent, 300), platform: str(dev.platform, 60), method, camera: str(dev.camera, 120) || undefined, screen: str(dev.screen, 30) || undefined, online: typeof dev.online === "boolean" ? dev.online : undefined });

  const record = async (result: ScanResult, message: string, parcel?: ParcelRow, qr?: QrRow) =>
    store.put<ScanRow>("parcel_scans", { id: randomId("scn"), at: now(), parcelId: parcel?.id, qrId: qr?.id, userId: u.id, actor: u.name, actorRole: u.role, result, purpose, method, message, codeHash: await sha256Hex(code), deviceLogId: device.id });

  let r = await resolveCode(db, code);
  if (r.viaReference && !s.allowManualReference) r = { result: "invalid" };
  if (r.result) {
    const msg = { invalid: "This is not a valid MarginX parcel code.", revoked: "This QR code has been revoked. Do not use this label — print the current one.", not_found: "No ScanProof parcel exists for this reference. Generate a QR code first.", unauthorized: "", duplicate: "", accepted: "" }[r.result];
    const row = await record(r.result, msg, r.result === "revoked" ? r.parcel : undefined, r.qr);
    return ok({ result: r.result, message: msg, scan: scanDto(row) }, 200, { action: `Scan rejected (${r.result})`, target: r.parcel?.orderNo ?? "unknown code", details: `${method} · ${purpose}` });
  }
  const parcel = r.parcel!;
  if (!inScope(u, parcel)) {
    const msg = "This parcel is not assigned to your courier company.";
    const row = await record("unauthorized", msg, parcel, r.qr);
    return ok({ result: "unauthorized", message: msg, scan: scanDto(row) }, 200, { action: "Scan rejected (unauthorized)", target: parcel.orderNo, details: `${method} · ${purpose}` });
  }
  // Duplicate detection: same parcel, QR version, checkpoint and staff member within the configured window.
  // (A freshly reprinted label after regeneration is a new event, not a duplicate.)
  const windowStart = Date.now() - s.duplicateWindowSec * 1000;
  const dup = store.find<ScanRow>("parcel_scans", x => x.parcelId === parcel.id && x.userId === u.id && x.purpose === purpose && x.result === "accepted" && x.qrId === r.qr?.id && Date.parse(x.at) >= windowStart);
  if (dup) {
    const msg = `Already scanned for ${purpose === "lookup" ? "lookup" : STAGE_LABEL[purpose as ProofStage].toLowerCase()} ${Math.round((Date.now() - Date.parse(dup.at)) / 1000)}s ago. Not recorded again.`;
    const row = await record("duplicate", msg, parcel, r.qr);
    return ok({ result: "duplicate", message: msg, scan: scanDto(row), parcel: parcelDto(db, parcel), checks: checksFor(db, parcel, purpose, u), transitions: allowedTransitions(u, parcel) }, 200, { action: "Duplicate scan blocked", target: parcel.orderNo, details: purpose });
  }
  const msg = r.viaReference ? "Parcel found by manual reference (QR not presented)." : "QR verified.";
  const row = await record("accepted", msg, parcel, r.qr);
  if (purpose !== "lookup") await addTimeline(parcel, { event: `Scanned at ${purpose} checkpoint${r.viaReference ? " (manual reference)" : ""}`, actor: u.name, actorRole: u.role, scanId: row.id });
  return ok({ result: "accepted", message: msg, scan: scanDto(row), parcel: parcelDto(db, parcel), checks: checksFor(db, parcel, purpose, u), transitions: allowedTransitions(u, parcel) }, 200,
    { action: "Scanned parcel", target: parcel.orderNo, details: `${method} · ${purpose}` });
}

function allowedTransitions(u: User, p: ParcelRow) {
  return (TRANSITIONS[p.status] ?? []).filter(t => t.roles.includes(u.role) && inScope(u, p)).map(t => ({ to: t.to, label: t.label, requires: t.requires }));
}

// ---------------- proofs ----------------
interface IncomingFile { dataUrl: string; name?: string; width?: number; height?: number }
interface CheckedFile { bytes: Uint8Array; mime: string; sha: string; name: string; width: number; height: number }
/** Validates every file BEFORE anything is written: real type by magic bytes, size, duplicates. */
async function checkFiles(parcelId: string, files: IncomingFile[]): Promise<{ good: CheckedFile[]; errors: string[] }> {
  const good: CheckedFile[] = []; const errors: string[] = [];
  for (const [i, f] of files.entries()) {
    const parsed = typeof f?.dataUrl === "string" ? dataUrlToBytes(f.dataUrl) : null;
    if (!parsed) { errors.push(`File ${i + 1}: unreadable upload.`); continue; }
    const real = sniffImage(parsed.bytes);
    if (!real || !(ALLOWED_MIME as readonly string[]).includes(real)) { errors.push(`File ${i + 1}: only JPEG, PNG or WebP images are accepted.`); continue; }
    if (real !== parsed.mime) { errors.push(`File ${i + 1}: file content does not match its declared type.`); continue; }
    if (parsed.bytes.byteLength > MAX_STORED_BYTES) { errors.push(`File ${i + 1}: larger than ${(MAX_STORED_BYTES / 1048576).toFixed(1)} MB after compression.`); continue; }
    const sha = await sha256Hex(parsed.bytes);
    if (good.some(g => g.sha === sha) || store.find<AttachmentRow>("proof_attachments", a => a.parcelId === parcelId && a.sha256 === sha && !a.deletedAt)) { errors.push(`File ${i + 1}: this exact photo is already attached to this parcel.`); continue; }
    good.push({ bytes: parsed.bytes, mime: real, sha, name: str(f.name, 120).replace(/[^\w .()-]/g, "_") || `photo-${i + 1}.jpg`,
      width: Math.max(0, Math.min(20000, Number(f.width) || 0)), height: Math.max(0, Math.min(20000, Number(f.height) || 0)) });
  }
  return { good, errors };
}
async function saveFiles(u: User, proof: ProofRow, files: CheckedFile[]): Promise<AttachmentRow[]> {
  const saved: AttachmentRow[] = [];
  for (const f of files) {
    const fileId = randomId("file", 12);
    await store.put("evidence_files", { id: fileId, blob: new Blob([f.bytes as BlobPart], { type: f.mime }) });
    const att = await store.put<AttachmentRow>("proof_attachments", { id: randomId("att"), proofId: proof.id, parcelId: proof.parcelId, stage: proof.stage, fileId, mime: f.mime, bytes: f.bytes.byteLength,
      width: f.width, height: f.height, sha256: f.sha, originalName: f.name, uploadedBy: u.name, uploadedById: u.id, uploadedAt: now() });
    await history(u, "attachment", att.id, proof.parcelId, "Uploaded", `${f.name} · ${(att.bytes / 1024).toFixed(0)} KB · sha256 ${f.sha.slice(0, 16)}…`);
    saved.push(att);
  }
  return saved;
}

async function createProof(ctx: Ctx, p: ParcelRow): Promise<SpResponse> {
  const { db, user: u, body } = ctx;
  const stage = body?.stage as ProofStage;
  if (!(stage in PROOF_ROLES)) return fail(400, "VALIDATION_ERROR", "Unknown proof stage.", { stage: "Choose packing, dispatch, delivery or return." });
  if (!PROOF_ROLES[stage].includes(u.role)) return forbid(`Your role cannot record ${STAGE_LABEL[stage].toLowerCase()}.`);
  const rl = limited(u, "upload"); if (rl) return rl;
  const rule = PROOF_TRANSITION[stage];
  if (!rule.from.includes(p.status)) return fail(422, "INVALID_STAGE", `${STAGE_LABEL[stage]} can't be recorded while the parcel is "${STATUS_LABEL[p.status]}".`);
  const s = settings();
  const files: IncomingFile[] = Array.isArray(body?.files) ? body.files : [];
  const fields: Record<string, string> = {};
  const source: DeliverySource | undefined = stage === "delivery" ? (["staff_upload", "courier_provided", "courier_confirmation"].includes(body?.deliverySource) ? body.deliverySource : undefined) : undefined;
  const minPhotos = stage === "packing" ? s.minPackingPhotos : stage === "dispatch" ? s.minDispatchPhotos : stage === "return" ? s.minReturnPhotos : source === "courier_confirmation" ? 0 : 1;
  if (files.length < minPhotos) fields.files = `Add at least ${minPhotos} photo${minPhotos > 1 ? "s" : ""}.`;
  if (files.length > MAX_FILES_PER_PROOF) fields.files = `Up to ${MAX_FILES_PER_PROOF} photos per record.`;
  const condition = CONDITIONS.includes(body?.condition) ? body.condition as PackageCondition : undefined;
  if ((stage === "packing" || stage === "return") && !condition) fields.condition = "Select the package condition.";
  let courierId: string | undefined; let trackingNo: string | undefined;
  if (stage === "dispatch") {
    courierId = db.couriers.find(c => c.id === body?.courierId)?.id;
    if (!courierId) fields.courierId = "Select the courier company.";
    else if (u.role === "courier" && courierId !== u.courierId) fields.courierId = "You can only record handovers to your own courier company.";
    trackingNo = str(body?.trackingNo, 40).toUpperCase();
    if (!/^[A-Z0-9-]{6,40}$/.test(trackingNo)) fields.trackingNo = "Enter the courier tracking number (6–40 letters/digits).";
  }
  if (stage === "delivery" && !source) fields.deliverySource = "Select where this evidence comes from.";
  const returnReason = str(body?.returnReason, 200);
  if (stage === "return" && !returnReason) fields.returnReason = "Enter the return reason.";
  const issues = Array.isArray(body?.issues) ? (body.issues as unknown[]).filter((x): x is string => typeof x === "string" && ["Damaged", "Missing items", "Incorrect product", "Tampered seal", "Used / opened"].includes(x)) : [];
  if (Object.keys(fields).length) return fail(400, "VALIDATION_ERROR", "Please fix the highlighted fields.", fields);
  const { good, errors } = await checkFiles(p.id, files);
  if (good.length < minPhotos || (files.length && !good.length)) return fail(400, "VALIDATION_ERROR", errors[0] ?? "No valid photos were uploaded.", { files: errors.join(" ") || "No valid photos." });

  const proof = await store.put<ProofRow>("parcel_proofs", {
    id: randomId("prf"), parcelId: p.id, stage, createdAt: now(), createdBy: u.name, createdById: u.id, createdByRole: u.role, condition, courierId, trackingNo,
    deliverySource: source, deliveryReference: str(body?.deliveryReference, 80) || undefined, recipientName: str(body?.recipientName, 80) || undefined,
    returnReason: returnReason || undefined, issues: issues.length ? issues : undefined, notes: str(body?.notes, 1000) || undefined, verification: "unreviewed",
  });
  const saved = await saveFiles(u, proof, good);
  await history(u, "proof", proof.id, p.id, "Created", `${STAGE_LABEL[stage]} with ${saved.length} photo(s)`);
  const evt = `${STAGE_LABEL[stage]} recorded · ${saved.length} photo${saved.length === 1 ? "" : "s"}${condition ? ` · ${condition}` : ""}${source ? ` · ${source === "courier_confirmation" ? "courier confirmation only" : source === "courier_provided" ? "courier-provided" : "staff upload"}` : ""}`;
  if (rule.to && p.status !== rule.to) await setStatus(p, rule.to, u, evt, { proofId: proof.id, note: proof.notes });
  else await addTimeline(p, { event: evt, actor: u.name, actorRole: u.role, proofId: proof.id, note: proof.notes });
  if (stage === "dispatch" && trackingNo && trackingNo !== p.tracking) await addTimeline(p, { event: `Tracking number on handover (${trackingNo}) differs from order (${p.tracking})`, actor: "System", actorRole: "system" });
  return ok({ proof: proofDto(db, proof), rejectedFiles: errors, parcel: parcelDto(db, p) }, 201, { action: `Recorded ${STAGE_LABEL[stage].toLowerCase()}`, target: p.orderNo, details: `${saved.length} photo(s)${errors.length ? ` · ${errors.length} rejected` : ""}` });
}

// ---------------- analytics ----------------
function analytics(db: CoreDb, u: User, q: URLSearchParams) {
  const from = q.get("from") ?? ""; const to = q.get("to") ?? ""; const courier = q.get("courier") ?? ""; const staff = q.get("staff") ?? ""; const status = q.get("status") ?? "";
  const inDate = (iso: string) => (!from || iso.slice(0, 10) >= from) && (!to || iso.slice(0, 10) <= to);
  const parcels = liveParcels().filter(p => inScope(u, p) && (!courier || p.courierId === courier) && (!status || p.status === status));
  const ids = new Set(parcels.map(p => p.id));
  const qrs = store.filter<QrRow>("parcel_qr_codes", x => ids.has(x.parcelId) && inDate(x.createdAt));
  const scans = store.filter<ScanRow>("parcel_scans", s => inDate(s.at) && (!staff || s.userId === staff) && (s.parcelId ? ids.has(s.parcelId) : !courier && !status && u.role !== "courier"));
  const proofs = store.filter<ProofRow>("parcel_proofs", p => ids.has(p.parcelId) && (!staff || p.createdById === staff));
  const proofsInRange = proofs.filter(p => inDate(p.createdAt));
  const stageDone = (st: ProofStage, reached: (p: ParcelRow) => boolean) => {
    const base = parcels.filter(reached); const done = base.filter(p => proofs.some(x => x.parcelId === p.id && x.stage === st && livePhotos(x.id).length > 0));
    return { done: done.length, total: base.length, pct: base.length ? Math.round(done.length / base.length * 1000) / 10 : 0 };
  };
  const v = (p: ParcelRow, s: ParcelStatus) => p.visited.includes(s);
  const gaps = parcels.flatMap(p => gapsOf(db, p).map(g => ({ parcelId: p.id, orderNo: p.orderNo, ...g })));
  const days: { label: string; accepted: number; rejected: number }[] = [];
  const end = to ? Date.parse(to) : Date.now(); const start = from ? Math.max(Date.parse(from), end - 29 * 86_400_000) : end - 13 * 86_400_000;
  for (let t = start; t <= end; t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10); const day = scans.filter(s => s.at.slice(0, 10) === d);
    days.push({ label: d.slice(5), accepted: day.filter(s => s.result === "accepted").length, rejected: day.filter(s => s.result !== "accepted").length });
  }
  const byStaff = new Map<string, { name: string; role: string; scans: number; proofs: number; photos: number }>();
  for (const s of scans) { const x = byStaff.get(s.userId) ?? { name: s.actor, role: s.actorRole, scans: 0, proofs: 0, photos: 0 }; x.scans++; byStaff.set(s.userId, x); }
  for (const p of proofsInRange) { const x = byStaff.get(p.createdById) ?? { name: p.createdBy, role: p.createdByRole, scans: 0, proofs: 0, photos: 0 }; x.proofs++; x.photos += livePhotos(p.id).length; byStaff.set(p.createdById, x); }
  const deliveredNoEvidence = parcels.filter(p => { const o = db.orders.find(x => x.id === p.orderId); return o?.status === "Delivered" && !proofs.some(x => x.parcelId === p.id && x.stage === "delivery"); });
  return {
    kpis: {
      qrGenerated: qrs.length, qrActive: qrs.filter(x => x.status === "active").length, qrRevoked: qrs.filter(x => x.status === "revoked").length,
      parcels: parcels.length, scans: scans.length, acceptedScans: scans.filter(s => s.result === "accepted").length,
      parcelsScanned: new Set(scans.filter(s => s.result === "accepted" && s.parcelId).map(s => s.parcelId)).size,
      duplicateAttempts: scans.filter(s => s.result === "duplicate").length,
      rejectedScans: scans.filter(s => ["invalid", "revoked", "unauthorized", "not_found"].includes(s.result)).length,
      packing: stageDone("packing", p => !["QR_GENERATED"].includes(p.status)),
      dispatch: stageDone("dispatch", p => v(p, "READY_FOR_DISPATCH")),
      delivery: stageDone("delivery", p => v(p, "OUT_FOR_DELIVERY") || v(p, "DELIVERED")),
      return: stageDone("return", p => v(p, "RETURN_INITIATED")),
      missingEvidence: new Set(gaps.map(g => g.parcelId)).size,
      disputed: parcels.filter(p => openDispute(p.id)).length,
      pendingVerification: proofs.filter(p => p.verification === "unreviewed" && livePhotos(p.id).length > 0).length,
      codDeliveredNoEvidence: deliveredNoEvidence.length,
      codAtRiskNoEvidence: Math.round(deliveredNoEvidence.reduce((s, p) => s + (db.orders.find(o => o.id === p.orderId)?.cod ?? 0), 0) * 100) / 100,
    },
    statusBreakdown: Object.keys(STATUS_LABEL).map(s => ({ status: s, count: parcels.filter(p => p.status === s).length })).filter(x => x.count > 0),
    scanResults: ["accepted", "duplicate", "invalid", "revoked", "unauthorized", "not_found"].map(r => ({ result: r, count: scans.filter(s => s.result === r).length })),
    daily: days,
    byCourier: db.couriers.map(c => { const ps = parcels.filter(p => p.courierId === c.id); return { id: c.id, name: c.name, parcels: ps.length, gaps: gaps.filter(g => ps.some(p => p.id === g.parcelId)).length, disputes: ps.filter(p => openDispute(p.id)).length }; }).filter(c => c.parcels > 0),
    byStaff: [...byStaff.entries()].map(([id, x]) => ({ id, ...x })).sort((a, b) => b.scans + b.proofs - a.scans - a.proofs),
    gaps: gaps.slice(0, 50),
    recent: scans.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12).map(scanDto),
  };
}

// ---------------- router ----------------
export async function handleScanProof(db: CoreDb, user: User, method: string, path: string, q: URLSearchParams, body: any): Promise<SpResponse> {
  await store.init();
  const seg = path.split("/").filter(Boolean).slice(1); // drop "scanproof"
  const ctx: Ctx = { db, user, method, seg, q, body };
  const u = user;
  const base = need(u, "sp:view"); if (base) return base;
  const [a, b, c] = seg;

  // --- meta ---
  if (method === "GET" && a === "health") return ok({ persistent: store.persistent, settings: settings(), role: u.role, courierId: u.courierId ?? null });
  if (a === "settings") {
    if (method === "GET") return ok(settings());
    const d = need(u, "sp:settings"); if (d) return d;
    const v = body ?? {}; const f: Record<string, string> = {};
    const n = (k: string, lo: number, hi: number) => { const x = Number(v[k]); if (!Number.isInteger(x) || x < lo || x > hi) f[k] = `Whole number ${lo}–${hi}.`; return x; };
    const next: SpSettings = { ...settings(),
      autoGenerateOnImport: !!v.autoGenerateOnImport, allowManualReference: !!v.allowManualReference,
      eligibleStatuses: Array.isArray(v.eligibleStatuses) ? v.eligibleStatuses.filter((s: unknown) => ["Pending", "In Transit", "Delivered", "Returned"].includes(String(s))) : [],
      duplicateWindowSec: n("duplicateWindowSec", 10, 3600), minPackingPhotos: n("minPackingPhotos", 1, 8), minDispatchPhotos: n("minDispatchPhotos", 1, 8), minReturnPhotos: n("minReturnPhotos", 1, 8),
      linkTtlSec: n("linkTtlSec", 30, 3600), defaultLabelFormat: v.defaultLabelFormat === "thermal" ? "thermal" : "a4", updatedAt: now(), updatedBy: u.name };
    if (!next.eligibleStatuses.length) f.eligibleStatuses = "Pick at least one order status.";
    if (Object.keys(f).length) return fail(400, "VALIDATION_ERROR", "Please fix the highlighted fields.", f);
    await store.put("meta", next);
    return ok(next, 200, { action: "Updated ScanProof settings", target: "Settings", details: `duplicate window ${next.duplicateWindowSec}s · link TTL ${next.linkTtlSec}s` });
  }
  if (method === "GET" && a === "couriers") return ok(db.couriers.filter(c => c.active && (u.role !== "courier" || c.id === u.courierId)).map(c => ({ id: c.id, name: c.name, code: c.code })));
  if (method === "GET" && a === "staff") {
    const d = need(u, "sp:dispute:view"); if (d) return d;
    return ok(db.users.filter(x => x.status === "Active").map(x => ({ id: x.id, name: x.name, role: x.role })));
  }

  // --- QR codes ---
  if (a === "orders" && method === "GET") {
    // Orders with their QR state (generator pages). Courier staff see only their courier's orders.
    const qs = (q.get("q") ?? "").toLowerCase(); const st = q.get("status") ?? ""; const cr = q.get("courier") ?? ""; const qrState = q.get("qr") ?? "";
    const rows = db.orders.filter(o => (u.role !== "courier" || o.courierId === u.courierId) && (!st || o.status === st) && (!cr || o.courierId === cr) && (!qs || o.orderNo.toLowerCase().includes(qs) || o.tracking.toLowerCase().includes(qs)))
      .map(o => {
        const p = store.find<ParcelRow>("parcels", x => x.orderId === o.id && !x.deletedAt); const qr = p ? activeQr(p.id) : undefined;
        const versions = p ? store.filter<QrRow>("parcel_qr_codes", x => x.parcelId === p.id).length : 0;
        return { orderId: o.id, orderNo: o.orderNo, date: o.date, tracking: o.tracking, courierId: o.courierId, courierName: db.couriers.find(c => c.id === o.courierId)?.name ?? "—", city: o.city, orderStatus: o.status,
          eligible: eligible(o), parcelId: p?.id ?? null, parcelStatus: p?.status ?? null, qr: qr && p ? qrDto(db, qr, p) : null, versions };
      })
      .filter(r => !qrState || (qrState === "none" ? !r.qr : qrState === "active" ? !!r.qr : r.versions > 0 && !r.qr))
      .sort((x, y) => y.date.localeCompare(x.date));
    return ok(rows);
  }
  if (a === "qr") {
    if (method === "GET" && !b) {
      const rows = store.all<QrRow>("parcel_qr_codes").map(x => ({ x, p: store.get<ParcelRow>("parcels", x.parcelId)! })).filter(({ p }) => p && inScope(u, p))
        .map(({ x, p }) => qrDto(db, x, p)).sort((m, n) => n.createdAt.localeCompare(m.createdAt));
      return ok(rows);
    }
    if (method === "POST" && b === "labels") {
      const d = need(u, "sp:qr:print"); if (d) return d;
      const rl = limited(u, "qr"); if (rl) return rl;
      const ids: string[] = Array.isArray(body?.qrIds) ? body.qrIds.filter((x: unknown) => typeof x === "string").slice(0, 500) : [];
      if (!ids.length) return fail(400, "VALIDATION_ERROR", "Select at least one QR code.");
      const out = [];
      for (const id of ids) {
        const x = store.get<QrRow>("parcel_qr_codes", id); if (!x || x.status !== "active") continue;
        const p = store.get<ParcelRow>("parcels", x.parcelId); if (!p || !inScope(u, p)) continue;
        const o = db.orders.find(m => m.id === p.orderId);
        out.push({ qrId: x.id, payload: QR_PREFIX + await openToken(x.tokenSealed), orderNo: p.orderNo, tracking: p.tracking, courierName: db.couriers.find(m => m.id === p.courierId)?.name ?? "—", courierCode: db.couriers.find(m => m.id === p.courierId)?.code ?? "", city: o?.city ?? "", version: x.version, qty: o?.qty ?? 1, sku: o?.sku ?? "" });
      }
      return ok(out, 200, { action: "Printed / downloaded QR labels", target: `${out.length} label(s)`, details: out.slice(0, 5).map(x => x.orderNo).join(", ") + (out.length > 5 ? "…" : "") });
    }
    if (method === "POST" && b === "bulk") {
      const d = need(u, "sp:qr:manage"); if (d) return d;
      const rl = limited(u, "qr"); if (rl) return rl;
      const ids: string[] = Array.isArray(body?.orderIds) ? [...new Set<string>(body.orderIds.filter((x: unknown) => typeof x === "string"))] : [];
      if (!ids.length) return fail(400, "VALIDATION_ERROR", "Select at least one order.");
      if (ids.length > 500) return fail(400, "VALIDATION_ERROR", "Bulk generation is limited to 500 orders per request.");
      const created: QrCodeDto[] = []; const skipped: { orderId: string; orderNo?: string; reason: string }[] = [];
      for (const id of ids) {
        const o = db.orders.find(x => x.id === id);
        if (!o) { skipped.push({ orderId: id, reason: "Order not found" }); continue; }
        if (o.status === "Cancelled") { skipped.push({ orderId: id, orderNo: o.orderNo, reason: "Order is cancelled" }); continue; }
        const p = store.find<ParcelRow>("parcels", x => x.orderId === o.id && !x.deletedAt);
        if (p && activeQr(p.id)) { skipped.push({ orderId: id, orderNo: o.orderNo, reason: "Already has an active QR code" }); continue; }
        const versions = p ? store.filter<QrRow>("parcel_qr_codes", x => x.parcelId === p.id).length : 0;
        const r = await issueQr(db, o, u, versions + 1); created.push(qrDto(db, r.qr, r.parcel));
      }
      return ok({ created, skipped }, 201, { action: "Bulk-generated QR codes", target: `${created.length} order(s)`, details: `${skipped.length} skipped` });
    }
    if (method === "POST" && !b) {
      const d = need(u, "sp:qr:manage"); if (d) return d;
      const rl = limited(u, "qr"); if (rl) return rl;
      const o = db.orders.find(x => x.id === body?.orderId); if (!o) return fail(404, "NOT_FOUND", "Order not found.");
      if (o.status === "Cancelled") return fail(422, "NOT_ELIGIBLE", "Cancelled orders don't get parcel QR codes.");
      const p = store.find<ParcelRow>("parcels", x => x.orderId === o.id && !x.deletedAt);
      if (p && activeQr(p.id)) return fail(409, "CONFLICT", "This order already has an active QR code. Regenerate it instead.");
      const versions = p ? store.filter<QrRow>("parcel_qr_codes", x => x.parcelId === p.id).length : 0;
      const r = await issueQr(db, o, u, versions + 1);
      return ok(qrDto(db, r.qr, r.parcel), 201, { action: "Generated QR code", target: o.orderNo, details: `v${r.qr.version}` });
    }
    if (method === "POST" && b && (c === "revoke" || c === "regenerate")) {
      const d = need(u, "sp:qr:manage"); if (d) return d;
      const rl = limited(u, "qr"); if (rl) return rl;
      const x = store.get<QrRow>("parcel_qr_codes", b); if (!x) return fail(404, "NOT_FOUND", "QR code not found.");
      const p = store.get<ParcelRow>("parcels", x.parcelId)!;
      const reason = str(body?.reason, 300);
      if (reason.length < 5) return fail(400, "VALIDATION_ERROR", "Give a reason (at least 5 characters).", { reason: "Required for the audit trail." });
      if (x.status === "revoked" && c === "revoke") return fail(422, "ALREADY_REVOKED", "This QR code is already revoked.");
      if (x.status === "active") {
        Object.assign(x, { status: "revoked", revokedAt: now(), revokedBy: u.name, revokeReason: reason }); await store.put("parcel_qr_codes", x);
        await addTimeline(p, { event: `QR code v${x.version} revoked`, actor: u.name, actorRole: u.role, note: reason });
      }
      if (c === "revoke") return ok(qrDto(db, x, p), 200, { action: "Revoked QR code", target: p.orderNo, details: reason });
      const o = db.orders.find(m => m.id === p.orderId);
      if (!o) return fail(422, "ORDER_MISSING", "The order is no longer in the order list, so a new QR can't be issued.");
      const versions = store.filter<QrRow>("parcel_qr_codes", m => m.parcelId === p.id).length;
      const r = await issueQr(db, o, u, versions + 1);
      return ok(qrDto(db, r.qr, r.parcel), 201, { action: "Regenerated QR code", target: p.orderNo, details: `v${r.qr.version} · ${reason}` });
    }
  }

  // --- scanning ---
  if (method === "POST" && a === "scan") return scan(ctx);
  if (method === "GET" && a === "scans") {
    const from = q.get("from") ?? ""; const to = q.get("to") ?? ""; const res = q.get("result") ?? ""; const staff = q.get("staff") ?? ""; const qs = (q.get("q") ?? "").toLowerCase();
    const rows = store.all<ScanRow>("parcel_scans").filter(s => {
      const p = s.parcelId ? store.get<ParcelRow>("parcels", s.parcelId) : undefined;
      if (u.role === "courier" && (s.userId !== u.id && !(p && inScope(u, p)))) return false;
      if (u.role === "warehouse" && s.userId !== u.id && !p) return false;
      return (!from || s.at.slice(0, 10) >= from) && (!to || s.at.slice(0, 10) <= to) && (!res || s.result === res) && (!staff || s.userId === staff)
        && (!qs || (p && (p.orderNo.toLowerCase().includes(qs) || p.tracking.toLowerCase().includes(qs))) || s.actor.toLowerCase().includes(qs));
    }).sort((x, y) => y.at.localeCompare(x.at)).slice(0, 2000);
    const devices = new Map(store.all<DeviceRow>("scan_device_logs").map(d => [d.id, d]));
    return ok(rows.map(s => ({ ...scanDto(s), device: s.deviceLogId ? (({ userAgent, platform, camera, screen, online }) => ({ userAgent, platform, camera, screen, online }))(devices.get(s.deviceLogId)!) : null })));
  }

  // --- parcels ---
  if (a === "parcels") {
    if (method === "GET" && !b) {
      const qs = (q.get("q") ?? "").toLowerCase(); const st = q.get("status") ?? ""; const cr = q.get("courier") ?? ""; const gap = q.get("gaps") === "1"; const ver = q.get("verification") ?? "";
      return ok(liveParcels().filter(p => inScope(u, p) && (!st || p.status === st) && (!cr || p.courierId === cr) && (!qs || p.orderNo.toLowerCase().includes(qs) || p.tracking.toLowerCase().includes(qs)) && (!gap || gapsOf(db, p).length > 0))
        .map(p => ({ ...parcelDto(db, p), gaps: gapsOf(db, p) })).filter(p => !ver || p.verification === ver).sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)));
    }
    const p = b ? store.get<ParcelRow>("parcels", b) : undefined;
    if (!p || p.deletedAt || !inScope(u, p)) return fail(404, "NOT_FOUND", "Parcel not found.");
    if (method === "GET" && !c) {
      const canEv = spCan(u.role, "sp:evidence:view");
      return ok({
        parcel: parcelDto(db, p), gaps: gapsOf(db, p), transitions: allowedTransitions(u, p),
        proofs: canEv ? proofsOf(p.id).map(x => proofDto(db, x, u.role === "admin")) : [],
        timeline: store.filter<TimelineRow>("parcel_timeline", t => t.parcelId === p.id).sort((x, y) => y.at.localeCompare(x.at)),
        scans: store.filter<ScanRow>("parcel_scans", s => s.parcelId === p.id).sort((x, y) => y.at.localeCompare(x.at)).slice(0, 100).map(scanDto),
        qrHistory: store.filter<QrRow>("parcel_qr_codes", x => x.parcelId === p.id).sort((x, y) => y.version - x.version).map(x => qrDto(db, x, p)),
        history: canEv ? store.filter<HistoryRow>("evidence_history", h => h.parcelId === p.id).sort((x, y) => y.at.localeCompare(x.at)).map(({ byId: _b, ...h }) => h) : [],
        disputes: spCan(u.role, "sp:dispute:view") ? store.filter<DisputeRow>("parcel_disputes", d => d.parcelId === p.id).map(d => disputeDto(db, d)) : [],
      });
    }
    if (method === "POST" && c === "status") {
      const rl = limited(u, "write"); if (rl) return rl;
      const to = body?.to as ParcelStatus;
      const t = (TRANSITIONS[p.status] ?? []).find(x => x.to === to);
      if (!t) return fail(422, "INVALID_TRANSITION", `A parcel that is "${STATUS_LABEL[p.status]}" can't move to "${STATUS_LABEL[to] ?? to}".`);
      if (!t.roles.includes(u.role)) return forbid(`Your role can't move parcels to "${STATUS_LABEL[to]}".`);
      if (t.requires && !proofsOf(p.id).some(x => x.stage === t.requires && x.verification !== "rejected" && (t.requires === "delivery" || livePhotos(x.id).length > 0)))
        return fail(422, "PROOF_REQUIRED", `Record ${STAGE_LABEL[t.requires].toLowerCase()} first.`);
      const note = str(body?.note, 500);
      if (to === "DELIVERY_FAILED" && note.length < 3) return fail(400, "VALIDATION_ERROR", "Say why delivery failed.", { note: "Required." });
      await setStatus(p, to, u, t.label, { note: note || undefined });
      return ok(parcelDto(db, p), 200, { action: `Parcel → ${STATUS_LABEL[to]}`, target: p.orderNo, details: note });
    }
    if (method === "POST" && c === "proofs") return createProof(ctx, p);
  }

  // --- proofs & evidence ---
  if (a === "proofs" && b) {
    const pr = store.get<ProofRow>("parcel_proofs", b); const p = pr ? store.get<ParcelRow>("parcels", pr.parcelId) : undefined;
    if (!pr || !p || !inScope(u, p)) return fail(404, "NOT_FOUND", "Proof record not found.");
    if (method === "POST" && c === "attachments") {
      if (!(pr.createdById === u.id || u.role === "admin")) return forbid("Only the person who recorded this proof (or an Admin) can add photos to it.");
      if (pr.verification !== "unreviewed") return fail(422, "LOCKED", "This proof has been reviewed and is locked. Record a new proof instead.");
      const rl = limited(u, "upload"); if (rl) return rl;
      const files: IncomingFile[] = Array.isArray(body?.files) ? body.files : [];
      if (!files.length) return fail(400, "VALIDATION_ERROR", "Add at least one photo.", { files: "Required." });
      if (livePhotos(pr.id).length + files.length > MAX_FILES_PER_PROOF) return fail(400, "VALIDATION_ERROR", `Up to ${MAX_FILES_PER_PROOF} photos per record.`, { files: "Too many photos." });
      const { good, errors } = await checkFiles(p.id, files);
      if (!good.length) return fail(400, "VALIDATION_ERROR", errors[0] ?? "No valid photos.", { files: errors.join(" ") });
      const saved = await saveFiles(u, pr, good);
      await addTimeline(p, { event: `${saved.length} photo(s) added to ${STAGE_LABEL[pr.stage].toLowerCase()}`, actor: u.name, actorRole: u.role, proofId: pr.id });
      return ok({ proof: proofDto(db, pr), rejectedFiles: errors }, 201, { action: "Added evidence photos", target: p.orderNo, details: `${saved.length} photo(s)` });
    }
    if (method === "POST" && c === "verify") {
      const d = need(u, "sp:evidence:verify"); if (d) return d;
      const decision = body?.decision; const note = str(body?.note, 500);
      if (decision !== "verified" && decision !== "rejected") return fail(400, "VALIDATION_ERROR", "Choose verified or rejected.");
      if (decision === "rejected" && note.length < 5) return fail(400, "VALIDATION_ERROR", "Explain why the evidence is rejected.", { note: "At least 5 characters." });
      if (pr.createdById === u.id) return forbid("You can't verify evidence you recorded yourself (separation of duties).");
      if (!livePhotos(pr.id).length && pr.deliverySource !== "courier_confirmation") return fail(422, "NO_EVIDENCE", "This record has no photos left to review.");
      const prev = pr.verification;
      Object.assign(pr, { verification: decision, verifiedBy: u.name, verifiedAt: now(), verificationNote: note || undefined }); await store.put("parcel_proofs", pr);
      await store.put<VerificationRow>("parcel_verifications", { id: randomId("ver"), proofId: pr.id, parcelId: p.id, decision, note, by: u.name, byId: u.id, at: now() });
      await history(u, "proof", pr.id, p.id, decision === "verified" ? "Verified" : "Rejected", `${prev} → ${decision}${note ? ` · ${note}` : ""}`);
      await addTimeline(p, { event: `${STAGE_LABEL[pr.stage]} ${decision === "verified" ? "verified by reviewer" : "rejected by reviewer"}`, actor: u.name, actorRole: u.role, proofId: pr.id, verification: decision, note: note || undefined });
      return ok(proofDto(db, pr), 200, { action: decision === "verified" ? "Verified evidence" : "Rejected evidence", target: p.orderNo, details: `${STAGE_LABEL[pr.stage]}${note ? ` · ${note}` : ""}` });
    }
  }
  if (a === "attachments" && b) {
    const at = store.get<AttachmentRow>("proof_attachments", b); const p = at ? store.get<ParcelRow>("parcels", at.parcelId) : undefined;
    if (!at || !p || !inScope(u, p)) return fail(404, "NOT_FOUND", "Attachment not found.");
    if (method === "GET" && c === "link") {
      const d = need(u, "sp:evidence:view"); if (d) return d;
      if (at.deletedAt && u.role !== "admin") return fail(404, "NOT_FOUND", "Attachment not found.");
      const rl = limited(u, "link"); if (rl) return rl;
      const exp = Date.now() + settings().linkTtlSec * 1000;
      return ok({ fileId: at.fileId, exp, sig: await signLink(at.fileId, u.id, exp), mime: at.mime });
    }
    if (method === "POST" && c === "delete") {
      const d = need(u, "sp:evidence:delete"); if (d) return d;
      const reason = str(body?.reason, 300); if (reason.length < 5) return fail(400, "VALIDATION_ERROR", "Give a reason (at least 5 characters).", { reason: "Required." });
      if (at.deletedAt) return fail(422, "ALREADY_DELETED", "This photo is already removed.");
      if (store.find<DisputeRow>("parcel_disputes", x => x.parcelId === p.id && !["Closed"].includes(x.status))) return fail(422, "LEGAL_HOLD", "Evidence on a parcel with a dispute can't be removed until the dispute is closed.");
      Object.assign(at, { deletedAt: now(), deletedBy: u.name, deletedReason: reason }); await store.put("proof_attachments", at);
      await history(u, "attachment", at.id, p.id, "Soft-deleted", reason);
      await addTimeline(p, { event: `Evidence photo removed from ${STAGE_LABEL[at.stage].toLowerCase()} (kept in history)`, actor: u.name, actorRole: u.role, proofId: at.proofId, note: reason });
      return ok(attDto(at), 200, { action: "Removed evidence photo", target: p.orderNo, details: reason });
    }
  }
  if (method === "GET" && a === "files" && b) {
    const at = store.find<AttachmentRow>("proof_attachments", x => x.fileId === b); const p = at ? store.get<ParcelRow>("parcels", at.parcelId) : undefined;
    const exp = Number(q.get("exp")); const sig = q.get("sig") ?? "";
    if (!at || !p || !inScope(u, p) || !spCan(u.role, "sp:evidence:view")) return fail(404, "NOT_FOUND", "File not found.");
    if (!(await verifyLink(b, u.id, exp, sig))) return fail(403, "LINK_EXPIRED", "This evidence link has expired or is invalid. Reload to get a new one.");
    const f = await store.getFile(b); if (!f) return fail(404, "NOT_FOUND", "File not found.");
    return ok({ dataUrl: await blobToDataUrl(f.blob), mime: at.mime, sha256: at.sha256 });
  }
  if (method === "GET" && a === "evidence") {
    const d = need(u, "sp:evidence:view"); if (d) return d;
    const st = q.get("stage") ?? ""; const ver = q.get("verification") ?? ""; const cr = q.get("courier") ?? ""; const qs = (q.get("q") ?? "").toLowerCase();
    const rows = store.all<ProofRow>("parcel_proofs").map(pr => ({ pr, p: store.get<ParcelRow>("parcels", pr.parcelId)! }))
      .filter(({ pr, p }) => p && !p.deletedAt && inScope(u, p) && (!st || pr.stage === st) && (!ver || pr.verification === ver) && (!cr || p.courierId === cr) && (!qs || p.orderNo.toLowerCase().includes(qs) || p.tracking.toLowerCase().includes(qs)))
      .filter(({ pr }) => livePhotos(pr.id).length > 0 || pr.deliverySource === "courier_confirmation")
      .sort((x, y) => y.pr.createdAt.localeCompare(x.pr.createdAt))
      .map(({ pr, p }) => ({ ...proofDto(db, pr), orderNo: p.orderNo, tracking: p.tracking, parcelStatus: p.status }));
    return ok(rows);
  }

  // --- disputes ---
  if (a === "disputes") {
    const d0 = need(u, "sp:dispute:view"); if (d0) return d0;
    if (method === "GET" && !b) {
      const st = q.get("status") ?? "";
      return ok(store.all<DisputeRow>("parcel_disputes").filter(d => !st || (st === "active" ? !["Resolved - seller", "Resolved - courier", "Closed"].includes(d.status) : d.status === st))
        .map(d => ({ ...disputeDto(db, d), evidenceCount: proofsOf(d.parcelId).reduce((s, x) => s + livePhotos(x.id).length, 0) })).sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)));
    }
    if (method === "POST" && !b) {
      const d = need(u, "sp:dispute:manage"); if (d) return d;
      const rl = limited(u, "write"); if (rl) return rl;
      const p = store.get<ParcelRow>("parcels", str(body?.parcelId, 60)); if (!p || p.deletedAt) return fail(404, "NOT_FOUND", "Parcel not found.", { parcelId: "Pick a parcel." });
      const f: Record<string, string> = {};
      const reason = DISPUTE_REASONS.includes(body?.reason) ? body.reason as DisputeReason : null; if (!reason) f.reason = "Choose a reason.";
      const amount = Number(body?.amount ?? 0); if (!(amount >= 0 && amount <= 10_000_000) || !/^\d+(\.\d{1,2})?$/.test(String(body?.amount ?? 0))) f.amount = "0 or more, at most 2 decimals.";
      const note = str(body?.note, 1000);
      let reconResultId: string | undefined;
      if (body?.reconResultId) { const r = db.results.find(x => x.id === body.reconResultId && x.orderId === p.orderId); if (!r) f.reconResultId = "That reconciliation record doesn't belong to this order."; else reconResultId = r.id; }
      else reconResultId = db.results.find(x => x.orderId === p.orderId && !["MATCHED", "PENDING", "DUPLICATE_SETTLEMENT"].includes(x.type))?.id;
      const assignee = body?.assigneeId ? db.users.find(x => x.id === body.assigneeId && x.status === "Active" && ["admin", "finance", "ops"].includes(x.role)) : undefined;
      if (body?.assigneeId && !assignee) f.assigneeId = "Assign to an active Admin, Finance or Operations user.";
      if (Object.keys(f).length) return fail(400, "VALIDATION_ERROR", "Please fix the highlighted fields.", f);
      if (openDispute(p.id)) return fail(409, "CONFLICT", "This parcel already has an open dispute.");
      const n = store.all<DisputeRow>("parcel_disputes").length + 1; const t = now();
      const proofs = proofsOf(p.id); const photos = proofs.reduce((s, x) => s + livePhotos(x.id).length, 0);
      const dsp = await store.put<DisputeRow>("parcel_disputes", { id: randomId("dsp"), ref: `SPD-${String(n).padStart(5, "0")}`, parcelId: p.id, reason: reason!, status: "Open", amount: Math.round(amount * 100) / 100, reconResultId,
        createdAt: t, createdBy: u.name, createdById: u.id, assigneeId: assignee?.id, updatedAt: t,
        notes: [{ id: randomId("dn"), at: t, by: "System", kind: "evidence", text: `Evidence attached automatically: ${proofs.length} proof record(s), ${photos} photo(s), ${store.filter<ScanRow>("parcel_scans", s => s.parcelId === p.id).length} scan(s), ${store.filter<TimelineRow>("parcel_timeline", x => x.parcelId === p.id).length} timeline event(s).` },
          ...(note ? [{ id: randomId("dn"), at: t, by: u.name, kind: "note" as const, text: note }] : [])] });
      if (p.status !== "DISPUTED") { p.statusBeforeDispute = p.status; await setStatus(p, "DISPUTED", u, `Dispute ${dsp.ref} opened: ${reason}`); }
      return ok(disputeDto(db, dsp), 201, { action: "Opened ScanProof dispute", target: p.orderNo, details: `${dsp.ref} · ${reason}` });
    }
    const dsp = b ? store.get<DisputeRow>("parcel_disputes", b) : undefined; if (!dsp) return fail(404, "NOT_FOUND", "Dispute not found.");
    const p = store.get<ParcelRow>("parcels", dsp.parcelId)!;
    if (method === "GET" && !c) {
      const r = dsp.reconResultId ? db.results.find(x => x.id === dsp.reconResultId) : undefined;
      const scans = store.filter<ScanRow>("parcel_scans", s => s.parcelId === p.id).sort((x, y) => x.at.localeCompare(y.at));
      const tl = store.filter<TimelineRow>("parcel_timeline", t => t.parcelId === p.id).sort((x, y) => x.at.localeCompare(y.at));
      const staff = new Map<string, { name: string; role: string; actions: number; first: string; last: string }>();
      for (const e of tl) { if (e.actorRole === "system") continue; const x = staff.get(e.actor) ?? { name: e.actor, role: e.actorRole, actions: 0, first: e.at, last: e.at }; x.actions++; x.last = e.at; staff.set(e.actor, x); }
      return ok({
        dispute: disputeDto(db, dsp), parcel: parcelDto(db, p), gaps: gapsOf(db, p),
        proofs: proofsOf(p.id).map(x => proofDto(db, x, true)), scans: scans.map(scanDto), timeline: tl, staff: [...staff.values()],
        history: store.filter<HistoryRow>("evidence_history", h => h.parcelId === p.id).sort((x, y) => x.at.localeCompare(y.at)).map(({ byId: _b, ...h }) => h),
        recon: r ? { ...r, orderNo: p.orderNo, courierName: db.couriers.find(x => x.id === r.courierId)?.name ?? "—" } : null,
        order: (() => { const o = db.orders.find(x => x.id === p.orderId); return o ? { orderNo: o.orderNo, date: o.date, cod: o.cod, status: o.status, city: o.city, product: o.product, qty: o.qty, customer: spCan(u.role, "sp:dispute:manage") ? o.customer : undefined } : null; })(),
      });
    }
    if (method === "PATCH" && !c) {
      const d = need(u, "sp:dispute:manage"); if (d) return d;
      const rl = limited(u, "write"); if (rl) return rl;
      const action = body?.action; const t = now(); const text = str(body?.note, 1000);
      if (dsp.status === "Closed" && action !== "note") return fail(422, "CLOSED", "This dispute is closed. Add a note or open a new dispute.");
      if (action === "note") {
        if (text.length < 2) return fail(400, "VALIDATION_ERROR", "Write a note.", { note: "Required." });
        dsp.notes.push({ id: randomId("dn"), at: t, by: u.name, kind: "note", text });
      } else if (action === "assign") {
        const a2 = db.users.find(x => x.id === body?.assigneeId && x.status === "Active" && ["admin", "finance", "ops"].includes(x.role));
        if (!a2) return fail(400, "VALIDATION_ERROR", "Assign to an active Admin, Finance or Operations user.", { assigneeId: "Invalid assignee." });
        dsp.assigneeId = a2.id; dsp.notes.push({ id: randomId("dn"), at: t, by: u.name, kind: "assignment", text: `Assigned to ${a2.name}` });
      } else if (action === "status") {
        const to = body?.status as DisputeStatus;
        if (!DISPUTE_STATUSES.includes(to) || to === dsp.status) return fail(400, "VALIDATION_ERROR", "Choose a different status.", { status: "Invalid status." });
        if (to === "Open") return fail(422, "INVALID_TRANSITION", "A dispute can't be moved back to Open.");
        if (to.startsWith("Resolved") && text.length < 5) return fail(400, "VALIDATION_ERROR", "Record the resolution reasoning.", { note: "At least 5 characters." });
        if (to === "Closed" && !dsp.status.startsWith("Resolved")) return fail(422, "INVALID_TRANSITION", "Resolve the dispute before closing it.");
        const from = dsp.status; dsp.status = to;
        dsp.notes.push({ id: randomId("dn"), at: t, by: u.name, kind: "status", text: `${from} → ${to}${text ? ` · ${text}` : ""}` });
        if (to.startsWith("Resolved") && p.status === "DISPUTED") {
          const back = p.statusBeforeDispute ?? "QR_GENERATED"; p.statusBeforeDispute = undefined;
          await setStatus(p, back, u, `Dispute ${dsp.ref} resolved (${to.replace("Resolved - ", "in favour of ")})`, { note: text || undefined });
        } else await addTimeline(p, { event: `Dispute ${dsp.ref}: ${from} → ${to}`, actor: u.name, actorRole: u.role, note: text || undefined });
      } else return fail(400, "VALIDATION_ERROR", "Unknown action.");
      dsp.updatedAt = t; await store.put("parcel_disputes", dsp);
      return ok(disputeDto(db, dsp), 200, { action: action === "status" ? `Dispute → ${dsp.status}` : action === "assign" ? "Assigned dispute" : "Added dispute note", target: dsp.ref, details: text });
    }
  }

  // --- integration lookups ---
  if (method === "GET" && a === "by-order" && b) {
    const p = store.find<ParcelRow>("parcels", x => x.orderId === b && !x.deletedAt);
    if (!p || !inScope(u, p)) return ok(null);
    const dto = parcelDto(db, p);
    return ok({ parcelId: p.id, status: p.status, qrActive: !!dto.qr, proofCounts: dto.proofCounts, photoCount: dto.photoCount, verification: dto.verification, gaps: gapsOf(db, p),
      disputes: spCan(u.role, "sp:dispute:view") ? store.filter<DisputeRow>("parcel_disputes", d => d.parcelId === p.id).map(d => ({ id: d.id, ref: d.ref, status: d.status })) : [] });
  }

  if (method === "GET" && a === "analytics") { const d = need(u, "sp:analytics"); if (d) return d; return ok(analytics(db, u, q)); }

  return fail(404, "NOT_FOUND", `No ScanProof route for ${method} /${seg.join("/")}.`);
}
