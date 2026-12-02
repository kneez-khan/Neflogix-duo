/**
 * MarginX ScanProof — shared domain model.
 * Imported by BOTH the API layer (lib/scanproof/server.ts) and the UI, so the lifecycle,
 * proof categories and permission matrix have one source of truth.
 * The API is authoritative: the UI uses these only to hide controls.
 */
import type { Role } from "../types";

// ---------------- Parcel lifecycle ----------------
export type ParcelStatus =
  | "QR_GENERATED" | "AWAITING_PACKING" | "PACKING_PROOF_UPLOADED" | "READY_FOR_DISPATCH"
  | "HANDED_OVER" | "IN_TRANSIT" | "OUT_FOR_DELIVERY" | "DELIVERED" | "DELIVERY_FAILED"
  | "RETURN_INITIATED" | "RETURNED_TO_WAREHOUSE" | "DISPUTED";

export const STATUS_LABEL: Record<ParcelStatus, string> = {
  QR_GENERATED: "QR Generated", AWAITING_PACKING: "Awaiting Packing", PACKING_PROOF_UPLOADED: "Packing Proof Uploaded",
  READY_FOR_DISPATCH: "Ready for Dispatch", HANDED_OVER: "Courier Handover Completed", IN_TRANSIT: "In Transit",
  OUT_FOR_DELIVERY: "Out for Delivery", DELIVERED: "Delivered (courier-reported)", DELIVERY_FAILED: "Delivery Failed",
  RETURN_INITIATED: "Return Initiated", RETURNED_TO_WAREHOUSE: "Returned to Warehouse", DISPUTED: "Disputed",
};
export const STATUS_ORDER: ParcelStatus[] = ["QR_GENERATED", "AWAITING_PACKING", "PACKING_PROOF_UPLOADED", "READY_FOR_DISPATCH", "HANDED_OVER", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERY_FAILED", "RETURN_INITIATED", "RETURNED_TO_WAREHOUSE", "DISPUTED"];
export const STATUS_TONE: Record<ParcelStatus, string> = {
  QR_GENERATED: "", AWAITING_PACKING: "warn", PACKING_PROOF_UPLOADED: "info", READY_FOR_DISPATCH: "accent",
  HANDED_OVER: "violet", IN_TRANSIT: "info", OUT_FOR_DELIVERY: "info", DELIVERED: "pos", DELIVERY_FAILED: "neg",
  RETURN_INITIATED: "warn", RETURNED_TO_WAREHOUSE: "warn", DISPUTED: "violet",
};

/**
 * Manual status transitions (performed with POST /scanproof/parcels/:id/status).
 * Some transitions also happen automatically when proof is recorded (see PROOF_TRANSITION).
 * `requires` names the proof stage that must already exist before the move is accepted.
 */
export interface Transition { to: ParcelStatus; roles: Role[]; requires?: ProofStage; label: string }
const WH: Role[] = ["admin", "ops", "warehouse"];
const CR: Role[] = ["admin", "ops", "courier"];
export const TRANSITIONS: Partial<Record<ParcelStatus, Transition[]>> = {
  QR_GENERATED: [{ to: "AWAITING_PACKING", roles: WH, label: "Start packing" }],
  PACKING_PROOF_UPLOADED: [{ to: "READY_FOR_DISPATCH", roles: WH, requires: "packing", label: "Mark ready for dispatch" }],
  HANDED_OVER: [{ to: "IN_TRANSIT", roles: CR, requires: "dispatch", label: "Mark in transit" }],
  IN_TRANSIT: [{ to: "OUT_FOR_DELIVERY", roles: CR, label: "Out for delivery" }, { to: "RETURN_INITIATED", roles: [...CR, "warehouse"], label: "Initiate return" }],
  OUT_FOR_DELIVERY: [{ to: "DELIVERED", roles: CR, requires: "delivery", label: "Confirm delivered" }, { to: "DELIVERY_FAILED", roles: CR, label: "Delivery failed" }],
  DELIVERY_FAILED: [{ to: "OUT_FOR_DELIVERY", roles: CR, label: "Re-attempt delivery" }, { to: "RETURN_INITIATED", roles: [...CR, "warehouse"], label: "Initiate return" }],
  DELIVERED: [{ to: "RETURN_INITIATED", roles: ["admin", "ops", "warehouse", "courier"], label: "Customer return" }],
  RETURN_INITIATED: [{ to: "RETURNED_TO_WAREHOUSE", roles: WH, requires: "return", label: "Received at warehouse" }],
};

// ---------------- Proof ----------------
export type ProofStage = "packing" | "dispatch" | "delivery" | "return";
export const STAGE_LABEL: Record<ProofStage, string> = { packing: "Packing proof", dispatch: "Dispatch proof", delivery: "Delivery proof", return: "Return proof" };
/** Which roles may record each proof stage. */
export const PROOF_ROLES: Record<ProofStage, Role[]> = {
  packing: ["admin", "ops", "warehouse"],
  dispatch: ["admin", "ops", "warehouse", "courier"],
  delivery: ["admin", "ops", "courier"],
  return: ["admin", "ops", "warehouse"],
};
/** Parcel statuses in which a proof stage can be recorded, and the status it moves the parcel to. */
export const PROOF_TRANSITION: Record<ProofStage, { from: ParcelStatus[]; to?: ParcelStatus }> = {
  packing: { from: ["QR_GENERATED", "AWAITING_PACKING", "PACKING_PROOF_UPLOADED"], to: "PACKING_PROOF_UPLOADED" },
  dispatch: { from: ["READY_FOR_DISPATCH", "HANDED_OVER"], to: "HANDED_OVER" },
  delivery: { from: ["OUT_FOR_DELIVERY", "DELIVERED", "DELIVERY_FAILED"] },
  return: { from: ["RETURN_INITIATED", "RETURNED_TO_WAREHOUSE"] },
};
export type PackageCondition = "Intact" | "Minor damage" | "Damaged" | "Tampered" | "Missing items" | "Wrong item";
export const CONDITIONS: PackageCondition[] = ["Intact", "Minor damage", "Damaged", "Tampered", "Missing items", "Wrong item"];
export type DeliverySource = "staff_upload" | "courier_provided" | "courier_confirmation";
export const DELIVERY_SOURCE_LABEL: Record<DeliverySource, string> = {
  staff_upload: "Uploaded evidence", courier_provided: "Courier-provided evidence", courier_confirmation: "Courier confirmation (no photo)",
};

// ---------------- Verification ----------------
export type VerificationState = "unreviewed" | "verified" | "rejected";
export const VERIFY_LABEL: Record<VerificationState, string> = { unreviewed: "Not reviewed", verified: "Evidence verified", rejected: "Evidence rejected" };

// ---------------- Scans ----------------
export type ScanResult = "accepted" | "duplicate" | "invalid" | "revoked" | "unauthorized" | "not_found";
export const SCAN_RESULT_LABEL: Record<ScanResult, string> = { accepted: "Accepted", duplicate: "Duplicate", invalid: "Invalid QR", revoked: "Revoked QR", unauthorized: "Unauthorized", not_found: "Unknown reference" };
export const SCAN_RESULT_TONE: Record<ScanResult, string> = { accepted: "pos", duplicate: "warn", invalid: "neg", revoked: "neg", unauthorized: "neg", not_found: "neg" };
export type ScanPurpose = "lookup" | "packing" | "dispatch" | "delivery" | "return";

// ---------------- Disputes ----------------
export type DisputeStatus = "Open" | "Investigating" | "Awaiting courier" | "Resolved - seller" | "Resolved - courier" | "Closed";
export const DISPUTE_STATUSES: DisputeStatus[] = ["Open", "Investigating", "Awaiting courier", "Resolved - seller", "Resolved - courier", "Closed"];
export const DISPUTE_TONE: Record<DisputeStatus, string> = { Open: "neg", Investigating: "info", "Awaiting courier": "warn", "Resolved - seller": "pos", "Resolved - courier": "", Closed: "" };
export type DisputeReason = "Not delivered" | "COD not remitted" | "Damaged in transit" | "Missing items" | "Wrong item" | "Return not received" | "Other";
export const DISPUTE_REASONS: DisputeReason[] = ["Not delivered", "COD not remitted", "Damaged in transit", "Missing items", "Wrong item", "Return not received", "Other"];

// ---------------- Permissions ----------------
export type SpAction =
  | "sp:view" | "sp:qr:manage" | "sp:qr:print" | "sp:scan" | "sp:evidence:view" | "sp:evidence:verify"
  | "sp:evidence:delete" | "sp:dispute:view" | "sp:dispute:manage" | "sp:settings" | "sp:analytics";
export const SP_ACTIONS: Record<SpAction, Role[]> = {
  "sp:view": ["admin", "finance", "ops", "viewer", "warehouse", "courier"],
  "sp:qr:manage": ["admin", "ops"],
  "sp:qr:print": ["admin", "ops", "warehouse"],
  "sp:scan": ["admin", "ops", "warehouse", "courier"],
  "sp:evidence:view": ["admin", "finance", "ops", "warehouse", "courier"],
  "sp:evidence:verify": ["admin", "finance"],
  "sp:evidence:delete": ["admin"],
  "sp:dispute:view": ["admin", "finance", "ops"],
  "sp:dispute:manage": ["admin", "finance"],
  "sp:settings": ["admin"],
  "sp:analytics": ["admin", "finance", "ops", "viewer"],
};
export const spCan = (role: Role | undefined, a: SpAction) => !!role && SP_ACTIONS[a].includes(role);

// ---------------- Upload limits ----------------
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;   // raw file chosen by the user (before compression)
export const MAX_STORED_BYTES = 2.5 * 1024 * 1024;  // per stored image (after compression)
export const MAX_FILES_PER_PROOF = 8;
export const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp"] as const;
export const QR_PREFIX = "MXP1.";

// ---------------- API DTOs ----------------
export interface QrCodeDto {
  id: string; orderId: string; orderNo: string; tracking: string; courierId: string; courierName: string;
  status: "active" | "revoked"; version: number; createdAt: string; createdBy: string; revokedAt?: string; revokedBy?: string; revokeReason?: string;
  parcelStatus: ParcelStatus;
}
export interface AttachmentDto {
  id: string; proofId: string; parcelId: string; stage: ProofStage; mime: string; bytes: number; width: number; height: number;
  sha256: string; originalName: string; uploadedBy: string; uploadedAt: string; deleted: boolean; deletedReason?: string;
}
export interface ProofDto {
  id: string; parcelId: string; stage: ProofStage; createdAt: string; createdBy: string; createdByRole: Role;
  condition?: PackageCondition; courierId?: string; courierName?: string; trackingNo?: string; deliverySource?: DeliverySource;
  deliveryReference?: string; recipientName?: string; returnReason?: string; issues?: string[]; notes?: string;
  verification: VerificationState; verifiedBy?: string; verifiedAt?: string; verificationNote?: string;
  attachments: AttachmentDto[];
}
export interface TimelineDto {
  id: string; parcelId: string; at: string; status: ParcelStatus; fromStatus?: ParcelStatus; event: string;
  actor: string; actorRole: Role | "system"; note?: string; proofId?: string; scanId?: string; verification?: VerificationState;
}
export interface ScanDto {
  id: string; at: string; parcelId?: string; orderNo?: string; tracking?: string; qrId?: string; result: ScanResult; purpose: ScanPurpose;
  method: "camera" | "manual"; actor: string; actorRole: Role; message: string; deviceLogId?: string;
}
export interface ParcelDto {
  id: string; orderId: string; orderNo: string; tracking: string; courierId: string; courierName: string;
  customerFirstName: string; city: string; product: string; qty: number; cod: number; orderStatus: string;
  status: ParcelStatus; statusBeforeDispute?: ParcelStatus; updatedAt: string; createdAt: string;
  qr: QrCodeDto | null; proofCounts: Record<ProofStage, number>; photoCount: number; scanCount: number;
  verification: VerificationState; openDisputeId?: string;
  recon: { id: string; type: string; status: string; variance: number; expectedNet: number; actualNet: number | null } | null;
}
export interface DisputeDto {
  id: string; ref: string; parcelId: string; orderNo: string; tracking: string; courierName: string; reason: DisputeReason;
  status: DisputeStatus; amount: number; reconResultId?: string; createdAt: string; createdBy: string; assignee?: string; assigneeId?: string;
  notes: { id: string; at: string; by: string; text: string; kind: "note" | "status" | "assignment" | "evidence" }[];
  updatedAt: string;
}
