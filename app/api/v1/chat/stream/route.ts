import { NextRequest } from "next/server";
import type { PortalContextPayload } from "@/lib/chat/types";
import {
  createConversation,
  deleteMessageAndAfter,
  getConversationById,
  getRecentMessages,
  getResolvedGeminiCredentials,
  getUserDailyRequestCount,
  logAiError,
  logAiUsage,
  saveMessage,
} from "@/lib/server/db";
import { mapGeminiError, streamPortalChat } from "@/lib/server/gemini";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { apiError, requireAuth } from "@/lib/server/security";
import { ChatStreamRequestSchema, checkRequestSize } from "@/lib/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;
  const user = auth.user;

  const settings = getResolvedGeminiCredentials();
  if (!settings.enabled) {
    return apiError(503, "CHATBOT_DISABLED", "MarginX AI Assistant is currently disabled by an Administrator.");
  }

  const rl = checkRateLimit(user.id, settings.perMinuteRateLimit);
  if (!rl.allowed) {
    logAiUsage({
      userId: user.id,
      model: settings.model,
      endpoint: "/chat/stream",
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: 0,
      status: "rate_limited",
      errorCode: "RATE_LIMITED",
    });
    return apiError(
      429,
      "RATE_LIMITED",
      `Rate limit exceeded (${settings.perMinuteRateLimit} requests/min). Please wait ${rl.retryAfterSeconds}s.`,
      undefined,
      { "Retry-After": String(rl.retryAfterSeconds) }
    );
  }

  const dailyCount = getUserDailyRequestCount(user.id);
  if (dailyCount >= settings.perUserDailyLimit) {
    return apiError(429, "DAILY_LIMIT_EXCEEDED", `Daily AI usage limit (${settings.perUserDailyLimit} requests/day) reached.`);
  }

  const raw = await req.text();
  if (!checkRequestSize(raw)) {
    return apiError(413, "PAYLOAD_TOO_LARGE", "Request payload exceeds 256 KB limit.");
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return apiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  const parsed = ChatStreamRequestSchema.safeParse(json);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid chat request.");
  }

  const { conversationId, message, regenerateMessageId, portalContext } = parsed.data;
  let conv = conversationId ? getConversationById(conversationId, user.id) : null;
  if (conversationId && !conv) {
    return apiError(404, "NOT_FOUND", "Conversation not found.");
  }
  if (!conv) {
    const autoTitle = message.replace(/\s+/g, " ").slice(0, 64) + (message.length > 64 ? "…" : "");
    conv = createConversation(user.id, autoTitle);
  }

  if (regenerateMessageId) {
    deleteMessageAndAfter(conv.id, regenerateMessageId);
  }

  const history = getRecentMessages(conv.id, 14);
  if (!regenerateMessageId) {
    saveMessage({ conversationId: conv.id, role: "user", content: message });
  }

  const activeConv = conv;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          /* closed */
        }
      };

      const abortController = new AbortController();
      const onClientAbort = () => abortController.abort();
      req.signal.addEventListener("abort", onClientAbort);

      send("meta", { conversationId: activeConv.id, title: activeConv.title });

      try {
        const result = await streamPortalChat({
          user,
          history,
          userMessage: message,
          portalContext: portalContext as PortalContextPayload | undefined,
          signal: abortController.signal,
          onDelta: text => send("delta", { text }),
        });

        if (abortController.signal.aborted) {
          logAiUsage({
            userId: user.id,
            conversationId: activeConv.id,
            model: settings.model,
            endpoint: "/chat/stream",
            promptTokens: result.promptTokens,
            completionTokens: result.completionTokens,
            latencyMs: result.latencyMs,
            status: "aborted",
          });
          if (result.text) {
            const partialMsg = saveMessage({
              conversationId: activeConv.id,
              role: "assistant",
              content: result.text + "\n\n*(Stopped)*",
              model: result.model,
              promptTokens: result.promptTokens,
              completionTokens: result.completionTokens,
              latencyMs: result.latencyMs,
            });
            send("done", { message: partialMsg, aborted: true });
          }
          controller.close();
          return;
        }

        const savedMsg = saveMessage({
          conversationId: activeConv.id,
          role: "assistant",
          content: result.text || "No response generated.",
          model: result.model,
          promptTokens: result.promptTokens,
          completionTokens: result.completionTokens,
          latencyMs: result.latencyMs,
        });

        logAiUsage({
          userId: user.id,
          conversationId: activeConv.id,
          model: result.model,
          endpoint: "/chat/stream",
          promptTokens: result.promptTokens,
          completionTokens: result.completionTokens,
          latencyMs: result.latencyMs,
          status: "success",
        });

        send("done", { message: savedMsg, aborted: false });
        controller.close();
      } catch (err) {
        const mapped = mapGeminiError(err);
        if (mapped.code === "GENERATION_ABORTED") {
          logAiUsage({
            userId: user.id,
            conversationId: activeConv.id,
            model: settings.model,
            endpoint: "/chat/stream",
            promptTokens: 0,
            completionTokens: 0,
            latencyMs: 0,
            status: "aborted",
          });
        } else {
          logAiError({
            userId: user.id,
            endpoint: "/chat/stream",
            errorCode: mapped.code,
            message: mapped.message,
            details: err instanceof Error ? err.message : undefined,
          });
          logAiUsage({
            userId: user.id,
            conversationId: activeConv.id,
            model: settings.model,
            endpoint: "/chat/stream",
            promptTokens: 0,
            completionTokens: 0,
            latencyMs: 0,
            status: "error",
            errorCode: mapped.code,
          });
          send("error", { code: mapped.code, message: mapped.message });
        }
        try {
          controller.close();
        } catch {
          /* ignore */
        }
      } finally {
        req.signal.removeEventListener("abort", onClientAbort);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
