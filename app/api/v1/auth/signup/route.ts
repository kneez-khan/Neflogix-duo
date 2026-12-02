import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isBusinessNameTaken, registerPortalUser } from "@/lib/server/db";
import { requestApproval, superAdminEmail } from "@/lib/server/approvals";
import { apiError, issueSignedToken } from "@/lib/server/security";
import { checkRequestSize } from "@/lib/server/validation";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase/server";

const SignupSchema = z.object({
  id: z.string().min(2).max(64).optional(),
  name: z.string().trim().min(2, "Full name is required.").max(80),
  email: z.string().trim().email("Enter a valid work email.").max(120),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(72)
    .regex(/[A-Z]/, "Password must include an uppercase letter.")
    .regex(/[a-z]/, "Password must include a lowercase letter.")
    .regex(/[0-9]/, "Password must include a number."),
  role: z.enum(["admin", "finance", "ops", "viewer"]).default("admin"),
  businessName: z.string().trim().max(100).optional(),
  remember: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  // Self sign-up creates a NEW workspace with the person as its Admin. It can never join an existing
  // workspace or pick a role there; existing teams add members via POST /api/v1/users (Admin only).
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

  const parsed = SignupSchema.safeParse(json);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const k = String(issue.path[0] ?? "");
      if (k && !fields[k]) fields[k] = issue.message;
    }
    return apiError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Please fix the highlighted fields.", fields);
  }

  const { name, email, password, remember } = parsed.data;
  const role = "admin" as const;
  const businessName = (parsed.data.businessName ?? "").trim();
  if (businessName.length < 2) return apiError(400, "VALIDATION_ERROR", "Enter your business or store name.", { businessName: "Required (2+ characters)." });
  if (email.trim().toLowerCase() === superAdminEmail()) return apiError(409, "CONFLICT", "An account with this email already exists.", { email: "This email is already registered." });
  if (isBusinessNameTaken(businessName)) return apiError(409, "CONFLICT", "A workspace with this business name already exists. Ask its Admin to add you, or use a different name.", { businessName: "Already in use." });
  let userId = parsed.data.id;
  let businessId = "biz_01";

  // 1. If Supabase is configured, create the user in Supabase Auth + businesses + memberships
  if (isSupabaseConfigured()) {
    const admin = createSupabaseAdminClient();
    const supabase = await createSupabaseServerClient();

    if (admin) {
      const { data: biz, error: bizErr } = await admin
        .from("businesses")
        .insert({ name: businessName })
        .select("id")
        .single();
      if (!bizErr && biz?.id) businessId = String(biz.id);

      const { data: authRes, error: authErr } = await admin.auth.admin.createUser({
        email: email.toLowerCase(),
        password,
        email_confirm: true,
        app_metadata: { role, business_id: businessId },
        user_metadata: { name },
      });

      if (authErr) {
        const isDup = /already|exists|registered/i.test(authErr.message);
        return apiError(
          isDup ? 409 : 400,
          isDup ? "CONFLICT" : "SUPABASE_SIGNUP_ERROR",
          isDup ? "An account with this email already exists." : authErr.message,
          isDup ? { email: "This email is already registered." } : undefined
        );
      }

      if (authRes.user) {
        userId = authRes.user.id;
        await admin.from("memberships").insert({
          business_id: businessId,
          user_id: userId,
          name,
          email: email.toLowerCase(),
          role,
          status: "Active",
        });
        if (supabase) {
          await supabase.auth.signInWithPassword({ email: email.toLowerCase(), password });
        }
      }
    } else if (supabase) {
      const { data: authRes, error: authErr } = await supabase.auth.signUp({
        email: email.toLowerCase(),
        password,
        options: { data: { name } },
      });
      if (authErr) {
        return apiError(400, "SUPABASE_SIGNUP_ERROR", authErr.message);
      }
      if (authRes.user) userId = authRes.user.id;
    }
  }

  // 2. Also persist in local SQLite portal_users for fast local/hybrid lookup
  const created = registerPortalUser({
    id: userId,
    name,
    email,
    password,
    role,
    businessName,
    status: "Active",
  });

  if (!created.ok && !isSupabaseConfigured()) {
    return apiError(409, created.code, created.message, { email: "This email is already registered." });
  }

  const finalUserId = created.ok ? created.user.id : userId || `usr_${Date.now().toString(36)}`;
  // New workspaces wait for the platform Super Admin before getting any rights.
  if (created.ok) requestApproval(finalUserId, name, email, businessName);
  const ttlMs = remember ? 8 * 3600_000 : 2 * 3600_000;
  const { token, expiresAt } = issueSignedToken(finalUserId, ttlMs);

  const res = NextResponse.json(
    {
      token,
      expiresAt,
      user: { id: finalUserId, name, email: email.toLowerCase(), role },
      business: { id: businessId, name: businessName, approval: created.ok ? "pending" : "approved", approvalReason: null },
    },
    { status: 201 }
  );

  res.cookies.set("mlg_session", token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(ttlMs / 1000),
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}
