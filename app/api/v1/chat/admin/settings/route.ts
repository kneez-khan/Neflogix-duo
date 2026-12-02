import { NextRequest } from "next/server";
import { getPublicAdminSettings, updateAdminSettings } from "@/lib/server/db";
import { apiError, apiOk, requireAuth, requireRole } from "@/lib/server/security";
import { checkRequestSize, UpdateAdminSettingsSchema } from "@/lib/server/validation";

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;
  const denied = requireRole(auth.user, ["admin"]);
  if (denied) return denied;

  return apiOk({ settings: getPublicAdminSettings() });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;
  const denied = requireRole(auth.user, ["admin"]);
  if (denied) return denied;

  const raw = await req.text();
  if (!checkRequestSize(raw, 16 * 1024)) return apiError(413, "PAYLOAD_TOO_LARGE", "Settings payload too large.");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return apiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  const parsed = UpdateAdminSettingsSchema.safeParse(json);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid admin settings.");
  }

  const updated = updateAdminSettings(parsed.data, auth.user.name);
  return apiOk({ settings: updated });
}
