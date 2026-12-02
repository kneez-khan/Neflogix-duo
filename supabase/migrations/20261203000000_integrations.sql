-- =====================================================================
-- MarginX Integration Hub · external website & e-commerce API integrations
-- Migration: 20261203000000_integrations.sql
--
-- Production (Supabase Postgres) equivalent of the SQLite store in
-- lib/server/integrations/store.ts. Table and column names match one-to-one.
-- References existing tables: public.businesses(id), auth.users(id), public.orders(id).
--
-- Tenant isolation: every row has business_id. RLS uses the JWT claims
-- auth.jwt()->>'business_id' / 'role' (helpers from 20261202000000_scanproof.sql).
-- The website API (API-key auth) runs server-side with the service role and derives
-- business_id from the verified credential, never from the request body.
-- =====================================================================

begin;

do $$ begin
  create type integration_platform as enum ('shopify','woocommerce','custom');
  create type integration_status as enum ('pending','connected','error','disconnected','requires_setup');
  create type sync_job_kind as enum ('initial','scheduled','manual','webhook','push','bulk','retry');
  create type sync_job_status as enum ('queued','running','succeeded','partial','failed','cancelled');
exception when duplicate_object then null; end $$;

-- ---------- integrations ----------
create table if not exists public.integrations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  platform integration_platform not null,
  name text not null check (char_length(name) between 2 and 80),
  url text not null check (url ~ '^https?://'),
  technology text, description text check (char_length(description) <= 500),
  status integration_status not null default 'pending',
  status_message text,
  sync_settings jsonb not null default '{}'::jsonb,
  outbound_url text check (outbound_url is null or outbound_url ~ '^https://'),
  outbound_events text[] not null default '{}',
  cursor text,                                   -- incremental sync position (updated_at / page cursor)
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  last_verified_at timestamptz, last_sync_at timestamptz, last_success_at timestamptz,
  credentials_rotated_at timestamptz, disconnected_at timestamptz,
  constraint disconnected_has_time check ((status = 'disconnected') = (disconnected_at is not null))
);
create index if not exists integrations_business on public.integrations(business_id, status);
create unique index if not exists integrations_one_live_per_url on public.integrations(business_id, platform, url) where status <> 'disconnected';

-- ---------- credentials (hashed keys, encrypted secrets) ----------
-- key_hash = sha256(api key). secret_enc = AES-256-GCM ciphertext; the key lives in a server secret,
-- never in the database. Raw keys/secrets are shown once at creation and never stored.
create table if not exists public.integration_credentials (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  integration_id uuid not null references public.integrations(id),
  kind text not null check (kind in ('api_key','shopify_token','woo_keys','webhook_secret')),
  key_prefix text, key_hash bytea, secret_enc bytea,
  status text not null default 'active' check (status in ('active','revoked')),
  created_at timestamptz not null default now(), created_by uuid references auth.users(id),
  revoked_at timestamptz,                        -- in the future = grace period after rotation
  revoked_by uuid references auth.users(id), last_used_at timestamptz,
  constraint api_key_is_hashed check (kind <> 'api_key' or (key_hash is not null and secret_enc is not null))
);
create unique index if not exists integration_credentials_hash on public.integration_credentials(key_hash) where key_hash is not null;
create index if not exists integration_credentials_lookup on public.integration_credentials(integration_id, kind, status);

-- ---------- imported orders / products (staging + external references) ----------
-- The unique (integration_id, external_order_id) makes ingestion idempotent: the same
-- order can never exist twice, however often a webhook or API request is repeated.
create table if not exists public.integration_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  integration_id uuid not null references public.integrations(id),
  order_id uuid references public.orders(id),   -- the MarginX order created through the order service
  external_order_id text not null check (char_length(external_order_id) between 1 and 64),
  order_number text not null, order_date timestamptz not null,
  status text not null check (status in ('Pending','In Transit','Cancelled')),   -- never Delivered/Returned from a website
  external_status text, payment_method text, payment_status text,
  currency char(3) not null,
  cod_amount numeric(14,2) not null check (cod_amount >= 0),
  total numeric(14,2) not null check (total >= 0), subtotal numeric(14,2),
  discount numeric(14,2) not null default 0 check (discount >= 0), shipping numeric(14,2) not null default 0 check (shipping >= 0),
  customer_name text, customer_phone text, city text, address text,   -- only what COD delivery needs; no email
  courier text, tracking text, items jsonb not null,
  content_hash text not null, version int not null default 1, source_updated_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (integration_id, external_order_id)
);
create index if not exists integration_orders_business on public.integration_orders(business_id, updated_at);

create table if not exists public.integration_products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  integration_id uuid not null references public.integrations(id),
  external_product_id text not null, name text not null, sku text,
  price numeric(14,2) check (price >= 0),
  cost_price numeric(14,2) check (cost_price >= 0),    -- only when the source sends it; never copied from price
  status text not null check (status in ('active','draft','archived')),
  content_hash text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (integration_id, external_product_id)
);

-- ---------- sync jobs, logs ----------
create table if not exists public.integration_sync_jobs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  integration_id uuid not null references public.integrations(id),
  kind sync_job_kind not null, status sync_job_status not null default 'queued',
  attempts int not null default 0 check (attempts >= 0), max_attempts int not null default 5 check (max_attempts between 1 and 20),
  run_after timestamptz not null default now(),
  progress_total int, progress_done int not null default 0,
  imported int not null default 0, updated int not null default 0, skipped int not null default 0, failed int not null default 0,
  error text, payload jsonb, triggered_by text,
  created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz,
  locked_until timestamptz                      -- worker lease; an expired lease means the job is resumed
);
create index if not exists integration_jobs_queue on public.integration_sync_jobs(status, run_after);
create index if not exists integration_jobs_by_integration on public.integration_sync_jobs(integration_id, created_at desc);

create table if not exists public.integration_sync_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  integration_id uuid not null references public.integrations(id),
  job_id uuid references public.integration_sync_jobs(id),
  level text not null check (level in ('info','warn','error','security')),
  message text not null check (char_length(message) <= 1000), ref text, actor text,
  created_at timestamptz not null default now()
);
create index if not exists integration_logs_by_integration on public.integration_sync_logs(integration_id, created_at desc);

-- ---------- webhook events (inbound + outbound) ----------
-- Unique provider event id per integration and direction: replays and duplicate deliveries are
-- recorded once and processed once.
create table if not exists public.integration_webhook_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  integration_id uuid not null references public.integrations(id),
  direction text not null check (direction in ('in','out')),
  provider_event_id text not null, topic text not null,
  status text not null check (status in ('received','processing','processed','failed','delivered','pending')),
  attempts int not null default 0, error text, payload jsonb, payload_hash text, next_attempt_at timestamptz,
  received_at timestamptz not null default now(), processed_at timestamptz,
  unique (integration_id, direction, provider_event_id)
);
create index if not exists integration_events_recent on public.integration_webhook_events(business_id, received_at desc);
create index if not exists integration_events_due on public.integration_webhook_events(status, next_attempt_at) where status in ('received','pending','failed');

-- ---------- request idempotency (Idempotency-Key header) ----------
create table if not exists public.integration_idempotency (
  integration_id uuid not null references public.integrations(id),
  idem_key text not null check (idem_key ~ '^[\w.:-]{8,100}$'),
  request_hash text not null, status int not null, response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (integration_id, idem_key)
);

-- ---------- field mappings, API usage, OAuth state, settings ----------
create table if not exists public.integration_field_mappings (
  integration_id uuid not null references public.integrations(id),
  business_id uuid not null references public.businesses(id),
  entity text not null check (entity in ('order','item','product')),
  target text not null, source text not null check (source ~ '^[A-Za-z_]\w*(\.[A-Za-z_]\w*|\[\d+\])*$'),
  updated_at timestamptz not null default now(), updated_by uuid references auth.users(id),
  primary key (integration_id, entity, target)
);
create table if not exists public.integration_api_usage (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id),
  integration_id uuid not null references public.integrations(id),
  method text not null, endpoint text not null, status int not null, latency_ms int, ip inet,
  at timestamptz not null default now()
);
create index if not exists integration_usage_recent on public.integration_api_usage(integration_id, at desc);
create table if not exists public.integration_oauth_states (
  state text primary key, business_id uuid not null references public.businesses(id), user_id uuid not null references auth.users(id),
  shop text not null, name text not null, created_at timestamptz not null default now()
);
create table if not exists public.integration_settings (
  business_id uuid primary key references public.businesses(id),
  json jsonb not null, updated_at timestamptz not null default now(), updated_by text
);

-- ---------- append-only guards ----------
create trigger integration_logs_append_only before update or delete on public.integration_sync_logs for each row execute function public.reject_mutation();
create trigger integration_usage_append_only before update or delete on public.integration_api_usage for each row execute function public.reject_mutation();
create trigger integrations_touch before update on public.integrations for each row execute function public.touch_updated_at();

-- ---------- RLS ----------
alter table public.integrations enable row level security;
alter table public.integration_credentials enable row level security;
alter table public.integration_orders enable row level security;
alter table public.integration_products enable row level security;
alter table public.integration_sync_jobs enable row level security;
alter table public.integration_sync_logs enable row level security;
alter table public.integration_webhook_events enable row level security;
alter table public.integration_idempotency enable row level security;
alter table public.integration_field_mappings enable row level security;
alter table public.integration_api_usage enable row level security;
alter table public.integration_oauth_states enable row level security;
alter table public.integration_settings enable row level security;

-- View: admin, finance, ops of the same business. Manage: admin. Operate (sync/retry): admin, ops.
create policy integrations_read on public.integrations for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy integrations_manage on public.integrations for all using (business_id = jwt_business() and jwt_role() = 'admin') with check (business_id = jwt_business() and jwt_role() = 'admin');

-- Credentials: no direct client access at all. Only the server (service role) reads hashes/ciphertext.
-- (RLS enabled with no policies = denied for every JWT role.)

create policy int_orders_read on public.integration_orders for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy int_products_read on public.integration_products for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy int_jobs_read on public.integration_sync_jobs for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy int_jobs_operate on public.integration_sync_jobs for insert with check (business_id = jwt_business() and jwt_role() in ('admin','ops'));
create policy int_logs_read on public.integration_sync_logs for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy int_events_read on public.integration_webhook_events for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy int_mappings_read on public.integration_field_mappings for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy int_mappings_write on public.integration_field_mappings for all using (business_id = jwt_business() and jwt_role() = 'admin') with check (business_id = jwt_business() and jwt_role() = 'admin');
create policy int_usage_read on public.integration_api_usage for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy int_settings_read on public.integration_settings for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy int_settings_write on public.integration_settings for all using (business_id = jwt_business() and jwt_role() = 'admin') with check (business_id = jwt_business() and jwt_role() = 'admin');
-- integration_idempotency, integration_oauth_states: server-only (no policies).

commit;
