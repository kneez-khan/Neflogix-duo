/**
 * Admin-only account creation. Public self-registration is disabled (see /api/v1/auth/signup),
 * so this is the only way a new login is created: an Admin adds the member from Team & Roles
 * with a temporary password. The Business Admin must approve the account before it can sign in.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRegisteredUserById, registerPortalUser } from "@/lib/server/db";
import { apiError, authenticateRequest } from "@/lib/server/security";
import { checkRequestSize } from "@/lib/server/validation";

export const runtime = "nodejs";

const CreateUser = z.object({
  id: z.string().trim().min(2).max(64).regex(/^[\w-]+$/).optional(),
  name: z.string().trim().min(2, "Full name is required.").max(80),
  email: z.string().trim().email("Enter a valid work email.").max(120),
  password: z.string().min(8, "Password must be at least 8 characters.").max(72)
    .regex(/[A-Z]/, "Password must include an uppercase letter.").regex(/[a-z]/, "Password must include a lowercase letter.").regex(/[0-9]/, "Password must include a number."),
  role: z.enum(["admin", "finance", "ops", "viewer", "warehouse", "courier"]),
});

export async function POST(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) return apiError(401, "UNAUTHENTICATED", "Sign in to continue.");
  if (user.role !== "admin") return apiError(403, "FORBIDDEN", "Only an Admin can create team logins.");
  const raw = await req.text();
  if (!checkRequestSize(raw, 16 * 1024)) return apiError(413, "PAYLOAD_TOO_LARGE", "Request body too large.");
  let json: unknown; try { json = JSON.parse(raw); } catch { return apiError(400, "INVALID_JSON", "Request body must be valid JSON."); }
  const p = CreateUser.safeParse(json);
  if (!p.success) {
    const fields: Record<string, string> = {};
    for (const i of p.error.issues) { const k = String(i.path[0] ?? ""); if (k && !fields[k]) fields[k] = i.message; }
    return apiError(400, "VALIDATION_ERROR", p.error.issues[0]?.message ?? "Please fix the highlighted fields.", fields);
  }
  const r = registerPortalUser({ id: p.data.id, name: p.data.name, email: p.data.email, password: p.data.password, role: p.data.role, businessName: getRegisteredUserById(user.id)?.businessName ?? "" });
  if (!r.ok) return apiError(409, "CONFLICT", r.message, { email: "Already registered." });
  return NextResponse.json({ user: r.user, approval: "pending" }, { status: 201 });
}
