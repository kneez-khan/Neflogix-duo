import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { DEMO_PASSWORD } from "@/lib/mock/data";
import { upsertExternalPortalUser, verifyPortalUserLogin } from "@/lib/server/db";
import { apiError, issueSignedToken, SERVER_USERS } from "@/lib/server/security";
import { checkRequestSize } from "@/lib/server/validation";
import { approvalOf, platformAudit, SUPER_ADMIN_ID, superAdminConfig } from "@/lib/server/approvals";
import crypto from "node:crypto";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Role } from "@/lib/types";

const LoginSchema = z.object({
  email: z.string().trim().email("Enter a valid email."),
  password: z.string().min(1, "Password is required.").max(72),
  remember: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!checkRequestSize(raw, 16 * 1024)) {
    return apiError(413, "PAYLOAD_TOO_LARGE", "Request body too large.");
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return apiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  const parsed = LoginSchema.safeParse(json);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid credentials.");
  }

  const { email, password, remember } = parsed.data;
  let sessionUser: {
    id: string;
    name: string;
    email: string;
    role: Role;
    courierId?: string;
    businessId: string;
    businessName: string;
  } | null = null;

  // 1. Try Supabase Auth when configured
  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.toLowerCase(),
        password,
      });
      if (!error && data.user) {
        const appMeta = (data.user.app_metadata ?? {}) as Record<string, string>;
        const userMeta = (data.user.user_metadata ?? {}) as Record<string, string>;
        const role = (["admin", "finance", "ops", "viewer", "warehouse", "courier"].includes(appMeta.role)
          ? appMeta.role
          : "admin") as Role;
        sessionUser = {
          id: data.user.id,
          name: userMeta.name || email.split("@")[0],
          email: data.user.email || email.toLowerCase(),
          role,
          businessId: appMeta.business_id || "biz_01",
          businessName: "Zarqa Living",
        };
        upsertExternalPortalUser({
          id: sessionUser.id,
          name: sessionUser.name,
          email: sessionUser.email,
          role: sessionUser.role as Exclude<Role, "superadmin">, // Supabase roles never include superadmin (filtered above)
          businessName: sessionUser.businessName,
        });
      }
    }
  }

  // 2. Fallback to local SQLite registered users
  if (!sessionUser) {
    const regUser = verifyPortalUserLogin(email, password);
    if (regUser) {
      sessionUser = {
        id: regUser.id,
        name: regUser.name,
        email: regUser.email,
        role: regUser.role,
        courierId: regUser.courierId,
        businessId: "biz_01",
        businessName: regUser.businessName,
      };
    }
  }

  // 3. Fallback to seeded demo accounts
  if (!sessionUser) {
    const demoUser = SERVER_USERS.find(
      u => u.email.toLowerCase() === email.toLowerCase() && u.status === "Active"
    );
    if (demoUser && password === DEMO_PASSWORD) {
      sessionUser = {
        id: demoUser.id,
        name: demoUser.name,
        email: demoUser.email,
        role: demoUser.role,
        courierId: demoUser.courierId,
        businessId: "biz_01",
        businessName: "Zarqa Living (Demo)",
      };
    }
  }

  // 4. The single platform Super Admin. Its email is reserved: only the configured password signs in.
  const sa = superAdminConfig();
  if (sa && email.toLowerCase() === sa.email) {
    const a = crypto.createHash("sha256").update(password).digest(), b = crypto.createHash("sha256").update(sa.password).digest();
    sessionUser = crypto.timingSafeEqual(a, b)
      ? { id: SUPER_ADMIN_ID, name: "Platform Super Admin", email: sa.email, role: "superadmin" as Role, courierId: undefined, businessId: "platform", businessName: "MarginX Platform" }
      : null;
    platformAudit(sa.email, sessionUser ? "Super Admin signed in" : "Failed Super Admin sign-in", "Platform", "", (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null);
  }

  if (!sessionUser) {
    return apiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
  }
  const approval = approvalOf(sessionUser.id);

  const ttlMs = remember ? 8 * 3600_000 : 2 * 3600_000;
  const { token, expiresAt } = issueSignedToken(sessionUser.id, ttlMs);

  const res = NextResponse.json({
    token,
    expiresAt,
    user: {
      id: sessionUser.id,
      name: sessionUser.name,
      email: sessionUser.email,
      role: sessionUser.role,
      courierId: sessionUser.courierId,
    },
    business: { id: sessionUser.businessId, name: approval.businessName ?? sessionUser.businessName, approval: approval.status, approvalReason: approval.reason },
  });

  res.cookies.set("mlg_session", token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(ttlMs / 1000),
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}
