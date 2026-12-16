-- M17: Xavfsiz chiqarish — schema_migrations jadvali, schema_version(), enqueue_ops_alert

-- 1) schema_migrations jadvali (faqat service_role o'qiydi/yozadi)
create table if not exists public.schema_migrations (
  version int primary key,
  name text not null,
  applied_at timestamptz not null default now()
);

alter table public.schema_migrations enable row level security;
revoke all on table public.schema_migrations from public, anon, authenticated;

-- 2) Mavjud migratsiyalar backfill (0001..0014) + 0015
insert into public.schema_migrations (version, name)
values
  (1, '0001_mvp_schema'),
  (2, '0002_vault_helpers'),
  (3, '0003_m2_lead'),
  (4, '0004_m3_checkout'),
  (5, '0005_m4_outbox_telegram'),
  (6, '0006_m5_atmos'),
  (7, '0007_m6_abandon'),
  (8, '0008_m9_outbox_ops'),
  (9, '0009_m11_admin_audit'),
  (10, '0010_m12_seller_members'),
  (11, '0011_m13_price_freeze'),
  (12, '0012_m14_pilot_metrics'),
  (13, '0013_m15_ops_alerts'),
  (14, '0014_m16_cod_fulfillment'),
  (15, '0015_m17_schema_guard')
on conflict (version) do nothing;

-- 3) schema_version(): bazadagi eng katta migratsiya versiyasi
create or replace function public.schema_version()
returns int
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(max(version), 0) from public.schema_migrations;
$$;

revoke all on function public.schema_version() from public, anon, authenticated;
grant execute on function public.schema_version() to service_role;

-- 4) enqueue_ops_alert: darhol ops ogohlantirishini outbox'ga qo'yish (dedupe bilan)
create or replace function public.enqueue_ops_alert(
  p_workspace_id uuid,
  p_order_id uuid,
  p_alert text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_number bigint;
  v_shop_slug text;
begin
  if p_alert <> 'price_mismatch' then
    raise exception 'INVALID_OPS_ALERT' using errcode = '22023';
  end if;

  select o.number, w.slug
  into v_order_number, v_shop_slug
  from public.orders o
  join public.workspaces w on w.id = o.workspace_id
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into public.outbox (
    workspace_id,
    topic,
    order_id,
    payload,
    dedupe_key
  )
  values (
    p_workspace_id,
    'telegram.send',
    p_order_id,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'price_mismatch',
      'order_number', v_order_number,
      'shop_slug', v_shop_slug
    ),
    'ops:price_mismatch:' || p_order_id::text
  )
  on conflict (dedupe_key) do nothing;

  return found;
end;
$$;

revoke all on function public.enqueue_ops_alert(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.enqueue_ops_alert(uuid, uuid, text) to service_role;
