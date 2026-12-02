import { NextRequest } from "next/server";
import { getPublicAdminSettings } from "@/lib/server/db";
import { listAvailableModels } from "@/lib/server/gemini";
import { apiOk, requireAuth } from "@/lib/server/security";

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;

  const refresh = req.nextUrl.searchParams.get("refresh") === "1";
  const [models, settings] = await Promise.all([
    listAvailableModels(refresh),
    Promise.resolve(getPublicAdminSettings()),
  ]);

  return apiOk({
    models,
    activeModel: settings.model,
    enabled: settings.enabled,
    configured: settings.hasApiKey,
    allowConversationDelete: settings.allowConversationDelete || auth.user.role === "admin",
  });
}
