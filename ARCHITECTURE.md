# Architecture — MarginX (COD Reconciliation & Margin Leak Guard Portal)

> **Phase:** Day 1 · Phase 2 (Architecture, Security & Freemium Stack)
> **Source of truth for business rules:** [README.md](README.md) (Phase 1)

## Implementation Status

| Item | Status |
|---|---|
| Business scope (README.md) | ✅ Done (Phase 1) |
| This architecture design | ✅ Done (design document) |
| Static website: `/` and `/architecture` pages | ✅ **Implemented** |
| `.env.example`, `.gitignore` | ✅ **Implemented** |
| Next.js app, API routes, Supabase schema, RLS, auth, reconciliation engine | 🟡 **Planned. Not implemented yet.** |
| Live courier API integrations | ⚪ Post-MVP (out of scope in README §9) |
| MarginX ScanProof (QR parcel scanning, evidence, disputes) | ✅ **Implemented** in the browser API with IndexedDB persistence; production schema in `supabase/migrations/20261202000000_scanproof.sql`. See [docs/SCANPROOF.md](docs/SCANPROOF.md) |
| Integration Hub (Shopify, WooCommerce, custom-website API, sync engine, webhooks) | ✅ **Implemented** server-side (`/api/v1/integrations`, SQLite store); Shopify needs app credentials. Postgres schema in `supabase/migrations/20261203000000_integrations.sql`. See [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) |

Everything below that describes APIs, auth, RLS or middleware is a **design**. None of it is running code yet.

---

## 1. System Overview

A multi-tenant SaaS app. Each **business** (tenant) uploads store orders and courier settlement files. The **reconciliation engine** compares what the courier should have paid, based on the versioned rate card, with what it actually paid. Differences are recorded as typed **exceptions** with a severity. Users then dispute them, recover the money or write it off, and see **true margin** reports.

Design principles:
- **Database-level tenant isolation.** Every financial row has a `business_id`, and Postgres RLS enforces it.
- **The server decides.** Roles, amounts and status changes are checked on the server. The UI only hides controls.
- **Money is exact.** Amounts use `numeric(14,2)`, never floating point.
- **Append-only history.** Audit logs, closed periods and rate-card versions are never overwritten.

## 2. Technology Stack (one recommended stack)

| Layer | Choice | Responsibility |
|---|---|---|
| Frontend | **Next.js 15 (App Router) + TypeScript + custom CSS design system** (`app/globals.css`, CSS variables, light/dark tokens; no CSS framework) | UI, protected pages, client-side validation |
| API / backend | **Next.js Route Handlers** (`/api/v1/*`) on Vercel serverless functions | REST API, Zod validation, RBAC, file parsing |
| Hosting | **Vercel** (Hobby tier) | Builds, CDN, serverless functions, preview deploys |
| Database | **Supabase Postgres** | Data, RLS policies, reconciliation SQL functions |
| Auth | **Supabase Auth** (email + password, JWT) | Sign-in, sessions, refresh tokens |
| File storage | **Supabase Storage** (private bucket) | Raw uploaded CSV/XLSX files for audit |
| Validation | **Zod** (shared schemas on client and server) | One schema for request and import validation |
| Parsing | **Papa Parse** (CSV), **SheetJS** (XLSX) | Import parsing on the server |
| Rate limiting | **Upstash Redis** (`@upstash/ratelimit`) | Limits for login, upload and API calls |
| Logging | Vercel function logs + `audit_log` table (+ optional Sentry free tier) | Errors and the financial audit trail |

Alternatives that were considered: Netlify (similar to Vercel; Vercel was chosen for its first-class Next.js support), Neon (good Postgres, but it would need separate auth, storage and RLS-JWT wiring, which Supabase bundles), and a separate Express backend (adds a second deployment; not needed at MVP scale).

## 3. System Architecture Diagram

```mermaid
flowchart LR
  U[User browser] -->|HTTPS| V[Vercel CDN<br/>Next.js pages]
  V --> MW[Next.js middleware<br/>session check]
  MW --> API[Route Handlers /api/v1<br/>Zod + RBAC + tenant guard]
  API -->|user JWT, RLS applies| DB[(Supabase Postgres<br/>RLS policies)]
  API -->|signed upload| ST[(Supabase Storage<br/>private bucket)]
  API --> RL[(Upstash Redis<br/>rate limit)]
  U -->|sign-in / refresh| AUTH[Supabase Auth]
  AUTH -->|JWT with business_id + role| U
  API -->|rpc run_reconciliation| ENG[Reconciliation engine<br/>Postgres function, 1 transaction]
  ENG --> DB
  API --> LOG[Logs / Sentry]
  CX[Courier APIs<br/>post-MVP] -.-> API
```

**How the components talk to each other:**
- The browser talks only to Vercel (pages + `/api/v1`) and Supabase Auth (anon key).
- Route Handlers call Supabase **with the user's JWT**, so RLS still applies.
- The service-role key is used only in server-only admin tasks: inviting users and system jobs.
- The reconciliation engine is a Postgres function (`run_reconciliation(period_id)`), called through RPC inside one transaction.

## 4. Request and Data Flow

### 4.1 Settlement upload → reconciliation

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API (Route Handler)
  participant S as Storage
  participant D as Postgres
  B->>A: POST /api/v1/settlements/import (file, courier_id)
  A->>A: verify JWT · role ∈ {admin,finance,ops} · rate limit
  A->>A: SHA-256 hash · parse · Zod-validate each row
  A->>S: store raw file (private, business_id/ path)
  A->>D: BEGIN · insert batch + lines · COMMIT
  A-->>B: 201 {accepted, rejected[], batch_id}
  B->>A: POST /api/v1/reconciliations {period_id}
  A->>D: rpc run_reconciliation(period_id)
  D->>D: match → expected (rate card at ship date) → variance → exceptions → audit_log
  A-->>B: 202 {run_id, summary}
```

### 4.2 Error handling
- Every API error has the same shape: `{ "error": { "code": "FORBIDDEN", "message": "...", "requestId": "..." } }`.
- Stack traces, SQL and internal IDs are never sent to the client. Instead they are logged on the server with the `requestId`.
- Status codes: `400` validation · `401` unauthenticated · `403` wrong role or tenant · `404` not found (also used for another tenant's records, so their existence is not revealed) · `409` duplicate file or closed period · `422` business-rule violation · `429` rate limit · `500` unexpected.

## 5. API Endpoint Mapping

> **Status: PLANNED. None of these endpoints is implemented yet.**
> Base path `/api/v1`. All endpoints need a valid session except where it says **Public**. Roles: **A**dmin, **F**inance, **O**ps, **V**iewer. Every query is filtered to the caller's `business_id`.

### Authentication
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| POST | `/auth/login` | Sign in, set httpOnly session cookie | Public | — | email format, password 8–72 chars; rate limit 5/min/IP |
| POST | `/auth/logout` | Revoke the session and clear the cookie | Yes | All | — |
| GET | `/auth/me` | Current user, role, business | Yes | All | — |
| POST | `/auth/password-reset` | Send reset email | Public | — | email; always answers 200 so it can't be used to check which emails exist |

### Users
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| GET | `/users` | List users of the business | Yes | A | pagination |
| POST | `/users/invite` | Invite a user with a role | Yes | A | email, role ∈ enum |
| PATCH | `/users/:id` | Change role / deactivate | Yes | A | an admin cannot demote the last admin |

### Business
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| GET | `/business` | Business settings | Yes | All | — |
| PATCH | `/business` | Currency, tolerance, SLA days, write-off limit | Yes | A | tolerance 0–1000, SLA 1–90, limit ≥ 0 |

### Couriers & Rate Cards
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| GET | `/couriers` | List couriers | Yes | All | — |
| POST | `/couriers` | Add courier | Yes | A, F | name, unique code |
| GET | `/couriers/:id/rate-cards` | Rate-card versions | Yes | All | — |
| POST | `/couriers/:id/rate-cards` | New version (old one gets `effective_to`) | Yes | A, F | fees ≥ 0, %s 0–100, no date overlap (BR-04) |

### Orders
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| GET | `/orders` | List / filter orders | Yes | All | filters: status, courier, date range |
| GET | `/orders/:id` | Order + items + reconciliation result | Yes | All | — |
| POST | `/orders/import` | CSV/XLSX import | Yes | A, F, O | ≤ 5 MB, required columns (README §10.2), unique `order_id` (BR-01), file hash not already imported |

### Shipments
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| GET | `/shipments` | Shipments with tracking no. and courier status | Yes | All | — |
| PATCH | `/shipments/:id` | Fix tracking no. or weight before the period closes | Yes | A, F, O | period open (BR-10), weight > 0 |

### Courier Settlements
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| POST | `/settlements/import` | Upload a settlement batch | Yes | A, F, O | ≤ 5 MB, columns per README §10.2, amounts ≥ 0 except `net_amount`, duplicate tracking flagged (BR-08) |
| GET | `/settlements` | List batches | Yes | All | — |
| GET | `/settlements/:id/lines` | Batch lines | Yes | All | pagination |

### Reconciliation
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| POST | `/reconciliations` | Run the engine for a period | Yes | A, F, O | period open; one run at a time per business |
| GET | `/reconciliations/:id` | Run summary (matched / exceptions / leak) | Yes | All | — |

### Discrepancies (exceptions & disputes)
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| GET | `/discrepancies` | Exception queue | Yes | All | filter: type, severity, courier, status |
| PATCH | `/discrepancies/:id` | Note / Accept / Escalate | Yes | A, F, O | allowed state transition only (README §7.4) |
| POST | `/discrepancies/:id/dispute` | Raise a dispute with the courier | Yes | A, F, O | claim_amount ≤ \|variance\| |
| POST | `/discrepancies/:id/recover` | Mark as recovered | Yes | A, F | recovered_amount > 0 and ≤ claim_amount |
| POST | `/discrepancies/:id/write-off` | Request or approve a write-off | Yes | A, F | Finance up to the limit, Admin above it (BR-09) |

### Expenses
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| GET | `/expenses` | Order-level costs (packaging, damage write-off) | Yes | A, F, V | — |
| POST | `/expenses` | Add a cost to an order or period | Yes | A, F | amount > 0, category enum, period open |

### Periods & Audit
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| POST | `/periods/:id/close` | Close and lock a month | Yes | A, F | no runs in progress |
| GET | `/audit-log` | Audit trail | Yes | A, F | date range |

### Reports & Dashboard
| Method | Endpoint | Purpose | Auth | Roles | Validation |
|---|---|---|---|---|---|
| GET | `/dashboard/summary` | Expected, received, leak, leak %, RTO %, recovery % | Yes | All | period_id |
| GET | `/reports/margin?groupBy=order\|sku\|courier\|city` | True margin (README §8) | Yes | A, F, V | groupBy enum |
| GET | `/reports/export?type=…` | CSV export | Yes | All | type enum |

## 6. Authentication Flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Next.js (middleware + API)
  participant SA as Supabase Auth
  B->>N: POST /api/v1/auth/login
  N->>SA: signInWithPassword
  SA-->>N: access JWT (1h) + refresh token
  N-->>B: Set-Cookie httpOnly; Secure; SameSite=Lax
  B->>N: GET /dashboard (cookie)
  N->>N: middleware validates the session, refreshes it if expired
  alt no / invalid session
    N-->>B: 302 /login?next=/dashboard
  else valid
    N-->>B: page
  end
  B->>N: POST /api/v1/auth/logout
  N->>SA: signOut (revoke refresh token)
  N-->>B: clear cookie → /login
```

- **Session:** access JWT valid for about 1 hour, refreshed automatically. The refresh token rotates. Tokens are stored in httpOnly cookies, never in `localStorage`.
- **Expiry:** if refresh fails, the user is redirected to `/login` and any unsaved form state is lost.
- **Protected routes:** Next.js middleware guards every route under `/app/*` (dashboard, orders, settlements, exceptions, reports, settings). Public pages: `/`, `/login`, `/architecture`.
- **Claims:** a Supabase custom access-token hook adds `business_id` and `role` from the `memberships` table to the JWT.

## 7. Role-Based Access Control

The permissions follow README §4. They are enforced in **three layers**:

1. **UI:** hides actions the role can't use (for convenience only).
2. **API:** `requireRole([...])` middleware returns `403` otherwise.
3. **Database:** RLS policies check `auth.jwt()->>'role'` and `business_id`.

| Capability | Admin | Finance | Ops | Viewer |
|---|:-:|:-:|:-:|:-:|
| Users, business settings | ✅ | — | — | — |
| Couriers / rate cards | ✅ | ✅ | — | — |
| Import orders / settlements, run reconciliation | ✅ | ✅ | ✅ | — |
| Notes, disputes | ✅ | ✅ | ✅ | — |
| Recover, write off, close period | ✅ | ✅ (write-off ≤ limit) | — | — |
| Margin reports | ✅ | ✅ | — | ✅ |
| View exceptions / export | ✅ | ✅ | ✅ | ✅ |
| Audit log | ✅ | ✅ | — | — |

## 8. Security Boundaries

```mermaid
flowchart TB
  subgraph Browser["Untrusted zone: browser"]
    UI[React UI<br/>client validation, hidden actions]
  end
  subgraph Server["Trusted zone: Vercel server"]
    M1[1 · Rate limit] --> M2[2 · Authenticate JWT] --> M3[3 · Role check] --> M4[4 · Zod validate] --> M5[5 · Business ownership]
  end
  subgraph Data["Data zone: Supabase"]
    RLS[6 · RLS policy business_id = jwt.business_id]
    TX[7 · Transaction + audit_log trigger]
  end
  UI -->|HTTPS + cookie| M1
  M5 --> RLS --> TX
  SEC[[Secrets: env vars on server only]] -.-> Server
```

**A. Environment variables:** secrets live only in Vercel/Supabase environment settings. `.env*` files are listed in `.gitignore`, and only `.env.example` (placeholders) is committed. Only variables prefixed `NEXT_PUBLIC_` reach the browser, and those hold only the Supabase URL and the public anon key. `SUPABASE_SERVICE_ROLE_KEY` is imported only from `server-only` modules.

**B. Frontend:** protected routes, Zod validation for quick feedback, generic error messages, no secrets in the bundle. The frontend never makes a financial authorization decision.

**C. Backend:** the middleware chain above, `requireRole`, a business-ownership check on every `:id`, rate limits (login 5/min/IP, imports 10/min/user, other calls 120/min/user), upload checks on size, MIME type and extension, CSV-formula injection escaping on exports, and the uniform error format.

**D. Database:** see §9.

**E. Data integrity:**
- Imports and reconciliation runs happen inside a single transaction. They either fully apply or roll back.
- Settlement amounts are validated (numeric, 2 decimal places, sensible ranges). `net_amount` must equal `collected − Σ charges` within ±0.01, otherwise the line is flagged.
- `audit_log` is insert-only: no UPDATE or DELETE policy exists, and it is written by triggers.
- Closed periods are enforced by a trigger that rejects writes (BR-10).
- Duplicate files are blocked by a unique `(business_id, file_sha256)`.

## 9. Database Access Rules

| Rule | Mechanism |
|---|---|
| RLS **enabled on every table** in `public` | `alter table … enable row level security` |
| Tenant isolation | `using (business_id = (auth.jwt()->>'business_id')::uuid)` |
| Writes limited by role | e.g. `rate_cards` insert `with check (auth.jwt()->>'role' in ('admin','finance'))` |
| Viewer is read-only | no INSERT/UPDATE/DELETE policy matches the role `viewer` |
| Audit log immutable | SELECT for admin/finance only; no UPDATE/DELETE policy |
| Closed period lock | `BEFORE UPDATE/DELETE` trigger checks `periods.status` |
| Restricted credentials | The app uses anon key + user JWT. The service role is used only for admin jobs. Direct DB password is not used by the app. |
| Money type | `numeric(14,2)`, with `check` constraints (e.g. `cod_amount >= 0`) |
| Storage | private bucket, object path `{business_id}/…`, storage RLS on the same claim |

## 10. Environment Variable Management

See [.env.example](.env.example).

| Variable | Exposure | Used by |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Browser + server |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (RLS-protected) | Browser + server |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server only, secret** | Admin jobs (invites) |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | **Server only, secret** | Rate limiting |
| `SENTRY_DSN` | Server (optional) | Error reporting |
| `APP_URL` | Server | Redirect links in emails |

Values are set separately for each Vercel environment (Development / Preview / Production). Keys are rotated if they ever leak. CI fails the build if a `.env` file is tracked.

## 11. Deployment Architecture

```mermaid
flowchart LR
  DEV[Developer] -->|git push| GH[GitHub repo]
  GH -->|PR| PV[Vercel preview deploy]
  GH -->|main| PR[Vercel production]
  PR --> SB[(Supabase project: prod)]
  PV --> SBD[(Supabase project: dev)]
  MIG[supabase/migrations/*.sql] -->|supabase db push| SB
```

- Every PR gets a preview deploy connected to the **dev** Supabase project. `main` deploys to production.
- Database changes go only through versioned SQL migrations.

**Current state:** the repository holds a static site (`index.html`, `architecture/index.html`). It can be deployed to Vercel as-is with no build step. The Next.js app replaces it in a later phase.

## 12. Freemium Stack Explanation

The free-tier limits below are approximate, as published by each provider at the time of writing. They change and are **not guaranteed**, so check the provider's pricing page before relying on them.

| Service | Why | Free-tier notes / limits | Env vars |
|---|---|---|---|
| **Vercel Hobby** | Zero-config Next.js, preview deploys, CDN | Hobby plan is meant for **non-commercial** use · function duration and invocation limits · bandwidth cap | Holds all server vars |
| **Supabase Free** | Postgres + Auth + Storage + RLS in one service | ~500 MB database, ~1 GB storage, auth MAU cap · **project pauses after about 1 week of no activity** · 2 free projects · no automatic daily backups | URL, anon, service role |
| **Upstash Redis Free** | Serverless rate limiting over HTTP | Daily/monthly command limit | REST URL + token |
| **Sentry Developer** (optional) | Error tracking | Monthly event quota, 1 user | DSN |

For production, the business would move to Vercel Pro and Supabase Pro (commercial use, backups, no pausing).

## 13. Risks and Limitations

| Risk | Mitigation |
|---|---|
| Supabase free project pauses when inactive | Ping it before demos; upgrade for production |
| Serverless time limit on large imports | 5 MB cap, row-level batching. Heavy reconciliation runs inside Postgres, not in the function. |
| Vercel Hobby is non-commercial | Fine for the competition MVP; Pro plan for real customers |
| Courier file formats differ | Per-courier column mapping (README F3). APIs are post-MVP. |
| JWT claims become stale after a role change | Short token lifetime plus forced refresh when a role changes |
| Service-role key leak would bypass RLS | Server-only module, never `NEXT_PUBLIC_`, rotation procedure |
| No automatic backups on the free tier | Weekly manual `pg_dump` until upgrading |
| **Most of this design is not built yet** | Shown clearly with status badges here and on `/architecture` |
