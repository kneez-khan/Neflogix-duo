/**
 * Integration Hub persistence (server-only).
 * SQLite via node:sqlite, matching lib/server/db.ts. Tables mirror the production Postgres
 * migration in supabase/migrations/20261203000000_integrations.sql one-to-one.
 * Every row carries business_id; every query in this module is scoped by it.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

let _db: DatabaseSync | null = null;

export function db(): DatabaseSync {
  if (_db) return _db;
  // Read the location lazily (not at import time) so test setup can always redirect it.
  const DATA_DIR = process.env.INTEGRATIONS_DATA_DIR || path.join(process.cwd(), "data");
  const DB_FILE = process.env.INTEGRATIONS_DB_FILE || path.join(DATA_DIR, "integrations.db");
  if (DB_FILE !== ":memory:" && !fs.existsSync(path.dirname(DB_FILE))) fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const d = new DatabaseSync(DB_FILE);
  if (DB_FILE !== ":memory:") d.exec("PRAGMA journal_mode = WAL;");
  d.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(d);
  _db = d;
  return d;
}
/** Tests only. */
export function resetDbForTests() { _db?.close(); _db = null; }

function migrate(d: DatabaseSync) {
  d.exec(`
  CREATE TABLE IF NOT EXISTS integrations (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL,
    platform TEXT NOT NULL CHECK (platform IN ('shopify','woocommerce','custom')),
    name TEXT NOT NULL, url TEXT NOT NULL, technology TEXT, description TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending','connected','error','disconnected','requires_setup')),
    status_message TEXT, sync_settings TEXT NOT NULL DEFAULT '{}',
    outbound_url TEXT, outbound_events TEXT NOT NULL DEFAULT '[]',
    cursor TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    last_verified_at TEXT, last_sync_at TEXT, last_success_at TEXT, credentials_rotated_at TEXT, disconnected_at TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_int_business ON integrations(business_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_int_live_url ON integrations(business_id, platform, url) WHERE status <> 'disconnected';

  CREATE TABLE IF NOT EXISTS integration_credentials (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, integration_id TEXT NOT NULL REFERENCES integrations(id),
    kind TEXT NOT NULL CHECK (kind IN ('api_key','shopify_token','woo_keys','webhook_secret')),
    key_prefix TEXT, key_hash TEXT, secret_enc TEXT,
    status TEXT NOT NULL CHECK (status IN ('active','revoked')),
    created_at TEXT NOT NULL, created_by TEXT, revoked_at TEXT, revoked_by TEXT, last_used_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_cred_hash ON integration_credentials(key_hash) WHERE key_hash IS NOT NULL;
  CREATE INDEX IF NOT EXISTS ix_cred_int ON integration_credentials(integration_id, kind, status);

  CREATE TABLE IF NOT EXISTS integration_orders (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, integration_id TEXT NOT NULL REFERENCES integrations(id),
    external_order_id TEXT NOT NULL, order_number TEXT NOT NULL, order_date TEXT NOT NULL,
    status TEXT NOT NULL, external_status TEXT, payment_method TEXT, payment_status TEXT, currency TEXT NOT NULL,
    cod_amount REAL NOT NULL, total REAL NOT NULL, subtotal REAL, discount REAL NOT NULL DEFAULT 0, shipping REAL NOT NULL DEFAULT 0,
    customer_name TEXT, customer_phone TEXT, city TEXT, address TEXT, courier TEXT, tracking TEXT,
    items TEXT NOT NULL, content_hash TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    source_updated_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_order_ext ON integration_orders(integration_id, external_order_id);
  CREATE INDEX IF NOT EXISTS ix_order_business ON integration_orders(business_id, updated_at);

  CREATE TABLE IF NOT EXISTS integration_products (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, integration_id TEXT NOT NULL REFERENCES integrations(id),
    external_product_id TEXT NOT NULL, name TEXT NOT NULL, sku TEXT, price REAL, cost_price REAL, status TEXT NOT NULL,
    content_hash TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_product_ext ON integration_products(integration_id, external_product_id);

  CREATE TABLE IF NOT EXISTS integration_sync_jobs (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, integration_id TEXT NOT NULL REFERENCES integrations(id),
    kind TEXT NOT NULL CHECK (kind IN ('initial','scheduled','manual','webhook','push','bulk','retry')),
    status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','partial','failed','cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5, run_after TEXT NOT NULL,
    progress_total INTEGER, progress_done INTEGER NOT NULL DEFAULT 0,
    imported INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0,
    error TEXT, payload TEXT, triggered_by TEXT, created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, locked_until TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_job_queue ON integration_sync_jobs(status, run_after);
  CREATE INDEX IF NOT EXISTS ix_job_int ON integration_sync_jobs(integration_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS integration_sync_logs (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, integration_id TEXT NOT NULL, job_id TEXT,
    level TEXT NOT NULL CHECK (level IN ('info','warn','error','security')), message TEXT NOT NULL, ref TEXT, actor TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_log_int ON integration_sync_logs(integration_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS integration_webhook_events (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, integration_id TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('in','out')), provider_event_id TEXT NOT NULL, topic TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('received','processing','processed','failed','delivered','pending')),
    attempts INTEGER NOT NULL DEFAULT 0, error TEXT, payload TEXT, payload_hash TEXT, next_attempt_at TEXT,
    received_at TEXT NOT NULL, processed_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_webhook_event ON integration_webhook_events(integration_id, direction, provider_event_id);
  CREATE INDEX IF NOT EXISTS ix_webhook_recent ON integration_webhook_events(business_id, received_at DESC);

  CREATE TABLE IF NOT EXISTS integration_idempotency (
    integration_id TEXT NOT NULL, idem_key TEXT NOT NULL, request_hash TEXT NOT NULL, status INTEGER NOT NULL, response TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY (integration_id, idem_key)
  );

  CREATE TABLE IF NOT EXISTS integration_field_mappings (
    integration_id TEXT NOT NULL REFERENCES integrations(id), business_id TEXT NOT NULL,
    entity TEXT NOT NULL CHECK (entity IN ('order','item','product')), target TEXT NOT NULL, source TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT,
    PRIMARY KEY (integration_id, entity, target)
  );

  CREATE TABLE IF NOT EXISTS integration_api_usage (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL, integration_id TEXT NOT NULL, method TEXT NOT NULL, endpoint TEXT NOT NULL,
    status INTEGER NOT NULL, latency_ms INTEGER, ip TEXT, at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_usage_int ON integration_api_usage(integration_id, at DESC);

  CREATE TABLE IF NOT EXISTS integration_oauth_states (
    state TEXT PRIMARY KEY, business_id TEXT NOT NULL, user_id TEXT NOT NULL, shop TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS integration_settings (business_id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT);
  `);
}

// ---------------- helpers ----------------
export const now = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(9).toString("base64url")}`;
export const sha256 = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("hex");
type Row = Record<string, unknown>;
const plain = <T,>(r: unknown): T => (r ? { ...(r as Row) } as T : (undefined as T));

export function one<T>(sql: string, ...params: unknown[]): T | undefined {
  return plain<T>(db().prepare(sql).get(...(params as never[])));
}
export function all<T>(sql: string, ...params: unknown[]): T[] {
  return db().prepare(sql).all(...(params as never[])).map(r => plain<T>(r));
}
export function run(sql: string, ...params: unknown[]) {
  return db().prepare(sql).run(...(params as never[]));
}
export function tx<T>(fn: () => T): T {
  const d = db(); d.exec("BEGIN IMMEDIATE");
  try { const r = fn(); d.exec("COMMIT"); return r; } catch (e) { d.exec("ROLLBACK"); throw e; }
}

// ---------------- row types ----------------
export type Platform = "shopify" | "woocommerce" | "custom";
export type IntegrationStatus = "pending" | "connected" | "error" | "disconnected" | "requires_setup";
export interface IntegrationRow {
  id: string; business_id: string; platform: Platform; name: string; url: string; technology: string | null; description: string | null;
  status: IntegrationStatus; status_message: string | null; sync_settings: string; outbound_url: string | null; outbound_events: string;
  cursor: string | null; created_by: string; created_at: string; updated_at: string; last_verified_at: string | null; last_sync_at: string | null;
  last_success_at: string | null; credentials_rotated_at: string | null; disconnected_at: string | null;
}
export interface CredentialRow { id: string; business_id: string; integration_id: string; kind: string; key_prefix: string | null; key_hash: string | null; secret_enc: string | null; status: string; created_at: string; created_by: string | null; revoked_at: string | null; revoked_by: string | null; last_used_at: string | null }
export interface OrderRow {
  id: string; business_id: string; integration_id: string; external_order_id: string; order_number: string; order_date: string; status: string; external_status: string | null;
  payment_method: string | null; payment_status: string | null; currency: string; cod_amount: number; total: number; subtotal: number | null; discount: number; shipping: number;
  customer_name: string | null; customer_phone: string | null; city: string | null; address: string | null; courier: string | null; tracking: string | null;
  items: string; content_hash: string; version: number; source_updated_at: string | null; created_at: string; updated_at: string;
}
export interface JobRow {
  id: string; business_id: string; integration_id: string; kind: string; status: string; attempts: number; max_attempts: number; run_after: string;
  progress_total: number | null; progress_done: number; imported: number; updated: number; skipped: number; failed: number; error: string | null; payload: string | null;
  triggered_by: string | null; created_at: string; started_at: string | null; finished_at: string | null; locked_until: string | null;
}

export function getIntegration(businessId: string, id: string) {
  return one<IntegrationRow>("SELECT * FROM integrations WHERE id = ? AND business_id = ?", id, businessId);
}
export function log(i: { business_id: string; id: string }, level: "info" | "warn" | "error" | "security", message: string, opts: { jobId?: string; ref?: string; actor?: string } = {}) {
  run("INSERT INTO integration_sync_logs (id,business_id,integration_id,job_id,level,message,ref,actor,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
    newId("log"), i.business_id, i.id, opts.jobId ?? null, level, message.slice(0, 1000), opts.ref ?? null, opts.actor ?? null, now());
}

// ---------------- settings ----------------
export interface HubSettings { scheduledSyncMinutes: number; initialImportDays: number; maxOrdersPerSync: number; apiRateLimitPerMinute: number; signatureRequired: boolean; webhookRetryMax: number }
export const DEFAULT_SETTINGS: HubSettings = { scheduledSyncMinutes: 15, initialImportDays: 30, maxOrdersPerSync: 5000, apiRateLimitPerMinute: 120, signatureRequired: true, webhookRetryMax: 6 };
export function getSettings(businessId: string): HubSettings {
  const r = one<{ json: string }>("SELECT json FROM integration_settings WHERE business_id = ?", businessId);
  return { ...DEFAULT_SETTINGS, ...(r ? JSON.parse(r.json) : {}) };
}
export function saveSettings(businessId: string, s: HubSettings, by: string) {
  run("INSERT INTO integration_settings (business_id,json,updated_at,updated_by) VALUES (?,?,?,?) ON CONFLICT(business_id) DO UPDATE SET json=excluded.json, updated_at=excluded.updated_at, updated_by=excluded.updated_by",
    businessId, JSON.stringify(s), now(), by);
}
