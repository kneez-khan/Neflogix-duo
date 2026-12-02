"use client";

import type {
  ChatConversation,
  ChatMessage,
  GeminiAdminSettingsPublic,
  GeminiModelOption,
  PortalContextPayload,
  UsageAnalyticsSummary,
} from "./types";

export class ChatApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfter?: number
  ) {
    super(message);
  }
}

function readAuthToken(): string | null {
  try {
    const raw = sessionStorage.getItem("mlg_session") ?? localStorage.getItem("mlg_session");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string; expiresAt?: number };
    if (parsed.token && (!parsed.expiresAt || parsed.expiresAt > Date.now())) {
      return parsed.token;
    }
    return null;
  } catch {
    return null;
  }
}

async function req<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = readAuthToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`/api/v1/chat${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
    credentials: "include",
  });

  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const err = json?.error ?? {};
    const ra = Number(res.headers.get("retry-after") || 0) || undefined;
    throw new ChatApiError(
      res.status,
      err.code || "API_ERROR",
      err.message || `Request failed (${res.status})`,
      ra
    );
  }
  return json as T;
}

export const chatApi = {
  listConversations: (page = 1, limit = 20) =>
    req<{ items: ChatConversation[]; total: number; page: number; limit: number }>(
      "GET",
      `/conversations?page=${page}&limit=${limit}`
    ),

  createConversation: (title?: string) =>
    req<{ conversation: ChatConversation }>("POST", "/conversations", { title }),

  renameConversation: (conversationId: string, title: string) =>
    req<{ conversation: ChatConversation }>("PATCH", `/conversations/${encodeURIComponent(conversationId)}`, { title }),

  deleteConversation: (conversationId: string) =>
    req<{ deleted: boolean }>("DELETE", `/conversations/${encodeURIComponent(conversationId)}`),

  listMessages: (conversationId: string, page = 1, limit = 50) =>
    req<{ items: ChatMessage[]; total: number; page: number; limit: number }>(
      "GET",
      `/conversations/${encodeURIComponent(conversationId)}/messages?page=${page}&limit=${limit}`
    ),

  getModels: (refresh = false) =>
    req<{
      models: GeminiModelOption[];
      activeModel: string;
      enabled: boolean;
      configured: boolean;
      allowConversationDelete: boolean;
    }>("GET", `/models${refresh ? "?refresh=1" : ""}`),

  getAdminSettings: () => req<{ settings: GeminiAdminSettingsPublic }>("GET", "/admin/settings"),

  updateAdminSettings: (patch: {
    geminiApiKey?: string;
    clearApiKey?: boolean;
    model?: string;
    temperature?: number;
    maxOutputTokens?: number;
    enabled?: boolean;
    perUserDailyLimit?: number;
    perMinuteRateLimit?: number;
    allowConversationDelete?: boolean;
    retentionDays?: number;
  }) => req<{ settings: GeminiAdminSettingsPublic }>("PATCH", "/admin/settings", patch),

  testConnection: (model?: string) =>
    req<{ ok: boolean; model: string; latencyMs: number; sample?: string }>("POST", "/admin/test-connection", { model }),

  getAnalytics: () => req<{ analytics: UsageAnalyticsSummary }>("GET", "/admin/analytics"),
};

export interface StreamCallbacks {
  onMeta?: (meta: { conversationId: string; title: string }) => void;
  onDelta?: (text: string) => void;
  onDone?: (payload: { message: ChatMessage; aborted: boolean }) => void;
  onError?: (err: { code: string; message: string }) => void;
}

export async function streamPortalChatRequest(
  input: {
    conversationId?: string;
    message: string;
    regenerateMessageId?: string;
    portalContext?: PortalContextPayload;
  },
  callbacks: StreamCallbacks,
  signal: AbortSignal
): Promise<void> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  const token = readAuthToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch("/api/v1/chat/stream", {
    method: "POST",
    headers,
    body: JSON.stringify(input),
    signal,
    credentials: "include",
  });

  if (!res.ok || !res.body) {
    let msg = `Request failed (${res.status})`;
    let code = "STREAM_ERROR";
    try {
      const j = await res.json();
      msg = j?.error?.message || msg;
      code = j?.error?.code || code;
    } catch {
      /* ignore */
    }
    throw new ChatApiError(res.status, code, msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = (block: string) => {
    const lines = block.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    try {
      const data = JSON.parse(dataLines.join("\n"));
      if (eventName === "meta") callbacks.onMeta?.(data);
      else if (eventName === "delta") callbacks.onDelta?.(data.text ?? "");
      else if (eventName === "done") callbacks.onDone?.(data);
      else if (eventName === "error") callbacks.onError?.(data);
    } catch {
      /* ignore */
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (block.trim()) processBlock(block);
    }
  }
  if (buffer.trim()) processBlock(buffer);
}
