import { NextRequest } from "next/server";
import { z } from "zod";
import { updatePortalUserPassword } from "@/lib/server/db";
import { apiError, apiOk, requireAuth } from "@/lib/server/security";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const PasswordSchema = z.object({
  current: z.string().min(1),
  next: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(72)
    .regex(/[A-Z]/, "Password must include an uppercase letter.")
    .regex(/[a-z]/, "Password must include a lowercase letter.")
    .regex(/[0-9]/, "Password must include a number."),
});

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return apiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = PasswordSchema.safeParse(json);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid password.");
  }

  let updatedSupabase = false;
  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    const { data } = (await supabase?.auth.getClaims()) ?? {};
    if (data?.claims?.sub) {
      const { error } = await supabase!.auth.updateUser({ password: parsed.data.next });
      if (error) return apiError(400, "SUPABASE_PASSWORD_ERROR", error.message);
      updatedSupabase = true;
    }
  }

  const okLocal = updatePortalUserPassword(auth.user.id, parsed.data.current, parsed.data.next);
  if (!okLocal && !updatedSupabase) {
    return apiError(400, "INVALID_PASSWORD", "Current password is incorrect or account is a fixed demo account.");
  }
  return apiOk({ updated: true });
}
