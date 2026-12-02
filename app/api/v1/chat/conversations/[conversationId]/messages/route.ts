import { NextRequest } from "next/server";
import { getConversationById, listMessages } from "@/lib/server/db";
import { apiError, apiOk, requireAuth } from "@/lib/server/security";

export async function GET(req: NextRequest, ctx: { params: Promise<{ conversationId: string }> }) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;
  const { conversationId } = await ctx.params;

  const conv = getConversationById(conversationId, auth.user.id);
  if (!conv) return apiError(404, "NOT_FOUND", "Conversation not found.");

  const page = Number(req.nextUrl.searchParams.get("page") || "1");
  const limit = Number(req.nextUrl.searchParams.get("limit") || "50");
  return apiOk(listMessages(conversationId, Number.isFinite(page) ? page : 1, Number.isFinite(limit) ? limit : 50));
}
