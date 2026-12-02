/**
 * Business approval + the single platform Super Admin (server-only).
 *
 * - A self sign-up creates a business in status "pending". Its owner can sign in, but every server
 *   route except the auth/approval endpoints refuses the session until the Super Admin approves.
 * - Exactly ONE Super Admin exists. It is not stored as a normal portal user, can't be created via
 *   sign-up, invite or role change, and is configured by SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD
 *   (demo default superadmin@demo.pk / Demo@1234 outside production only).
 * - The demo workspace and accounts created before this feature are treated as approved.
 * - Every decision is written to platform_audit (append-only from the app's point of view).
 */
import crypto from "node:crypto";
import { businessKeyForUser, getDb, getRegisteredUserById } from "./db";

export type ApprovalStatus = "approved" | "pending" | "rejected";
export const SUPER_ADMIN_ID = "u0";

export function superAdminConfig(): { email: string; password: string } | null {
  const email = (process.env.SUPER_ADMIN_EMAIL ?? "").trim().toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD ?? "";
  if (email && password.length >= 12) return { email, password };
  // Demo fallback only outside production; production must configure a strong password.
  if (process.env.NODE_ENV !== "production") return { email: email || "superadmin@demo.pk", password: "Demo@1234" };
  return null;
}
export const superAdminEmail = () => superAdminConfig()?.email ?? null;

let ready = false;
function db() {
  const d = getDb();
  if (!ready) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS business_approvals (
        business_key TEXT PRIMARY KEY, business_name TEXT NOT NULL, owner_user_id TEXT NOT NULL, owner_name TEXT NOT NULL, owner_email TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')), reason TEXT,
        requested_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_approvals_status ON business_approvals(status, requested_at);
      CREATE TABLE IF NOT EXISTS platform_audit (
        id TEXT PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT, ip TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_platform_audit_at ON platform_audit(at DESC);
    `);
    ready = true;
  }
  return d;
}
const now = () => new Date().toISOString();

export function platformAudit(actor: string, action: string, target: string, detail = "", ip: string | null = null) {
  db().prepare("INSERT INTO platform_audit (id,at,actor,action,target,detail,ip) VALUES (?,?,?,?,?,?,?)")
    .run(`pa_${crypto.randomBytes(8).toString("hex")}`, now(), actor, action, target, detail.slice(0, 500), ip);
}

/** Called by sign-up: the new workspace waits for the Super Admin. */
export function requestApproval(userId: string, ownerName: string, ownerEmail: string, businessName: string) {
  const key = businessKeyForUser(userId);
  db().prepare(`INSERT INTO business_approvals (business_key,business_name,owner_user_id,owner_name,owner_email,status,requested_at)
    VALUES (?,?,?,?,?,'pending',?) ON CONFLICT(business_key) DO NOTHING`).run(key, businessName, userId, ownerName, ownerEmail.toLowerCase(), now());
  platformAudit(ownerEmail.toLowerCase(), "Business sign-up (awaiting approval)", businessName, `owner ${ownerName}`);
  return key;
}

/** Approval state of a user's business. Demo users and pre-existing accounts are approved. */
export function approvalOf(userId: string): { status: ApprovalStatus; reason: string | null; businessName: string | null } {
  if (userId === SUPER_ADMIN_ID) return { status: "approved", reason: null, businessName: "MarginX Platform" };
  const key = businessKeyForUser(userId);
  if (key === "biz_01") return { status: "approved", reason: null, businessName: null };
  const row = db().prepare("SELECT status, reason, business_name FROM business_approvals WHERE business_key = ?").get(key) as { status: ApprovalStatus; reason: string | null; business_name: string } | undefined;
  if (!row) return { status: "approved", reason: null, businessName: getRegisteredUserById(userId)?.businessName ?? null }; // created before approvals existed
  return { status: row.status, reason: row.reason, businessName: row.business_name };
}

export interface ApprovalRow { businessKey: string; businessName: string; ownerUserId: string; ownerName: string; ownerEmail: string; status: ApprovalStatus; reason: string | null; requestedAt: string; decidedAt: string | null; decidedBy: string | null }
export function listApprovals(status?: string): ApprovalRow[] {
  const rows = (status
    ? db().prepare("SELECT * FROM business_approvals WHERE status = ? ORDER BY requested_at DESC").all(status)
    : db().prepare("SELECT * FROM business_approvals ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, requested_at DESC").all()) as Record<string, string | null>[];
  return rows.map(r => ({ businessKey: r.business_key!, businessName: r.business_name!, ownerUserId: r.owner_user_id!, ownerName: r.owner_name!, ownerEmail: r.owner_email!,
    status: r.status as ApprovalStatus, reason: r.reason, requestedAt: r.requested_at!, decidedAt: r.decided_at, decidedBy: r.decided_by }));
}

export function decide(businessKey: string, decision: "approved" | "rejected", reason: string, by: string, ip: string | null):
  { ok: true; row: ApprovalRow } | { ok: false; code: string; message: string } {
  const cur = listApprovals().find(r => r.businessKey === businessKey);
  if (!cur) return { ok: false, code: "NOT_FOUND", message: "Business not found." };
  if (cur.status === decision) return { ok: false, code: "NO_CHANGE", message: `This business is already ${decision}.` };
  db().prepare("UPDATE business_approvals SET status=?, reason=?, decided_at=?, decided_by=? WHERE business_key=?").run(decision, reason || null, now(), by, businessKey);
  platformAudit(by, decision === "approved" ? "Approved business" : "Rejected business", cur.businessName, `${cur.ownerEmail}${reason ? ` · ${reason}` : ""} (was ${cur.status})`, ip);
  return { ok: true, row: listApprovals().find(r => r.businessKey === businessKey)! };
}

export function listPlatformAudit(limit = 500) {
  return db().prepare("SELECT id, at, actor, action, target, detail, ip FROM platform_audit ORDER BY at DESC LIMIT ?").all(limit);
}

/** Server paths a pending/rejected owner may still call (to see their status and sign out). */
export const APPROVAL_EXEMPT = ["/api/v1/auth/", "/api/v1/platform/my-status"];
