import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ChatConversation,
  ChatMessage,
  GeminiAdminSettingsPublic,
  UsageAnalyticsSummary,
} from "@/lib/chat/types";
import { decryptSecret, encryptSecret, maskApiKey, resolveWritableDataDir } from "./security";

const DATA_DIR = resolveWritableDataDir();
const DB_PATH = path.join(DATA_DIR, "portal-chat.db");

let _db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (_db) return _db;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  initSchema(db);
  seedDefaults(db);
  _db = db;
  return db;
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_conv_user ON chat_conversations(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('user','assistant')),
      content TEXT NOT NULL,
      model TEXT,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      latency_ms INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_msg_conv ON chat_messages(conversation_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      conversation_id TEXT,
      model TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error_code TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_usage_user ON ai_usage_logs(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS ai_admin_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      gemini_api_key_enc TEXT,
      gemini_api_key_hint TEXT,
      model TEXT NOT NULL,
      temperature REAL NOT NULL,
      max_output_tokens INTEGER NOT NULL,
      enabled INTEGER NOT NULL,
      per_user_daily_limit INTEGER NOT NULL,
      per_minute_rate_limit INTEGER NOT NULL,
      allow_conversation_delete INTEGER NOT NULL,
      retention_days INTEGER NOT NULL,
      updated_by TEXT,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS ai_error_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      error_code TEXT NOT NULL,
      message TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_err_created ON ai_error_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS portal_users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      business_name TEXT NOT NULL,
      courier_id TEXT,
      status TEXT NOT NULL DEFAULT 'Active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_portal_users_email ON portal_users(email);
  `);
}

function seedDefaults(db: DatabaseSync) {
  const now = new Date().toISOString();
  const defaultModel = process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
  const hasSettings = db.prepare("SELECT id FROM ai_admin_settings WHERE id = 1").get();
  if (!hasSettings) {
    db.prepare(
      `INSERT INTO ai_admin_settings (id, gemini_api_key_enc, gemini_api_key_hint, model, temperature, max_output_tokens, enabled, per_user_daily_limit, per_minute_rate_limit, allow_conversation_delete, retention_days, updated_by, updated_at)
       VALUES (1, NULL, NULL, ?, 0.35, 4096, 1, 150, 25, 1, 90, 'system', ?)`
    ).run(defaultModel, now);
  }
}

function rowToMessage(row: Record<string, unknown>): ChatMessage {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    role: row.role as ChatMessage["role"],
    content: String(row.content),
    model: row.model ? String(row.model) : null,
    promptTokens: row.prompt_tokens !== null && row.prompt_tokens !== undefined ? Number(row.prompt_tokens) : null,
    completionTokens: row.completion_tokens !== null && row.completion_tokens !== undefined ? Number(row.completion_tokens) : null,
    latencyMs: row.latency_ms !== null && row.latency_ms !== undefined ? Number(row.latency_ms) : null,
    createdAt: String(row.created_at),
  };
}

export function cleanupExpiredConversations() {
  const db = getDb();
  const s = getRawAdminSettings();
  const cutoff = new Date(Date.now() - s.retentionDays * 86_400_000).toISOString();
  db.prepare("DELETE FROM chat_conversations WHERE updated_at < ?").run(cutoff);
}

export function listConversations(userId: string, page = 1, limit = 20): { items: ChatConversation[]; total: number; page: number; limit: number } {
  const db = getDb();
  cleanupExpiredConversations();
  const p = Math.max(1, page);
  const l = Math.min(50, Math.max(1, limit));
  const offset = (p - 1) * l;

  const totalRow = db.prepare("SELECT COUNT(*) as cnt FROM chat_conversations WHERE user_id = ?").get(userId) as { cnt: number };
  const rows = db
    .prepare(
      `SELECT c.*,
              (SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.id) as message_count,
              (SELECT content FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_preview
       FROM chat_conversations c
       WHERE c.user_id = ?
       ORDER BY c.updated_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(userId, l, offset) as Record<string, unknown>[];

  return {
    items: rows.map(r => ({
      id: String(r.id),
      userId: String(r.user_id),
      title: String(r.title),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      messageCount: Number(r.message_count ?? 0),
      lastMessagePreview: r.last_preview ? String(r.last_preview).slice(0, 90) : "",
    })),
    total: totalRow.cnt,
    page: p,
    limit: l,
  };
}

export function getConversationById(conversationId: string, userId: string): ChatConversation | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM chat_conversations WHERE id = ? AND user_id = ?")
    .get(conversationId, userId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function createConversation(userId: string, title?: string): ChatConversation {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `conv_${crypto.randomBytes(6).toString("hex")}`;
  const cleanTitle = (title?.trim() || "Portal Chat").slice(0, 120);
  db.prepare(`INSERT INTO chat_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(
    id,
    userId,
    cleanTitle,
    now,
    now
  );
  return { id, userId, title: cleanTitle, createdAt: now, updatedAt: now, messageCount: 0 };
}

export function renameConversation(conversationId: string, userId: string, title: string): ChatConversation | null {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare("UPDATE chat_conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?")
    .run(title.slice(0, 120), now, conversationId, userId);
  if (res.changes === 0) return null;
  return getConversationById(conversationId, userId);
}

export function deleteConversation(conversationId: string, userId: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM chat_conversations WHERE id = ? AND user_id = ?").run(conversationId, userId);
  return res.changes > 0;
}

export function listMessages(conversationId: string, page = 1, limit = 50): { items: ChatMessage[]; total: number; page: number; limit: number } {
  const db = getDb();
  const p = Math.max(1, page);
  const l = Math.min(100, Math.max(1, limit));
  const totalRow = db.prepare("SELECT COUNT(*) as cnt FROM chat_messages WHERE conversation_id = ?").get(conversationId) as { cnt: number };
  const offset = Math.max(0, totalRow.cnt - p * l);
  const effectiveLimit = p * l > totalRow.cnt ? totalRow.cnt - (p - 1) * l : l;
  if (effectiveLimit <= 0) return { items: [], total: totalRow.cnt, page: p, limit: l };
  const rows = db
    .prepare("SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT ? OFFSET ?")
    .all(conversationId, effectiveLimit, offset) as Record<string, unknown>[];
  return { items: rows.map(rowToMessage), total: totalRow.cnt, page: p, limit: l };
}

export function getRecentMessages(conversationId: string, limit = 14): ChatMessage[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?")
    .all(conversationId, limit) as Record<string, unknown>[];
  return rows.reverse().map(rowToMessage);
}

export function saveMessage(input: {
  conversationId: string;
  role: ChatMessage["role"];
  content: string;
  model?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  latencyMs?: number | null;
}): ChatMessage {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `msg_${crypto.randomBytes(6).toString("hex")}`;
  db.prepare(
    `INSERT INTO chat_messages (id, conversation_id, role, content, model, prompt_tokens, completion_tokens, latency_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.conversationId,
    input.role,
    input.content,
    input.model ?? null,
    input.promptTokens ?? null,
    input.completionTokens ?? null,
    input.latencyMs ?? null,
    now
  );
  db.prepare("UPDATE chat_conversations SET updated_at = ? WHERE id = ?").run(now, input.conversationId);
  return {
    id,
    conversationId: input.conversationId,
    role: input.role,
    content: input.content,
    model: input.model ?? null,
    promptTokens: input.promptTokens ?? null,
    completionTokens: input.completionTokens ?? null,
    latencyMs: input.latencyMs ?? null,
    createdAt: now,
  };
}

export function deleteMessageAndAfter(conversationId: string, messageId: string): boolean {
  const db = getDb();
  const target = db
    .prepare("SELECT created_at FROM chat_messages WHERE id = ? AND conversation_id = ?")
    .get(messageId, conversationId) as { created_at: string } | undefined;
  if (!target) return false;
  db.prepare("DELETE FROM chat_messages WHERE conversation_id = ? AND created_at >= ?").run(conversationId, target.created_at);
  return true;
}

export function logAiUsage(input: {
  userId: string;
  conversationId?: string | null;
  model: string;
  endpoint: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  status: "success" | "error" | "aborted" | "rate_limited";
  errorCode?: string | null;
}) {
  const db = getDb();
  const id = `use_${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO ai_usage_logs (id, user_id, conversation_id, model, endpoint, prompt_tokens, completion_tokens, total_tokens, latency_ms, status, error_code, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.userId,
    input.conversationId ?? null,
    input.model,
    input.endpoint,
    input.promptTokens,
    input.completionTokens,
    input.promptTokens + input.completionTokens,
    input.latencyMs,
    input.status,
    input.errorCode ?? null,
    now
  );
}

export function logAiError(input: { userId: string; endpoint: string; errorCode: string; message: string; details?: string }) {
  const db = getDb();
  const id = `err_${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO ai_error_logs (id, user_id, endpoint, error_code, message, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, input.userId, input.endpoint, input.errorCode, input.message.slice(0, 500), input.details?.slice(0, 1000) ?? null, now);
}

export function getUserDailyRequestCount(userId: string): number {
  const db = getDb();
  const dayStart = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
  const row = db
    .prepare("SELECT COUNT(*) as cnt FROM ai_usage_logs WHERE user_id = ? AND created_at >= ? AND status IN ('success','error')")
    .get(userId, dayStart) as { cnt: number };
  return row.cnt;
}

interface RawAdminSettings {
  apiKeyEnc: string | null;
  apiKeyHint: string | null;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  enabled: boolean;
  perUserDailyLimit: number;
  perMinuteRateLimit: number;
  allowConversationDelete: boolean;
  retentionDays: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

function getRawAdminSettings(): RawAdminSettings {
  const db = getDb();
  const row = db.prepare("SELECT * FROM ai_admin_settings WHERE id = 1").get() as Record<string, unknown>;
  return {
    apiKeyEnc: row.gemini_api_key_enc ? String(row.gemini_api_key_enc) : null,
    apiKeyHint: row.gemini_api_key_hint ? String(row.gemini_api_key_hint) : null,
    model: String(row.model),
    temperature: Number(row.temperature),
    maxOutputTokens: Number(row.max_output_tokens),
    enabled: Number(row.enabled) === 1,
    perUserDailyLimit: Number(row.per_user_daily_limit),
    perMinuteRateLimit: Number(row.per_minute_rate_limit),
    allowConversationDelete: Number(row.allow_conversation_delete) === 1,
    retentionDays: Number(row.retention_days),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  };
}

export function getResolvedGeminiCredentials(): { apiKey: string | null; source: "admin" | "env" | "none" } & RawAdminSettings {
  const s = getRawAdminSettings();
  const envKey = process.env.GEMINI_API_KEY?.trim() || null;
  const adminKey = s.apiKeyEnc ? decryptSecret(s.apiKeyEnc) : null;
  if (adminKey) return { ...s, apiKey: adminKey, source: "admin" };
  if (envKey) return { ...s, apiKey: envKey, source: "env" };
  return { ...s, apiKey: null, source: "none" };
}

export function getPublicAdminSettings(): GeminiAdminSettingsPublic {
  const s = getRawAdminSettings();
  const envKey = process.env.GEMINI_API_KEY?.trim() || null;
  const hasAdminKey = Boolean(s.apiKeyEnc && decryptSecret(s.apiKeyEnc));
  return {
    hasApiKey: hasAdminKey || Boolean(envKey),
    apiKeyHint: hasAdminKey ? s.apiKeyHint : envKey ? maskApiKey(envKey) : null,
    envKeyConfigured: Boolean(envKey),
    model: s.model,
    temperature: s.temperature,
    maxOutputTokens: s.maxOutputTokens,
    enabled: s.enabled,
    perUserDailyLimit: s.perUserDailyLimit,
    perMinuteRateLimit: s.perMinuteRateLimit,
    allowConversationDelete: s.allowConversationDelete,
    retentionDays: s.retentionDays,
    updatedBy: s.updatedBy,
    updatedAt: s.updatedAt,
  };
}

export function updateAdminSettings(
  patch: {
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
  },
  updatedBy: string
): GeminiAdminSettingsPublic {
  const db = getDb();
  const cur = getRawAdminSettings();
  const now = new Date().toISOString();

  let apiKeyEnc = cur.apiKeyEnc;
  let apiKeyHint = cur.apiKeyHint;
  if (patch.clearApiKey) {
    apiKeyEnc = null;
    apiKeyHint = null;
  } else if (patch.geminiApiKey && patch.geminiApiKey.trim().length > 0) {
    apiKeyEnc = encryptSecret(patch.geminiApiKey.trim());
    apiKeyHint = maskApiKey(patch.geminiApiKey.trim());
  }

  db.prepare(
    `UPDATE ai_admin_settings
     SET gemini_api_key_enc = ?, gemini_api_key_hint = ?, model = ?, temperature = ?, max_output_tokens = ?,
         enabled = ?, per_user_daily_limit = ?, per_minute_rate_limit = ?, allow_conversation_delete = ?,
         retention_days = ?, updated_by = ?, updated_at = ?
     WHERE id = 1`
  ).run(
    apiKeyEnc,
    apiKeyHint,
    patch.model ?? cur.model,
    patch.temperature ?? cur.temperature,
    patch.maxOutputTokens ?? cur.maxOutputTokens,
    (patch.enabled ?? cur.enabled) ? 1 : 0,
    patch.perUserDailyLimit ?? cur.perUserDailyLimit,
    patch.perMinuteRateLimit ?? cur.perMinuteRateLimit,
    (patch.allowConversationDelete ?? cur.allowConversationDelete) ? 1 : 0,
    patch.retentionDays ?? cur.retentionDays,
    updatedBy,
    now
  );

  return getPublicAdminSettings();
}

export function getUsageAnalyticsSummary(): UsageAnalyticsSummary {
  const db = getDb();
  const dayStart = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
  const totals = db
    .prepare(
      `SELECT COUNT(*) as total_requests,
              COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
              COALESCE(SUM(completion_tokens), 0) as completion_tokens,
              COALESCE(AVG(NULLIF(latency_ms, 0)), 0) as avg_latency,
              SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as error_count
       FROM ai_usage_logs`
    )
    .get() as Record<string, number>;

  const todayRow = db.prepare("SELECT COUNT(*) as cnt FROM ai_usage_logs WHERE created_at >= ?").get(dayStart) as { cnt: number };

  const byUserRows = db
    .prepare(
      `SELECT user_id, COUNT(*) as requests, COALESCE(SUM(total_tokens), 0) as total_tokens
       FROM ai_usage_logs GROUP BY user_id ORDER BY requests DESC LIMIT 10`
    )
    .all() as { user_id: string; requests: number; total_tokens: number }[];

  const userNames: Record<string, string> = {
    u1: "Ahmed Raza",
    u2: "Nadia Farooq",
    u3: "Tariq Mehmood",
    u4: "Sara Hussain",
    u6: "Kashif Ali",
    u7: "Waqas Javed",
  };

  const byModelRows = db
    .prepare(`SELECT model, COUNT(*) as requests, COALESCE(SUM(total_tokens), 0) as total_tokens FROM ai_usage_logs GROUP BY model ORDER BY requests DESC`)
    .all() as { model: string; requests: number; total_tokens: number }[];

  const errorRows = db.prepare("SELECT * FROM ai_error_logs ORDER BY created_at DESC LIMIT 20").all() as Record<string, unknown>[];

  return {
    totalRequests: Number(totals.total_requests ?? 0),
    requestsToday: Number(todayRow.cnt ?? 0),
    totalPromptTokens: Number(totals.prompt_tokens ?? 0),
    totalCompletionTokens: Number(totals.completion_tokens ?? 0),
    avgLatencyMs: Math.round(Number(totals.avg_latency ?? 0)),
    errorCount: Number(totals.error_count ?? 0),
    byUser: byUserRows.map(r => ({
      userId: r.user_id,
      userName: userNames[r.user_id] ?? r.user_id,
      requests: Number(r.requests),
      totalTokens: Number(r.total_tokens),
    })),
    byModel: byModelRows.map(r => ({
      model: r.model,
      requests: Number(r.requests),
      totalTokens: Number(r.total_tokens),
    })),
    recentErrors: errorRows.map(e => ({
      id: String(e.id),
      userId: String(e.user_id),
      endpoint: String(e.endpoint),
      errorCode: String(e.error_code),
      message: String(e.message),
      createdAt: String(e.created_at),
    })),
  };
}

// ---------------- Registered Portal Users (Sign Up / Sign In) ----------------
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expBuf = Buffer.from(expected, "hex");
  return actual.length === expBuf.length && crypto.timingSafeEqual(actual, expBuf);
}

export interface StoredPortalUser {
  id: string;
  name: string;
  email: string;
  role: "admin" | "finance" | "ops" | "viewer" | "warehouse" | "courier";
  businessName: string;
  courierId?: string;
  status: "Active" | "Invited" | "Deactivated";
}

const SEED_DEMO_EMAILS = new Set([
  "admin@demo.pk",
  "finance@demo.pk",
  "ops@demo.pk",
  "viewer@demo.pk",
  "faisal@demo.pk",
  "warehouse@demo.pk",
  "courier@demo.pk",
]);

/** Demo workspace name. Self sign-ups can never claim it (or any name already in use). */
export const DEMO_BUSINESS_NAMES = ["zarqa living", "zarqa living (demo)"];
export function isBusinessNameTaken(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (DEMO_BUSINESS_NAMES.includes(n)) return true;
  return !!getDb().prepare("SELECT 1 FROM portal_users WHERE lower(business_name) = ? LIMIT 1").get(n);
}
/** Tenant key for a user: demo users share biz_01; each self-created workspace gets its own id. */
export function businessKeyForUser(userId: string): string {
  const reg = getRegisteredUserById(userId);
  if (!reg) return "biz_01";
  const n = (reg.businessName || "").trim().toLowerCase();
  if (!n || DEMO_BUSINESS_NAMES.includes(n)) return "biz_01";
  return "biz_" + crypto.createHash("sha256").update(n).digest("hex").slice(0, 16);
}

export function registerPortalUser(input: {
  id?: string;
  name: string;
  email: string;
  password: string;
  role: StoredPortalUser["role"];
  businessName: string;
  status?: "Active" | "Invited";
}): { ok: true; user: StoredPortalUser } | { ok: false; code: "CONFLICT"; message: string } {
  const db = getDb();
  const emailLower = input.email.trim().toLowerCase();
  const existing = db.prepare("SELECT id FROM portal_users WHERE email = ?").get(emailLower);
  if (existing || SEED_DEMO_EMAILS.has(emailLower)) {
    return { ok: false, code: "CONFLICT", message: "An account with this email already exists." };
  }

  const now = new Date().toISOString();
  const id = input.id?.trim() || `usr_${crypto.randomBytes(5).toString("hex")}`;
  const passwordHash = hashPassword(input.password);
  const initialStatus: "Active" | "Invited" = input.status ?? "Invited";
  db.prepare(
    `INSERT INTO portal_users (id, name, email, password_hash, role, business_name, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, input.name.trim(), emailLower, passwordHash, input.role, input.businessName.trim() || "Zarqa Living", initialStatus, now, now);

  return {
    ok: true,
    user: {
      id,
      name: input.name.trim(),
      email: emailLower,
      role: input.role,
      businessName: input.businessName.trim() || "Zarqa Living",
      status: initialStatus,
    },
  };
}

/** Activate a pending team member after approval by an Admin of the same business. */
export function approvePortalUser(userId: string, businessName: string): StoredPortalUser | null {
  const db = getDb();
  const row = db.prepare(
    "SELECT id, name, email, role, business_name, courier_id, status FROM portal_users WHERE id = ? AND lower(business_name) = lower(?)"
  ).get(userId, businessName.trim()) as Record<string, unknown> | undefined;
  if (!row || row.status !== "Invited") return null;

  const now = new Date().toISOString();
  db.prepare("UPDATE portal_users SET status = 'Active', updated_at = ? WHERE id = ?").run(now, userId);
  return {
    id: String(row.id), name: String(row.name), email: String(row.email),
    role: row.role as StoredPortalUser["role"], businessName: String(row.business_name),
    courierId: row.courier_id ? String(row.courier_id) : undefined, status: "Active",
  };
}

export function getRegisteredUserById(userId: string): StoredPortalUser | null {
  const db = getDb();
  const row = db
    .prepare("SELECT id, name, email, role, business_name, courier_id, status FROM portal_users WHERE id = ? AND status = 'Active'")
    .get(userId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    role: row.role as StoredPortalUser["role"],
    businessName: String(row.business_name),
    courierId: row.courier_id ? String(row.courier_id) : undefined,
    status: row.status as StoredPortalUser["status"],
  };
}

export function upsertExternalPortalUser(input: {
  id: string;
  name: string;
  email: string;
  role: StoredPortalUser["role"];
  businessName: string;
}) {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = db.prepare("SELECT id FROM portal_users WHERE id = ?").get(input.id);
  if (existing) {
    db.prepare("UPDATE portal_users SET name = ?, role = ?, business_name = ?, updated_at = ? WHERE id = ?").run(
      input.name,
      input.role,
      input.businessName,
      now,
      input.id
    );
    return;
  }
  db.prepare(
    `INSERT OR IGNORE INTO portal_users (id, name, email, password_hash, role, business_name, status, created_at, updated_at)
     VALUES (?, ?, ?, 'supabase_managed', ?, ?, 'Active', ?, ?)`
  ).run(input.id, input.name, input.email.toLowerCase(), input.role, input.businessName, now, now);
}

export function verifyPortalUserLogin(email: string, password: string): StoredPortalUser | null {
  const db = getDb();
  const emailLower = email.trim().toLowerCase();
  const row = db
    .prepare("SELECT id, name, email, password_hash, role, business_name, courier_id, status FROM portal_users WHERE email = ?")
    .get(emailLower) as Record<string, unknown> | undefined;
  if (!row || row.status !== "Active") return null;
  if (!verifyPasswordHash(password, String(row.password_hash))) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    role: row.role as StoredPortalUser["role"],
    businessName: String(row.business_name),
    courierId: row.courier_id ? String(row.courier_id) : undefined,
    status: "Active",
  };
}

export function updatePortalUserPassword(userId: string, currentPassword: string, newPassword: string): boolean {
  const db = getDb();
  const row = db
    .prepare("SELECT password_hash FROM portal_users WHERE id = ? AND status = 'Active'")
    .get(userId) as { password_hash: string } | undefined;
  if (!row) return false;
  if (!verifyPasswordHash(currentPassword, row.password_hash)) return false;
  const nextHash = hashPassword(newPassword);
  db.prepare("UPDATE portal_users SET password_hash = ?, updated_at = ? WHERE id = ?").run(
    nextHash,
    new Date().toISOString(),
    userId
  );
  return true;
}
