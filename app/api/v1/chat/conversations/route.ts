import { NextRequest } from "next/server";
import { createConversation, listConversations } from "@/lib/server/db";
import { apiError, apiOk, requireAuth } from "@/lib/server/security";
import { checkRequestSize, CreateConversationSchema } from "@/lib/server/validation";

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;

  const page = Number(req.nextUrl.searchParams.get("page") || "1");
  const limit = Number(req.nextUrl.searchParams.get("limit") || "20");
  return apiOk(listConversations(auth.user.id, Number.isFinite(page) ? page : 1, Number.isFinite(limit) ? limit : 20));
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;

  const raw = await req.text();
  if (!checkRequestSize(raw, 16 * 1024)) return apiError(413, "PAYLOAD_TOO_LARGE", "Payload too large.");
  let json: unknown = {};
  if (raw.trim()) {
    try {
      json = JSON.parse(raw);
    } catch {
      return apiError(400, "INVALID_JSON", "Request body must be valid JSON.");
    }
  }
  const parsed = CreateConversationSchema.safeParse(json);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid conversation payload.");
  }

  const conv = createConversation(auth.user.id, parsed.data.title);
  return apiOk({ conversation: conv }, 201);
}
