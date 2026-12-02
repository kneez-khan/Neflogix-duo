import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import type { Role } from "@/lib/types";
import { getRegisteredUserById } from "./db";
import { APPROVAL_EXEMPT, approvalOf, SUPER_ADMIN_ID, superAdminEmail } from "./approvals";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  courierId?: string;
}

/**
 * Canonical server-side user directory (mirrors lib/mock/data.ts).
 * Also checks registered users in SQLite portal_users.
 */
export const SERVER_USERS: (AuthUser & { status: "Active" | "Invited" | "Deactivated" })[] = [
  { id: "u1", name: "Ahmed Raza", email: "admin@demo.pk", role: "admin", status: "Active" },
  { id: "u2", name: "Nadia Farooq", email: "finance@demo.pk", role: "finance", status: "Active" },
  { id: "u3", name: "Tariq Mehmood", email: "ops@demo.pk", role: "ops", status: "Active" },
  { id: "u4", name: "Sara Hussain", email: "viewer@demo.pk", role: "viewer", status: "Active" },
  { id: "u5", name: "Faisal Noor", email: "faisal@demo.pk", role: "ops", status: "Invited" },
  { id: "u6", name: "Kashif Ali", email: "warehouse@demo.pk", role: "warehouse", status: "Active" },
  { id: "u7", name: "Waqas Javed", email: "courier@demo.pk", role: "courier", status: "Active", courierId: "c1" },
];

export function getServerUserById(userId: string): AuthUser | null {
  if (userId === SUPER_ADMIN_ID) { const email = superAdminEmail(); return email ? { id: SUPER_ADMIN_ID, name: "Platform Super Admin", email, role: "superadmin" } : null; }
  const reg = getRegisteredUserById(userId);
  // Pending and deactivated accounts must never receive API rights, even if they hold an old token.
  if (reg?.status === "Active") {
    return { id: reg.id, name: reg.name, email: reg.email, role: reg.role, courierId: reg.courierId };
  }
  const u = SERVER_USERS.find(x => x.id === userId && x.status === "Active");
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, role: u.role, courierId: u.courierId };
}

export function issueSignedToken(userId: string, ttlMs: number): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + ttlMs;
  const sig = signPayload(`${userId}.${expiresAt}`);
  return { token: `srv.${userId}.${expiresAt}.${sig}`, expiresAt };
}

/**
 * Authenticate the incoming request from Bearer token or cookie.
 * Never trusts raw role/user headers.
 */
export function authenticateRequest(req: NextRequest): AuthUser | null {
  const user = authenticateToken(req);
  if (!user || user.role === "superadmin") return user;
  // A business that the Super Admin hasn't approved (or has rejected) gets no rights on any data route.
  const path = req.nextUrl?.pathname ?? "";
  if (approvalOf(user.id).status !== "approved" && !APPROVAL_EXEMPT.some(p => path.startsWith(p))) return null;
  return user;
}

/** Verifies the token only (no approval gate). */
export function authenticateToken(req: NextRequest): AuthUser | null {
  const authHeader = req.headers.get("authorization");
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const cookieToken = req.cookies.get("mlg_session")?.value?.trim() ?? null;
  const token = bearer || cookieToken;
  if (!token) return null;

  const parts = token.split(".");
  if (parts.length < 3) return null;
  const [kind, userId, expStr] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;

  // "demo.*" tokens are minted by the in-browser mock API and carry NO signature: anyone could
  // forge one for any user id. The server never trusts them unless a developer explicitly opts in
  // on a non-production machine. Normal sign-in issues signed "srv.*" tokens (see /api/v1/auth/login).
  if (kind === "demo") {
    const allowed = process.env.NODE_ENV !== "production" && process.env.ALLOW_UNSIGNED_DEMO_TOKENS === "1";
    return allowed ? getServerUserById(userId) : null;
  }

  if (kind === "srv" && parts.length === 4) {
    const expectedSig = signPayload(`${userId}.${expStr}`);
    const sigBuf = Buffer.from(parts[3], "utf8");
    const expBuf = Buffer.from(expectedSig, "utf8");
    if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) {
      return getServerUserById(userId);
    }
  }
  return null;
}

export function requireAuth(req: NextRequest): { user: AuthUser } | { error: NextResponse } {
  const user = authenticateRequest(req);
  if (!user) {
    return {
      error: apiError(401, "UNAUTHENTICATED", "Sign in to access the AI Product Architect."),
    };
  }
  return { user };
}

export function requireRole(user: AuthUser, allowed: Role[]): NextResponse | null {
  if (user.role !== "superadmin" && !allowed.includes(user.role)) {
    return apiError(403, "FORBIDDEN", `Role '${user.role}' does not have permission for this action.`);
  }
  return null;
}

export function apiOk<T>(data: T, status = 200, headers?: Record<string, string>) {
  return NextResponse.json(data, { status, headers });
}

export function apiError(
  status: number,
  code: string,
  message: string,
  fields?: Record<string, string>,
  extraHeaders?: Record<string, string>
) {
  const requestId = `req_${crypto.randomBytes(5).toString("hex")}`;
  return NextResponse.json(
    { error: { code, message, ...(fields ? { fields } : {}), requestId } },
    { status, headers: extraHeaders }
  );
}

// ---------------- Encryption for server-stored API keys ----------------
export function resolveWritableDataDir(): string {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.join(os.tmpdir(), "marginx-data");
  }
  const local = path.join(process.cwd(), "data");
  try {
    if (!fs.existsSync(local)) fs.mkdirSync(local, { recursive: true });
    fs.accessSync(local, fs.constants.W_OK);
    return local;
  } catch {
    return path.join(os.tmpdir(), "marginx-data");
  }
}

const DATA_DIR = resolveWritableDataDir();
const SECRET_FILE = path.join(DATA_DIR, ".architect-secret");
let cachedMasterKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;
  const envSecret =
    process.env.ARCHITECT_ENCRYPTION_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.GEMINI_API_KEY;
  if (envSecret && envSecret.length >= 16) {
    cachedMasterKey = crypto.createHash("sha256").update(envSecret).digest();
    return cachedMasterKey;
  }
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(SECRET_FILE)) {
      const raw = fs.readFileSync(SECRET_FILE, "utf8").trim();
      cachedMasterKey = crypto.createHash("sha256").update(raw).digest();
      return cachedMasterKey;
    }
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(SECRET_FILE, generated, { mode: 0o600 });
    cachedMasterKey = crypto.createHash("sha256").update(generated).digest();
    return cachedMasterKey;
  } catch {
    cachedMasterKey = crypto.randomBytes(32);
    return cachedMasterKey;
  }
}

function signPayload(payload: string): string {
  return crypto.createHmac("sha256", getMasterKey()).update(payload).digest("hex");
}

export function encryptSecret(plaintext: string): string {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${enc.toString("base64")}`;
}

export function decryptSecret(ciphertext: string): string | null {
  try {
    const [ivB64, tagB64, dataB64] = ciphertext.split(".");
    if (!ivB64 || !tagB64 || !dataB64) return null;
    const key = getMasterKey();
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivB64, "base64")
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64")),
      decipher.final(),
    ]);
    return dec.toString("utf8");
  } catch {
    return null;
  }
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}
