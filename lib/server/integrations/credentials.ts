/**
 * Credentials for custom-website integrations, plus authentication of their API calls.
 *
 *   Authorization: Bearer mxk_live_…           API key: stored ONLY as SHA-256, shown once
 *   X-MarginX-Integration: int_…               must match the key's integration
 *   X-MarginX-Timestamp: <unix seconds>        within ±300 s (replay window)
 *   X-MarginX-Signature: v1=<hex HMAC-SHA256(api_secret, timestamp + "." + raw_body)>
 *
 * The API secret is AES-256-GCM encrypted at rest because it is needed to verify signatures
 * and to sign outbound webhooks. The business is ALWAYS derived from the credential; a
 * business_id in a request body is ignored.
 */
import crypto from "node:crypto";
import { decryptSecret, encryptSecret } from "@/lib/server/security";
import { all, getSettings, log, newId, now, one, run, sha256, type CredentialRow, type IntegrationRow } from "./store";

export const SIGNATURE_TOLERANCE_SEC = 300;
const rand = (n: number) => crypto.randomBytes(n).toString("base64url");

export interface IssuedCredentials { integrationId: string; apiKey: string; apiSecret: string; keyPrefix: string; createdAt: string }

/** Issue a key/secret pair. The raw values are returned once and never stored. */
export function issueApiCredentials(i: IntegrationRow, by: string): IssuedCredentials {
  const apiKey = `mxk_live_${rand(24)}`; const apiSecret = `mxs_${rand(32)}`; const t = now();
  run(`INSERT INTO integration_credentials (id,business_id,integration_id,kind,key_prefix,key_hash,secret_enc,status,created_at,created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)`, newId("cred"), i.business_id, i.id, "api_key", apiKey.slice(0, 13), sha256(apiKey), encryptSecret(apiSecret), "active", t, by);
  run("UPDATE integrations SET credentials_rotated_at = ?, updated_at = ? WHERE id = ?", t, t, i.id);
  return { integrationId: i.id, apiKey, apiSecret, keyPrefix: apiKey.slice(0, 13), createdAt: t };
}

/** Rotate: issue a new pair; old keys stay valid for `graceHours` (0 = revoke immediately). */
export function rotateApiCredentials(i: IntegrationRow, by: string, graceHours: number): IssuedCredentials {
  const until = new Date(Date.now() + Math.max(0, graceHours) * 3_600_000).toISOString();
  const t = now();
  if (graceHours <= 0) run("UPDATE integration_credentials SET status='revoked', revoked_at=?, revoked_by=? WHERE integration_id=? AND kind='api_key' AND status='active'", t, by, i.id);
  else run("UPDATE integration_credentials SET revoked_at=?, revoked_by=? WHERE integration_id=? AND kind='api_key' AND status='active' AND (revoked_at IS NULL OR revoked_at > ?)", until, by, i.id, until);
  const c = issueApiCredentials(i, by);
  log(i, "security", graceHours > 0 ? `API credentials rotated; previous key valid until ${until}` : "API credentials rotated; previous key revoked immediately", { actor: by });
  return c;
}
export function revokeAllCredentials(i: IntegrationRow, by: string) {
  run("UPDATE integration_credentials SET status='revoked', revoked_at=?, revoked_by=? WHERE integration_id=? AND status='active'", now(), by, i.id);
  log(i, "security", "All credentials revoked", { actor: by });
}
export const isLive = (c: CredentialRow) => c.status === "active" && (!c.revoked_at || c.revoked_at > now());
export function listApiKeys(integrationId: string, businessId: string) {
  // Public view: prefix and dates only. Hashes and secrets never leave the server.
  return all<CredentialRow>("SELECT * FROM integration_credentials WHERE integration_id = ? AND business_id = ? AND kind = 'api_key' ORDER BY created_at DESC", integrationId, businessId)
    .map(c => ({ id: c.id, keyPrefix: c.key_prefix, status: isLive(c) ? (c.revoked_at ? "expiring" : "active") : "revoked", createdAt: c.created_at, createdBy: c.created_by, revokedAt: c.revoked_at, lastUsedAt: c.last_used_at }));
}
export function revokeKey(i: IntegrationRow, credId: string, by: string) {
  const r = run("UPDATE integration_credentials SET status='revoked', revoked_at=?, revoked_by=? WHERE id=? AND integration_id=? AND kind='api_key' AND status='active'", now(), by, credId, i.id);
  if (r.changes) log(i, "security", "API key revoked", { actor: by, ref: credId });
  return r.changes > 0;
}

/** Signing secret of the newest live key (used for outbound webhooks and test pings). */
export function currentSecret(integrationId: string): string | null {
  const c = one<CredentialRow>("SELECT * FROM integration_credentials WHERE integration_id=? AND kind='api_key' AND status='active' AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1", integrationId);
  return c?.secret_enc ? decryptSecret(c.secret_enc) : null;
}
export function storePlatformSecret(i: IntegrationRow, kind: "shopify_token" | "woo_keys" | "webhook_secret", value: string, by: string) {
  run("UPDATE integration_credentials SET status='revoked', revoked_at=?, revoked_by=? WHERE integration_id=? AND kind=? AND status='active'", now(), by, i.id, kind);
  run("INSERT INTO integration_credentials (id,business_id,integration_id,kind,secret_enc,status,created_at,created_by) VALUES (?,?,?,?,?,?,?,?)",
    newId("cred"), i.business_id, i.id, kind, encryptSecret(value), "active", now(), by);
}
export function platformSecret(integrationId: string, kind: "shopify_token" | "woo_keys" | "webhook_secret"): string | null {
  const c = one<CredentialRow>("SELECT * FROM integration_credentials WHERE integration_id=? AND kind=? AND status='active' ORDER BY created_at DESC LIMIT 1", integrationId, kind);
  return c?.secret_enc ? decryptSecret(c.secret_enc) : null;
}

export const hmacHex = (secret: string, data: string) => crypto.createHmac("sha256", secret).update(data).digest("hex");
export function safeEqual(a: string, b: string) { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); }

// ---------------- per-integration rate limit ----------------
const windows = new Map<string, number[]>();
export function rateLimit(key: string, perMinute: number): number | null {
  const t = Date.now(); const arr = (windows.get(key) ?? []).filter(x => t - x < 60_000);
  if (arr.length >= perMinute) { windows.set(key, arr); return Math.ceil((60_000 - (t - arr[0])) / 1000); }
  arr.push(t); windows.set(key, arr); return null;
}

export type ApiAuthResult =
  | { ok: true; integration: IntegrationRow; credential: CredentialRow }
  | { ok: false; status: number; code: string; message: string; retryAfter?: number; integration?: IntegrationRow };

/** Authenticates a custom-website API request. Constant-time comparisons; generic failure messages. */
export function authenticateApiRequest(h: { authorization?: string | null; integration?: string | null; timestamp?: string | null; signature?: string | null }, rawBody: string): ApiAuthResult {
  const key = h.authorization?.startsWith("Bearer ") ? h.authorization.slice(7).trim() : "";
  if (!/^mxk_live_[A-Za-z0-9_-]{32}$/.test(key)) return { ok: false, status: 401, code: "INVALID_CREDENTIALS", message: "Missing or malformed API key." };
  const cred = one<CredentialRow>("SELECT * FROM integration_credentials WHERE key_hash = ? AND kind = 'api_key'", sha256(key));
  if (!cred || !isLive(cred)) return { ok: false, status: 401, code: "INVALID_CREDENTIALS", message: "API key is invalid or has been revoked." };
  const integration = one<IntegrationRow>("SELECT * FROM integrations WHERE id = ? AND business_id = ?", cred.integration_id, cred.business_id)!;
  if (!h.integration || h.integration !== integration.id) return { ok: false, status: 401, code: "INVALID_CREDENTIALS", message: "X-MarginX-Integration does not match this API key.", integration };
  if (integration.status === "disconnected") return { ok: false, status: 403, code: "INTEGRATION_DISCONNECTED", message: "This integration has been disconnected.", integration };
  const settings = getSettings(integration.business_id);
  const retry = rateLimit(`int:${integration.id}`, settings.apiRateLimitPerMinute);
  if (retry) return { ok: false, status: 429, code: "RATE_LIMITED", message: `Rate limit of ${settings.apiRateLimitPerMinute} requests/minute exceeded.`, retryAfter: retry, integration };
  if (settings.signatureRequired) {
    const ts = Number(h.timestamp);
    if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > SIGNATURE_TOLERANCE_SEC)
      return { ok: false, status: 401, code: "INVALID_SIGNATURE", message: `X-MarginX-Timestamp missing or outside the ±${SIGNATURE_TOLERANCE_SEC}s window.`, integration };
    const secret = cred.secret_enc ? decryptSecret(cred.secret_enc) : null;
    const sig = (h.signature ?? "").replace(/^v1=/, "");
    if (!secret || !/^[0-9a-f]{64}$/.test(sig) || !safeEqual(sig, hmacHex(secret, `${ts}.${rawBody}`))) {
      log(integration, "security", "Rejected API request: bad signature");
      return { ok: false, status: 401, code: "INVALID_SIGNATURE", message: "Request signature does not match.", integration };
    }
  }
  run("UPDATE integration_credentials SET last_used_at = ? WHERE id = ?", now(), cred.id);
  return { ok: true, integration, credential: cred };
}
