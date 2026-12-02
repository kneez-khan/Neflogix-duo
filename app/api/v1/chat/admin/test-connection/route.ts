import { NextRequest } from "next/server";
import { testGeminiConnection } from "@/lib/server/gemini";
import { apiError, apiOk, requireAuth, requireRole } from "@/lib/server/security";

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;
  const denied = requireRole(auth.user, ["admin"]);
  if (denied) return denied;

  let model: string | undefined;
  try {
    const body = await req.json();
    if (typeof body?.model === "string" && body.model.trim()) model = body.model.trim();
  } catch {
    /* optional */
  }

  const res = await testGeminiConnection(model);
  if (!res.ok) return apiError(502, "GEMINI_CONNECTION_FAILED", res.error || "Gemini connectivity test failed.");
  return apiOk(res);
}
