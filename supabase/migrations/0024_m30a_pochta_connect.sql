-- M30 (PR-A): Oson Pochta ulanishi, tumanlar jadvali, atomik config va geo RPC funksiyalari.
-- 0001..0023 migratsiyalari o'zgartirilmaydi.

-- 1) integrations.provider check'iga 'oson_pochta' qo'shiladi (hozirgi 4 tasi qoladi)
alter table public.integrations
  drop constraint if exists integrations_provider_check;

alter table public.integrations
  add constraint integrations_provider_check
  check (provider in ('atmos', 'meta_capi', 'crm_5crm', 'crm_webhook', 'oson_pochta'));

-- 2) outbox.topic check cheklovini dinamik topib yangilaymiz
do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    join pg_attribute a on a.attrelid = t.oid and a.attname = 'topic'
    where n.nspname = 'public'
      and t.relname = 'outbox'
      and c.contype = 'c'
      and a.attnum = any(c.conkey)
  loop
    execute format('alter table public.outbox drop constraint %I', v_conname);
  end loop;
end $$;

alter table public.outbox
  add constraint outbox_topic_check
  check (
    topic in (
      'telegram.send',
      'telegram.edit',
      'telegram.reply',
      'capi.send',
      'crm.upsert',
      'crm.update',
      'pochta.geo',
      'pochta.sync',
      'pochta.create',
      'pochta.cancel'
    )
  );

-- 3) Oson Pochta tumanlari (bitta umumiy jadval, do'konga bog'liq emas)
create table public.pochta_districts (
  id int primary key,
  region_id int,
  region_name text,
  name_uz text,
  kind text,
  soato text,
  active boolean,
  synced_at timestamptz
);

alter table public.pochta_districts enable row level security;
revoke all on table public.pochta_districts from public, anon, authenticated;
grant select, insert, update, delete on table public.pochta_districts to service_role;

-- 4) Atomik config patch RPC (config jsonb poygasiga qarshi)
create or replace function public.patch_integration_config(
  p_integration_id uuid,
  p_workspace_id uuid,
  p_patch jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated int;
begin
  if p_integration_id is null
     or p_workspace_id is null
     or p_patch is null
     or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'INVALID_PATCH_ARGS' using errcode = '22023';
  end if;

  update public.integrations
  set config = coalesce(config, '{}'::jsonb) || p_patch
  where id = p_integration_id
    and workspace_id = p_workspace_id
    and status <> 'disabled';

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.patch_integration_config(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.patch_integration_config(uuid, uuid, jsonb) to service_role;

-- 5) Kalit tekshiruvi natijasini key_version bo'yicha BITTA shartli UPDATE bilan yozish
create or replace function public.apply_pochta_geo_result(
  p_workspace_id uuid,
  p_key_version text,
  p_status text,
  p_last_error text,
  p_verified_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated int;
begin
  if p_workspace_id is null
     or p_key_version is null
     or btrim(p_key_version) = ''
     or p_status not in ('connected', 'error') then
    raise exception 'INVALID_GEO_RESULT_ARGS' using errcode = '22023';
  end if;

  update public.integrations
  set
    status = p_status,
    last_error = p_last_error,
    config = case
      when p_verified_at is not null
        then coalesce(config, '{}'::jsonb) || jsonb_build_object(
          'key_verified_at',
          to_char(p_verified_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        )
      else config
    end
  where workspace_id = p_workspace_id
    and provider = 'oson_pochta'
    and status <> 'disabled'
    and config ->> 'key_version' = p_key_version;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.apply_pochta_geo_result(uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_pochta_geo_result(uuid, text, text, text, timestamptz) to service_role;

-- 6) Tumanlarni to'liq sinxronlash (javobda yo'q eski tumanlar active = false bo'ladi)
create or replace function public.sync_pochta_districts(
  p_rows jsonb,
  p_synced_at timestamptz default now()
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upserted int;
begin
  if p_rows is null
     or jsonb_typeof(p_rows) <> 'array'
     or jsonb_array_length(p_rows) = 0 then
    raise exception 'EMPTY_POCHTA_DISTRICTS' using errcode = '22023';
  end if;

  insert into public.pochta_districts (
    id,
    region_id,
    region_name,
    name_uz,
    kind,
    soato,
    active,
    synced_at
  )
  select
    r.id,
    r.region_id,
    r.region_name,
    r.name_uz,
    r.kind,
    r.soato,
    coalesce(r.active, true),
    coalesce(p_synced_at, now())
  from jsonb_to_recordset(p_rows) as r(
    id int,
    region_id int,
    region_name text,
    name_uz text,
    kind text,
    soato text,
    active boolean
  )
  on conflict (id) do update
    set
      region_id = excluded.region_id,
      region_name = excluded.region_name,
      name_uz = excluded.name_uz,
      kind = excluded.kind,
      soato = excluded.soato,
      active = excluded.active,
      synced_at = excluded.synced_at;

  get diagnostics v_upserted = row_count;

  update public.pochta_districts pd
  set
    active = false,
    synced_at = coalesce(p_synced_at, now())
  where pd.active is distinct from false
    and not exists (
      select 1
      from jsonb_to_recordset(p_rows) as r(id int)
      where r.id = pd.id
    );

  return v_upserted;
end;
$$;

revoke all on function public.sync_pochta_districts(jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.sync_pochta_districts(jsonb, timestamptz) to service_role;

insert into public.schema_migrations (version, name)
values (24, '0024_m30a_pochta_connect')
on conflict (version) do nothing;
