# MarginX Integration Hub

Connect external stores and websites to a MarginX business. Their orders sync automatically and enter the existing order, reconciliation and reporting workflow.

## 1. Status of each integration

| Integration | Status | What works | What's needed from you |
|---|---|---|---|
| **Custom website** (React, Next.js, Node, Laravel, PHP, WordPress, other) | ✅ **Fully implemented** | Connection wizard, API key + secret (shown once), signed REST API, single, bulk and product import, field mapping, outbound signed webhooks, Test Connection, rotation and revocation, monitoring | Nothing. Your developer adds the server-side code from the in-app guide. |
| **WooCommerce** | ✅ **Implemented, needs your store's REST keys** | Real verification against `/wp-json/wc/v3`, initial import, incremental scheduled sync, signed webhooks (auto-registered), retries | A WooCommerce REST key with **Read** permission. Real-time webhooks also need `APP_URL` to be a public `https://` address; otherwise scheduled sync is used. |
| **Shopify** | 🟡 **Implemented, requires external app credentials** | OAuth install with HMAC and `state` checks, token exchange, webhook registration and HMAC verification, order and product import, incremental sync | A Shopify app (Partner dashboard), plus `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET` and a public HTTPS `APP_URL`. Until then the UI shows **"Requires setup"** and nothing can connect. |
| Amazon, Daraz, Magento and others | ⚪ Planned | — | — |

The UI never shows a connection as connected without a real verification. WooCommerce and Shopify are verified by calling the platform's API. A custom website turns *Connected* only after MarginX receives a correctly signed request from it.

## 2. Where the code lives

| Part | Path |
|---|---|
| Route (all endpoints) | `app/api/v1/integrations/[...path]/route.ts` → `lib/server/integrations/router.ts` |
| Data transformation (Zod canonical order/product + Shopify, Woo and custom mappers, financial rules) | `lib/server/integrations/mapping.ts` |
| Idempotent ingestion, Idempotency-Key, outbound event queue | `lib/server/integrations/ingest.ts` |
| Credentials (hashed keys, encrypted secrets, HMAC auth, rotation, rate limit) | `lib/server/integrations/credentials.ts` |
| Sync engine (job queue, worker, retries/backoff, resume, webhooks, Test Connection, scheduler) | `lib/server/integrations/engine.ts` |
| Platform clients (Shopify, WooCommerce, SSRF guard, outbound signing) | `lib/server/integrations/platforms.ts` |
| Store (SQLite, mirrors the Postgres migration) | `lib/server/integrations/store.ts` |
| Bridge into the MarginX order engine | `mergeHubOrders` / `pullHubOrders` in `lib/mock/server.ts` |
| UI | `app/(app)/integrations/**`, `components/integrations/*`, `lib/integrations/client.ts`, `app/integrations.css` |
| Production schema + RLS | `supabase/migrations/20261203000000_integrations.sql` |
| Tests | `tests/integrations.test.ts`, `tests/integrations-bridge.test.ts` |

**Pages** (sidebar group *Integrations*): Integration Dashboard (monitoring) · Connect Website (wizard) · Connected Websites (cards, plus a manage page per connection with Overview, Imported orders, Developer guide, Field mapping and Logs) · API Credentials · Webhook Management · Sync History · Integration Settings.

**Roles.** View: Admin, Finance, Ops. Sync now, retry and Test connection: Admin, Ops. Connect, credentials, mapping, settings and disconnect: Admin. Warehouse, Courier and Viewer have no access. The server enforces all of this; the UI only hides controls.

## 3. Custom website API

Base URL: `https://<your MarginX domain>/api/v1/integrations`. All requests are made **from the website's backend**.

### Authentication

| Header | Value |
|---|---|
| `Authorization` | `Bearer mxk_live_…` (API key) |
| `X-MarginX-Integration` | `int_…` (must belong to the key) |
| `X-MarginX-Timestamp` | Unix seconds; must be within ±300 s |
| `X-MarginX-Signature` | `v1=` + hex `HMAC-SHA256(api_secret, timestamp + "." + rawBody)` |
| `Idempotency-Key` (optional) | 8–100 chars. Same key + same body → stored response replayed (`Idempotent-Replay: true`). Same key + different body → 409. |

The business is derived from the key. A `business_id` in a body is ignored.

### Endpoints

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/verify` | `{}` | 200 `{ok, integration_id, status:"connected"}`. The first valid call marks the website connected. |
| POST | `/orders` | an order (or `{order:{…}}`) | 201 `imported` · 200 `updated` or `skipped` (duplicate or stale) |
| POST | `/orders/bulk` | `{orders:[…]}` (≤ 2,000) | 202 `{job_id, status_url}` |
| GET | `/orders?updated_after=&limit=` | — | 200 `{orders, next_updated_after}` |
| POST | `/products` | `{products:[…]}` (≤ 1,000) | 200 `{imported, updated, skipped, failed[]}` |
| GET | `/status` | — | 200 connection summary |
| GET | `/sync-history?job_id=` | — | 200 `{jobs}` |
| POST | `/sync` | `{}` | 202 job queued |
| POST | `/webhooks` | `{url, events[]}` | 200; sets the outbound endpoint |
| POST | `/credentials/rotate` | `{grace_hours: 0–168}` | 200 new key and secret (shown once) |
| POST | `/disconnect` | `{}` | 200; revokes all keys |

Creating, connecting, testing and disconnecting integrations happen in the MarginX portal and are authenticated with the signed-in user's session (routes under `/api/v1/integrations/hub/*`). Websites cannot call them with an API key.

### Order fields

Required: `external_order_id`, `order_date` (ISO), `currency` (ISO-4217), `total`, `items[]` (`name`, `quantity`, `unit_price`). Optional: `order_number`, `status`, `payment_method`, `payment_status` (`pending|paid|partially_paid|refunded|voided|unknown`), `subtotal`, `discount`, `shipping`, `cod_amount`, `customer{name,phone,city,address}`, `courier`, `tracking`, `updated_at`, item `sku`/`external_product_id`/`discount`. Field names can be remapped per website (*Field mapping* tab).

Limits: 256 KB per request (bulk 5 MB, products 1 MB) and 120 requests/min per website (configurable).

### Error codes

`400 VALIDATION_ERROR` (with `issues[{field,message}]`) · `400 INVALID_JSON` · `400 INVALID_IDEMPOTENCY_KEY` · `401 INVALID_CREDENTIALS` · `401 INVALID_SIGNATURE` · `403 INTEGRATION_DISCONNECTED` · `404 NOT_FOUND` · `409 IDEMPOTENCY_CONFLICT` · `413 PAYLOAD_TOO_LARGE` · `429 RATE_LIMITED` (+ `Retry-After`) · `500 INTERNAL` (retry with backoff and the same Idempotency-Key).

Error envelope: `{"error":{"code","message","requestId","issues?"}}`.

The in-app **Developer guide** (Connected Websites → website → Developer guide) has copy-paste examples for Node.js/Express, React with a backend, Next.js and PHP/Laravel, plus webhook-receiver code.

### Outbound webhooks (MarginX → website)

Events: `order.imported`, `order.updated`, `order.cancelled`, `sync.failed`, plus `test.ping` from Test Connection. They are signed like requests (`X-MarginX-Timestamp`, `X-MarginX-Signature`, `X-MarginX-Event`). The website must reply 2xx with `{"ok":true}`. Failed deliveries retry with exponential backoff up to the configured maximum. URLs pointing at private or loopback networks are refused (SSRF guard).

## 4. Synchronisation

| Mechanism | Custom | WooCommerce | Shopify |
|---|---|---|---|
| Initial import (last N days) | bulk endpoint | ✅ | ✅ |
| Real-time | API push | signed webhooks | signed webhooks |
| Scheduled incremental (`updated_at` cursor) | — | ✅ every N min | ✅ |
| Manual *Sync now* / retry | ✅ | ✅ | ✅ |

- **Idempotent:** unique `(integration_id, external_order_id)`. Re-sends with identical content are a no-op, older `updated_at` values are ignored as stale, and inbound webhook events are unique per `(integration, direction, provider_event_id)`, so duplicates and replays are processed once.
- **Jobs:** queued in `integration_sync_jobs` and run by a background worker under a lease. An interrupted job (crash or restart) is reclaimed after the lease expires and resumes from its saved cursor. Failures retry with exponential backoff (30 s · 60 s · 120 s … ≤ 1 h) up to `max_attempts`, then stay failed and can be retried manually. Progress is shown live in the UI.
- **Webhook endpoints** verify the signature, store the event and return 200 immediately. Processing happens in the queue.

## 5. Financial rules

Enforced in `mapping.ts` and the bridge, and covered by tests:

1. An imported order is **never Delivered or Returned**. Website statuses map only to Pending, In Transit or Cancelled; the store's own status is kept as `external_status`. Delivery, returns and COD receipt come only from courier settlement evidence during reconciliation.
2. **COD is never assumed received.** `cod_amount` is the amount the courier must collect: the total for unpaid COD orders, otherwise 0. Expected and received COD on the dashboard do not change on import.
3. **No double counting.** `total` already includes shipping and discounts; `shipping` and `discount` are stored for reference only.
4. **Selling price is never used as cost.** `cost_price` is stored only when the source sends it. Imported orders carry `cogs: 0` with `source.costKnown = false`.
5. Orders whose courier can't be matched to a configured MarginX courier are held back from reconciliation and reported, never assigned to a guessed courier.
6. If settlement evidence has already moved an order to Delivered or Returned, a later website update can't move it back.
7. Only the customer fields needed for COD delivery are stored (name, phone, city, address). Email and other personal data are discarded.

## 6. Security

- API keys are stored only as SHA-256; secrets are AES-256-GCM encrypted (key from `ARCHITECT_ENCRYPTION_KEY`). Raw values are shown once and appear in no read API.
- HMAC request signing with a ±5 min replay window, constant-time comparisons and generic error messages.
- The business is always derived from the verified credential. Cross-business access returns 404, so other tenants' integrations aren't revealed.
- Zod validation of every payload, request-size limits, per-website rate limits and an SSRF guard on outbound URLs.
- Shopify: OAuth `state` plus callback HMAC, webhook HMAC (base64, raw body). WooCommerce: per-integration webhook secret and HMAC.
- Rotation with an optional grace period, single-key revocation, and revocation of everything on disconnect.
- Security events (bad signatures, rotations, revocations) go to the integration's security log. Every API call is recorded in `integration_api_usage`.
- **Fixed during this work:** the server previously accepted unsigned `demo.<user>.<exp>` session tokens, so anyone could act as an admin on server routes. These are now rejected unless `ALLOW_UNSIGNED_DEMO_TOKENS=1` is set outside production. Normal sign-in uses signed `srv.*` tokens. A regression test covers it.

## 7. Setup & deployment

1. Copy `.env.example` to `.env.local` and set **`ARCHITECT_ENCRYPTION_KEY`** to a long random value (≥ 32 chars). If you change it later, stored secrets can no longer be decrypted and integrations must be reconnected.
2. Set **`APP_URL`** to the public `https://` address. This is required for Shopify, and for WooCommerce/Shopify webhooks.
3. **Shopify (optional):** create an app in the Shopify Partner dashboard with scopes `read_orders,read_products` and redirect URL `${APP_URL}/api/v1/integrations/shopify/callback`. Set `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET` and optionally `SHOPIFY_API_VERSION`.
4. **Scheduler:** on a long-running Node host (`npm start`) the in-process worker ticks every 20 s. On serverless hosts, set `CRON_SECRET` and call `POST /api/v1/integrations/cron` with `Authorization: Bearer $CRON_SECRET` every 1–5 minutes (e.g. Vercel Cron).
5. **Storage:** by default `data/integrations.db` (SQLite, Node ≥ 22.5 for `node:sqlite`). It must be on a persistent disk; serverless file systems are ephemeral. For production, apply `supabase/migrations/20261203000000_integrations.sql` (after `20261202000000_scanproof.sql`, which defines the shared helpers) and point the store at Postgres.
6. Serve only over HTTPS. Never expose the `data/` directory.
7. **Do not set `DEFAULT_BUSINESS_ID` in a multi-tenant deployment.** It puts every user in that one business. It exists for tests and single-business demos only; otherwise each user's business is derived from their account.

## 8. Testing report

Run `npm run test:integrations`. The tests use a real route handler and real SQLite (**in-memory**), plus local **sandbox servers** standing in for WooCommerce and a customer website. No real store, customer or financial record is touched.

Result on 2026-12-02: **17 / 17 passing**.

| Area | Covered |
|---|---|
| Successful connection | Custom wizard (secret shown once; first signed request → Connected); WooCommerce verified against the sandbox REST API |
| Invalid credentials | Wrong, malformed and revoked keys; Woo 401; wrong integration header |
| Unauthorized access | Role matrix (ops can't manage, warehouse/viewer blocked); **forged unsigned and tampered session tokens rejected** |
| Cross-business access | Another business can't read, sync, rotate or disconnect (404); body `business_id` ignored |
| Duplicate orders / webhooks | Identical re-send = skipped; Idempotency-Key replay and conflict; duplicate webhook deliveries processed once |
| Invalid webhook signatures | Shopify and WooCommerce HMAC enforced; custom-site API signature and replay window |
| Interrupted sync | Expired worker lease → job reclaimed and resumed from cursor |
| Failed API requests and retries | Platform 500 / HTML → backoff retries → failed → manual retry |
| Large imports | 1,500-order bulk job with progress, one duplicate and one invalid row → `partial` with exact counts |
| Updates and cancellations | Version bump, stale update ignored, cancellation → Cancelled, outbound `order.cancelled` |
| Financial engine | Bridge test: Orders/Dashboard/Reconciliation see the order as Pending; expected and received COD unchanged; no cost from price; unknown courier held back; never duplicated |
| Monitoring, rate limits, disconnect | Dashboard counts, 429 + Retry-After, disconnect revokes keys |

**Also verified:** `tsc --noEmit` passes, and `next build` completes successfully (exit 0, all 53 pages, including the 7 Integrations pages). An earlier trace-collection error came from two sessions building into the same dist directory at once, not from the code.

**Not covered here:** a live Shopify store (needs app credentials) and a real WooCommerce site. Run a final check against a staging or development store before go-live: connect it, place a test COD order, and confirm it appears as Pending in Orders.
