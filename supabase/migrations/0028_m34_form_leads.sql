-- M34: forma lidlari (Facebook forma, yuboraman.uz, Make va h.k.) → oddiy buyurtma.

-- 1) integrations.provider ga 'lead_form' (avvalgilari qoladi)
alter table public.integrations drop constraint if exists integrations_provider_check;
alter table public.integrations add constraint integrations_provider_check
  check (provider in ('atmos', 'meta_capi', 'crm_5crm', 'crm_webhook', 'oson_pochta', 'lead_form'));

-- 2) Buyurtma manbasi: sayt yoki forma
alter table public.orders
  add column if not exists source text not null default 'site';
alter table public.orders drop constraint if exists orders_source_check;
alter table public.orders add constraint orders_source_check check (source in ('site', 'form'));

-- 3) Kelgan har bir forma lidi. Buyurtma ochilmagani ham shu yerda qoladi, lid yo'qolmaydi.
create table if not exists public.form_leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  external_id text not null check (char_length(external_id) between 1 and 200),
  status text not null check (status in ('created', 'duplicate', 'failed', 'test')),
  error_code text,
  order_id uuid references public.orders(id) on delete set null,
  customer_name text,
  phone text,
  created_at timestamptz not null default now(),
  unique (workspace_id, external_id)
);
create index if not exists form_leads_recent on public.form_leads (workspace_id, created_at desc);
create index if not exists form_leads_order on public.form_leads (order_id) where order_id is not null;
alter table public.form_leads enable row level security;
revoke all on table public.form_leads from public, anon, authenticated;
grant select, insert, update, delete on table public.form_leads to service_role;

-- 4) Lidni qabul qilish. Takror external_id birinchi natijani qaytaradi.
--    p_phone — normallashtirilgan raqam yoki null; p_raw_phone — kelgan matn (operator ko'rishi uchun).
create or replace function public.ingest_form_lead(
  p_workspace_id uuid,
  p_funnel_id uuid,
  p_external_id text,
  p_public_token text,
  p_name text,
  p_phone text,
  p_raw_phone text,
  p_is_test boolean default false,
  p_utm_source text default null,
  p_campaign_name text default null,
  p_ad_name text default null,
  p_fb_campaign_id text default null,
  p_fb_adset_id text default null,
  p_fb_ad_id text default null
)
returns table (status text, error_code text, order_id uuid, repeated boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev public.form_leads%rowtype;
  v_offer uuid;
  v_res record;
  v_status text;
  v_error text;
  v_order uuid;
begin
  perform pg_advisory_xact_lock(
    hashtextextended(p_workspace_id::text || ':form:' || p_external_id, 0)
  );

  select * into v_prev from public.form_leads fl
  where fl.workspace_id = p_workspace_id and fl.external_id = p_external_id;
  if found then
    return query select v_prev.status, v_prev.error_code, v_prev.order_id, true;
    return;
  end if;

  if p_is_test then
    v_status := 'test';
  elsif p_phone is null then
    v_status := 'failed';
    v_error := 'bad_phone';
  else
    select fo.id into v_offer
    from public.funnel_offers fo
    where fo.workspace_id = p_workspace_id and fo.funnel_id = p_funnel_id
    order by fo.is_default desc, fo.sort, fo.id
    limit 1;

    begin
      select * into v_res from public.create_lead_order(
        p_workspace_id => p_workspace_id,
        p_funnel_id => p_funnel_id,
        p_offer_id => v_offer,
        p_idempotency_key => 'form:' || p_external_id,
        p_public_token => p_public_token,
        p_customer_name => p_name,
        p_customer_phone => p_phone,
        p_utm_source => p_utm_source,
        p_utm_medium => 'form',
        p_utm_campaign => p_campaign_name,
        p_utm_content => p_ad_name,
        p_fb_campaign_id => p_fb_campaign_id,
        p_fb_adset_id => p_fb_adset_id,
        p_fb_ad_id => p_fb_ad_id
      );
      v_order := v_res.order_id;
      if v_res.is_new then
        v_status := 'created';
        update public.orders o set source = 'form'
        where o.id = v_order and o.workspace_id = p_workspace_id;
        -- Formadagi lidni Meta o'zi sanagan, CAPI Lead ikkinchi marta yuborilmaydi
        delete from public.outbox ob where ob.dedupe_key = 'capi:Lead:' || v_order::text;
      else
        v_status := 'duplicate';
      end if;
    exception when others then
      v_order := null;
      v_status := 'failed';
      v_error := case
        when sqlerrm like '%SUBSCRIPTION_INACTIVE%' then 'subscription_inactive'
        when sqlerrm like '%FUNNEL_INACTIVE%' then 'funnel_inactive'
        when sqlerrm like '%OFFER_NOT_FOUND%' then 'offer_not_found'
        else null
      end;
      -- Notanish xato yashirilmaydi: yuboruvchi keyinroq qayta uringani ma'qul
      if v_error is null then raise; end if;
    end;
  end if;

  insert into public.form_leads
    (workspace_id, external_id, status, error_code, order_id, customer_name, phone)
  values (
    p_workspace_id, p_external_id, v_status, v_error, v_order,
    case when v_status = 'failed' then left(p_name, 120) end,
    case when v_status = 'failed' then left(coalesce(p_phone, p_raw_phone), 40) end
  );

  return query select v_status, v_error, v_order, false;
end;
$$;

revoke all on function public.ingest_form_lead(uuid, uuid, text, text, text, text, text, boolean, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.ingest_form_lead(uuid, uuid, text, text, text, text, text, boolean, text, text, text, text, text, text)
  to service_role;

-- 5) Mijoz o'chirilsa, shu raqamli ochilmagan forma lidlari ham o'chadi
create or replace function public.clear_form_leads_on_erase()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.customer_phone = '000000000000' and old.customer_phone <> '000000000000' then
    delete from public.form_leads fl
    where fl.workspace_id = new.workspace_id and fl.phone = old.customer_phone;
  end if;
  return new;
end;
$$;
revoke all on function public.clear_form_leads_on_erase() from public, anon, authenticated;
drop trigger if exists orders_clear_form_leads_on_erase on public.orders;
create trigger orders_clear_form_leads_on_erase
  after update of customer_phone on public.orders
  for each row execute function public.clear_form_leads_on_erase();

-- 6) abandon_stale_orders: 0007 bilan aynan bir xil, faqat source = 'site' sharti qo'shildi.
--    Forma lidida checkout yo'q, shuning uchun u "tashlab ketilgan" bo'lmaydi.
create or replace function public.abandon_stale_orders(
  p_limit int default 100,
  p_now timestamptz default now()
)
returns table (
  order_id uuid,
  workspace_id uuid,
  from_stage text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 100), 500));
  v_now timestamptz := coalesce(p_now, now());
  v_epoch bigint := floor(extract(epoch from v_now))::bigint;
  v_rec record;
begin
  -- Qulflash tartibi: faqat orders qulflanadi (payments ga tegilmaydi).
  for v_rec in
    select
      o.id,
      o.workspace_id,
      o.stage as old_stage
    from public.orders o
    join public.funnels f
      on f.id = o.funnel_id
     and f.workspace_id = o.workspace_id
    where o.payment_status = 'unpaid'
      and o.source = 'site'
      and (
        (
          o.stage in ('lead_captured', 'checkout_opened')
          and o.created_at < v_now - make_interval(secs => f.abandon_after_sec)
        )
        or (
          o.stage = 'payment_started'
          and o.payment_started_at is not null
          and o.payment_started_at < v_now - make_interval(secs => f.payment_wait_sec)
        )
      )
    order by o.created_at asc, o.id asc
    limit v_limit
    for update of o skip locked
  loop
    update public.orders u
    set
      stage = 'abandoned',
      abandoned_at = v_now,
      updated_at = v_now
    where u.id = v_rec.id
      and u.workspace_id = v_rec.workspace_id;

    insert into public.order_events (
      workspace_id,
      order_id,
      type,
      from_value,
      to_value,
      actor,
      data
    )
    values (
      v_rec.workspace_id,
      v_rec.id,
      'stage',
      v_rec.old_stage,
      'abandoned',
      'system',
      jsonb_build_object('reason', 'timeout', 'abandoned_at', v_now)
    );

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values
      (
        v_rec.workspace_id,
        'telegram.edit',
        v_rec.id,
        jsonb_build_object('order_id', v_rec.id, 'stage', 'abandoned'),
        'tg:edit:abandoned:' || v_rec.id::text || ':' || v_epoch::text
      ),
      (
        v_rec.workspace_id,
        'crm.update',
        v_rec.id,
        jsonb_build_object(
          'order_id', v_rec.id,
          'stage', 'abandoned',
          'tag', 'Tashlab ketilgan'
        ),
        'crm:upd:abandoned:' || v_rec.id::text || ':' || v_epoch::text
      )
    on conflict (dedupe_key) do nothing;

    order_id := v_rec.id;
    workspace_id := v_rec.workspace_id;
    from_stage := v_rec.old_stage;
    return next;
  end loop;
end;
$$;

revoke all on function public.abandon_stale_orders(int, timestamptz) from public, anon, authenticated;
grant execute on function public.abandon_stale_orders(int, timestamptz) to service_role;

-- 7) rate_limits_cleanup: 0026 + 30 kundan eski forma lidlarini o'chirish
create or replace function public.rate_limits_cleanup()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
begin
  delete from public.rate_limits where expires_at < now();
  get diagnostics v_deleted = row_count;
  perform public.signup_requests_cleanup();
  delete from public.form_leads where created_at < now() - interval '30 days';
  return v_deleted;
end;
$$;

revoke all on function public.rate_limits_cleanup() from public, anon, authenticated;
grant execute on function public.rate_limits_cleanup() to service_role;

insert into public.schema_migrations (version, name)
values (28, '0028_m34_form_leads.sql')
on conflict (version) do nothing;
