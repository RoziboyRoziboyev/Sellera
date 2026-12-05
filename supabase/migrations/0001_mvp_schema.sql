-- Sellera MVP sxemasi (arxitektura v3.0 dan qisqartirilgan, kelajakdagi kengayishga mos)
-- Pul: bigint, tiyinda. Vaqt: timestamptz (UTC). Telefon: '998901234567'.

create extension if not exists pgcrypto;

-- ============ TENANT ============
create table workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  telegram_chat_id bigint,                         -- lidlar guruhi
  telegram_connect_code text unique,               -- guruhni ulash uchun bir martalik kod
  meta_pixel_id text,
  default_locale text not null default 'uz',
  created_at timestamptz not null default now()
);

create table workspace_members (
  workspace_id uuid references workspaces(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','marketer','viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- ============ KATALOG VA VORONKA ============
create table products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  mxik_code text,                                  -- fiskal chek uchun (Atmos ofd_items)
  package_code text,
  cost_tiyin bigint,                               -- tannarx
  stock_qty int,                                   -- null = kuzatilmaydi
  created_at timestamptz not null default now()
);

create table funnels (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  product_id uuid not null references products(id),
  slug text not null unique,                       -- sellera.uz/shop/{slug}
  status text not null default 'draft' check (status in ('draft','active','paused','archived')),
  locale text not null default 'uz',
  content jsonb not null default '{}',             -- docs/MVP.md "Voronka content" sxemasi
  price_tiyin bigint not null,
  old_price_tiyin bigint,
  delivery_fee_tiyin bigint not null default 0,
  payment_settings jsonb not null default '{"methods":["atmos","cod"],"prepay":{"enabled":true,"type":"fixed","value":5000000},"online_incentive":{"type":"percent","value":10}}',
  abandon_after_sec int not null default 180,
  payment_wait_sec int not null default 900,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table funnel_offers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  funnel_id uuid not null references funnels(id) on delete cascade,
  title text not null,                             -- "2 + 1 sovg'a"
  quantity int not null check (quantity > 0),
  price_tiyin bigint not null check (price_tiyin > 0),
  badge text,                                      -- "Eng mashhur"
  is_default boolean not null default false,
  sort int not null default 0
);

-- ============ BUYURTMA ============
create table customers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  phone text not null,
  name text,
  region text, district text, address text,
  created_at timestamptz not null default now(),
  unique (workspace_id, phone)
);

create sequence order_number_seq start 1001;

create table orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  number bigint not null default nextval('order_number_seq') unique,
  public_token text not null unique,               -- 32 bayt base64url, xaridor havolasi
  idempotency_key text not null,
  funnel_id uuid not null references funnels(id),
  product_id uuid not null references products(id),
  customer_id uuid not null references customers(id),

  stage text not null default 'lead_captured'
    check (stage in ('lead_captured','checkout_opened','payment_started','placed','abandoned')),
  payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid','partially_paid','paid','refunded')),
  fulfillment_status text not null default 'new'
    check (fulfillment_status in ('new','confirmed','shipped','delivered','returned','cancelled')),
  payment_method text check (payment_method in ('atmos_full','atmos_prepay','cod')),

  offer_id uuid references funnel_offers(id),
  quantity int not null default 1,
  subtotal_tiyin bigint not null,
  discount_tiyin bigint not null default 0,
  delivery_fee_tiyin bigint not null default 0,
  total_tiyin bigint not null,
  prepay_tiyin bigint not null default 0,
  paid_tiyin bigint not null default 0,
  cod_tiyin bigint generated always as (total_tiyin - paid_tiyin) stored,

  customer_name text not null,
  customer_phone text not null,
  region text, district text, address text, customer_comment text,

  utm_source text, utm_medium text, utm_campaign text, utm_content text, utm_term text,
  fb_campaign_id text, fb_adset_id text, fb_ad_id text,
  fbclid text, fbc text, fbp text,
  client_ip inet, user_agent text, landing_url text,

  crm_external_id text,
  telegram_message_id bigint,

  checkout_opened_at timestamptz, payment_started_at timestamptz, placed_at timestamptz,
  abandoned_at timestamptz, paid_at timestamptz, confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, idempotency_key)
);
create index orders_ws_created on orders (workspace_id, created_at desc);
create index orders_ws_phone on orders (workspace_id, customer_phone, created_at desc);
create index orders_open_stage on orders (stage, created_at)
  where stage in ('lead_captured','checkout_opened','payment_started');

create table order_events (
  id bigserial primary key,
  workspace_id uuid not null,
  order_id uuid not null references orders(id) on delete cascade,
  type text not null,                              -- stage | payment | fulfillment | note | telegram_action
  from_value text, to_value text,
  actor text not null,                             -- system | atmos | telegram:<name> | user:<uuid>
  data jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index order_events_order on order_events (order_id, id);

create table payments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id),
  order_id uuid not null references orders(id),
  provider text not null check (provider in ('atmos','cash')),
  kind text not null check (kind in ('full','prepay','cod_remainder')),
  amount_tiyin bigint not null check (amount_tiyin > 0),
  state text not null default 'created' check (state in ('created','pending','paid','cancelled','failed','refunded')),
  provider_txn_id text,                            -- Atmos transaction_id
  provider_payload jsonb,
  expires_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_txn_id)
);

-- ============ INTEGRATSIYA VA NAVBAT ============
create table integrations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  provider text not null check (provider in ('atmos','meta_capi','crm_5crm')),
  status text not null default 'connected' check (status in ('connected','error','disabled')),
  config jsonb not null default '{}',              -- sir bo'lmagan: store_id, test_mode, stage_map
  secret_id uuid,                                  -- vault.secrets(id)
  last_error text,
  created_at timestamptz not null default now(),
  unique (workspace_id, provider)
);

create table webhook_logs (
  id bigserial primary key,
  provider text not null,
  workspace_id uuid,
  headers jsonb,
  body jsonb not null,
  signature_ok boolean,
  response jsonb,
  error text,
  received_at timestamptz not null default now()
);

create table outbox (
  id bigserial primary key,
  workspace_id uuid not null,
  topic text not null check (topic in ('telegram.send','telegram.edit','telegram.reply','capi.send','crm.upsert','crm.update')),
  order_id uuid,
  payload jsonb not null,
  dedupe_key text not null unique,
  status text not null default 'pending' check (status in ('pending','processing','done','dead')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index outbox_due on outbox (status, next_attempt_at);

create table capi_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  order_id uuid not null references orders(id),
  event_name text not null check (event_name in ('Lead','InitiateCheckout','Prepaid','Purchase')),
  event_id text not null,                          -- '<order_id>:<event_name>'
  event_time timestamptz not null,
  status text not null check (status in ('sent','failed','skipped')),
  fbtrace_id text,
  sent_at timestamptz,
  unique (order_id, event_name)
);

create table visits (
  id bigserial primary key,
  workspace_id uuid not null,
  funnel_id uuid not null,
  visitor_id text not null,
  utm_campaign text, fb_ad_id text,
  created_at timestamptz not null default now()
);
create index visits_funnel_day on visits (funnel_id, created_at);

-- ============ RLS ============
-- MVP'da xaridor tomoni faqat service_role orqali ishlaydi. Panel yo'q.
-- RLS hamma jadvalda yoqiladi; a'zolar faqat o'z workspace'ini o'qiydi (keyingi bosqich paneli uchun tayyor).
do $$
declare t text;
begin
  foreach t in array array['workspaces','workspace_members','products','funnels','funnel_offers','customers',
    'orders','order_events','payments','integrations','webhook_logs','outbox','capi_events','visits']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

create or replace function is_member(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from workspace_members where workspace_id = ws and user_id = auth.uid());
$$;

create policy ws_read on workspaces for select using (is_member(id));
create policy members_read on workspace_members for select using (is_member(workspace_id));
do $$
declare t text;
begin
  foreach t in array array['products','funnels','funnel_offers','customers','orders','order_events','payments','capi_events','visits']
  loop
    execute format('create policy %I on %I for select using (is_member(workspace_id))', t || '_read', t);
  end loop;
end $$;
-- integrations, webhook_logs, outbox: faqat service_role (siyosat yo'q = hech kim o'qiy olmaydi).
