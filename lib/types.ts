export type Role = "admin" | "finance" | "ops" | "viewer" | "warehouse" | "courier" | "superadmin";

export type OrderStatus = "Pending" | "In Transit" | "Delivered" | "Returned" | "Cancelled";

export interface RateCard {
  slabKg: number;      // billing slab, e.g. 0.5 kg
  base: number;        // fee for first slab
  extraSlab: number;   // fee for each additional slab
  codPct: number;      // % of COD amount
  rtoFee: number;      // return fee
  taxPct: number;      // tax on courier service charges
  effectiveFrom: string;
}

export interface Courier {
  id: string; code: string; name: string;
  contactName: string; phone: string; email: string;
  serviceAreas: string; slaDays: number; active: boolean;
  rate: RateCard;
}

export interface Order {
  id: string; orderNo: string; date: string;
  customer: string; phone: string; city: string; address: string;
  sku: string; product: string; qty: number;
  cod: number; cogs: number; weightKg: number;
  courierId: string; tracking: string;
  status: OrderStatus; deliveredAt?: string; returnedAt?: string;
  /** Set when the order came from a connected website (Integration Hub). External refs kept for re-sync. */
  source?: { integrationId: string; integrationName: string; platform: string; externalOrderId: string; externalStatus: string | null;
    paymentMethod: string | null; paymentStatus: string | null; currency: string; total: number; shipping: number; discount: number; version: number; costKnown: boolean };
}

export interface SettlementLine {
  orderId: string; tracking: string; courierStatus: "Delivered" | "Returned";
  collected: number; deliveryFee: number; codFee: number; rtoFee: number;
  tax: number; otherDeduction: number; net: number; billedWeight: number;
}

export type SettlementStatus = "Reconciled" | "Partially matched" | "Under review";

export interface SettlementBatch {
  id: string; ref: string; courierId: string; date: string;
  lines: SettlementLine[];
  expected: number; received: number; deductions: number;
  status: SettlementStatus;
}

export type ExceptionType =
  | "MATCHED" | "PENDING"
  | "MISSING_SETTLEMENT" | "SHORT_REMITTANCE" | "EXCESS_REMITTANCE"
  | "OVERCHARGED_FEE" | "WEIGHT_DISPUTE" | "UNEXPLAINED_DEDUCTION"
  | "DUPLICATE_SETTLEMENT" | "STATUS_MISMATCH" | "UNKNOWN_SHIPMENT";

export type Severity = "High" | "Medium" | "Low";
export type DiscrepancyStatus = "Open" | "Under review" | "Disputed" | "Accepted" | "Recovered" | "Written off";

export interface ReconResult {
  id: string; orderId: string | null; tracking: string; courierId: string;
  expectedNet: number; actualNet: number | null; variance: number;
  type: ExceptionType; severity: Severity; status: DiscrepancyStatus;
  explanation: string; batchRef?: string;
  notes: { at: string; by: string; text: string }[];
  claimAmount?: number; recoveredAmount?: number;
}

export type ExpenseCategory = "Packaging" | "Damage write-off" | "Warehouse" | "Marketing" | "Software" | "Other";

export interface Expense {
  id: string; date: string; category: ExpenseCategory; amount: number;
  orderRef?: string; description: string; createdBy: string;
}

export interface User {
  id: string; name: string; email: string; role: Role;
  status: "Active" | "Invited" | "Deactivated"; lastActive: string;
  /** Courier Staff only: the courier company this user works for (scopes ScanProof access). */
  courierId?: string;
}

export interface Business {
  id: string; name: string; currency: string;
  tolerance: number; slaDays: number; writeOffLimit: number;
}

export type Priority = "Critical" | "High" | "Medium" | "Low";
export type NotificationCategory = "Discrepancy" | "Settlement" | "Security" | "Reconciliation" | "Team" | "System" | "ScanProof";
export interface Notification { id: string; title: string; body: string; at: string; read: boolean; href: string; severity: Severity; priority: Priority; category: NotificationCategory; }

export interface Session {
  token: string; expiresAt: number;
  user: { id: string; name: string; email: string; role: Role; courierId?: string };
  business: { id: string; name: string; approval?: "approved" | "pending" | "rejected"; approvalReason?: string | null };
}

export type AuditCategory = "Auth" | "Users" | "Business" | "Couriers" | "Orders" | "Settlements" | "Reconciliation" | "Discrepancies" | "Expenses" | "Security" | "ScanProof";
export type AuditOutcome = "Success" | "Denied" | "Failed";
export interface AuditEntry {
  id: string; at: string;
  actor: string; actorEmail: string; role: Role | "unknown";
  category: AuditCategory; action: string; target: string; details: string;
  outcome: AuditOutcome; method: string; path: string; ip: string; requestId: string;
  changes?: { field: string; from: string; to: string }[];
}
