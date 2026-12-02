import { NextRequest } from "next/server";
import {
  deleteConversation,
  getConversationById,
  getPublicAdminSettings,
  listMessages,
  renameConversation,
} from "@/lib/server/db";
import { apiError, apiOk, requireAuth } from "@/lib/server/security";
import { checkRequestSize, UpdateConversationSchema } from "@/lib/server/validation";

export async function GET(req: NextRequest, ctx: { params: Promise<{ conversationId: string }> }) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;
  const { conversationId } = await ctx.params;

  const conv = getConversationById(conversationId, auth.user.id);
  if (!conv) return apiError(404, "NOT_FOUND", "Conversation not found.");

  const page = Number(req.nextUrl.searchParams.get("page") || "1");
  const limit = Number(req.nextUrl.searchParams.get("limit") || "50");
  const msgs = listMessages(conversationId, Number.isFinite(page) ? page : 1, Number.isFinite(limit) ? limit : 50);
  return apiOk({ conversation: conv, ...msgs });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ conversationId: string }> }) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;
  const { conversationId } = await ctx.params;

  const raw = await req.text();
  if (!checkRequestSize(raw, 16 * 1024)) return apiError(413, "PAYLOAD_TOO_LARGE", "Payload too large.");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return apiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = UpdateConversationSchema.safeParse(json);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid title.");
  }

  const updated = renameConversation(conversationId, auth.user.id, parsed.data.title);
  if (!updated) return apiError(404, "NOT_FOUND", "Conversation not found.");
  return apiOk({ conversation: updated });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ conversationId: string }> }) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;
  const { conversationId } = await ctx.params;

  const settings = getPublicAdminSettings();
  if (!settings.allowConversationDelete && auth.user.role !== "admin") {
    return apiError(403, "FORBIDDEN", "Conversation deletion is restricted to Admins.");
  }

  const ok = deleteConversation(conversationId, auth.user.id);
  if (!ok) return apiError(404, "NOT_FOUND", "Conversation not found.");
  return apiOk({ deleted: true });
}
