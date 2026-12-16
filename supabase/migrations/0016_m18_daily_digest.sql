-- M18: Pilotga tayyorlik — kunlik xulosa (sotuvchi guruhi + "Sellera ops"),
-- osilib qolgan buyurtmalar, enqueue_ops_alert NULL'ga chidamliligi.
-- Yangi jadval yo'q, outbox sxemasi o'zgarmaydi.

-- 1) Osilib qolgan buyurtma chegaralari — yagona manba
create or replace function public.m18_stale_limits()
returns table (confirmed_after interval, shipped_after interval, list_limit int)
language sql
immutable
set search_path = public
as $$
  select interval '24 hours', interval '7 days', 20;
$$;

revoke all on function public.m18_stale_limits() from public, anon, authenticated;
grant execute on function public.m18_stale_limits() to service_role;

-- 2) enqueue_daily_digests: kechagi (Asia/Tashkent) xulosalarni outbox'ga qo'yadi
create or replace function public.enqueue_daily_digests(
  p_now timestamptz default now()
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_day_end timestamptz;
  v_day_start timestamptz;
  v_date text;
  v_confirmed_after interval;
  v_shipped_after interval;
  v_list_limit int;
  v_ops_chat_id bigint;
  v_ws record;
  v_vykup jsonb;
  v_payload jsonb;
  v_inserted int := 0;
  v_ops_rows jsonb;
  v_ops_ws uuid;
  v_n int;
begin
  v_day_end := date_trunc('day', v_now at time zone 'Asia/Tashkent') at time zone 'Asia/Tashkent';
  v_day_start := v_day_end - interval '1 day';
  v_date := to_char(v_day_start at time zone 'Asia/Tashkent', 'YYYY-MM-DD');

  select l.confirmed_after, l.shipped_after, l.list_limit
  into v_confirmed_after, v_shipped_after, v_list_limit
  from public.m18_stale_limits() l;

  create temporary table if not exists tmp_m18_digest (
    workspace_id uuid not null,
    slug text not null,
    tg_connected boolean not null,
    has_pixel boolean not null,
    has_capi boolean not null,
    currency text,
    has_usd_rate boolean not null,
    usd_rate_set_at text,
    leads int not null,
    tg_lost int not null,
    cod int not null,
    online int not null,
    shipped int not null,
    delivered int not null,
    returned int not null,
    stale_confirmed bigint[] not null,
    stale_shipped bigint[] not null
  ) on commit drop;

  truncate tmp_m18_digest;

  -- Faol sotuvchilar: kamida bitta active voronkasi bor workspace
  insert into tmp_m18_digest
  select
    w.id,
    w.slug,
    w.telegram_chat_id is not null,
    nullif(btrim(coalesce(w.meta_pixel_id, '')), '') is not null,
    coalesce(mi.secret_id is not null, false),
    mi.config ->> 'currency',
    coalesce(mi.config ->> 'usd_rate_uzs', '') <> '',
    mi.config ->> 'usd_rate_set_at',
    (
      select count(*)::int from public.orders o
      where o.workspace_id = w.id
        and o.created_at >= v_day_start and o.created_at < v_day_end
    ),
    (
      select count(*)::int
      from public.orders o
      left join public.outbox ob_new on ob_new.dedupe_key = 'tg:new:' || o.id::text
      where o.workspace_id = w.id
        and o.created_at >= v_day_start and o.created_at < v_day_end
        and public.is_order_tg_lost(o.telegram_message_id, o.created_at, ob_new.status)
    ),
    (
      select count(*)::int from public.orders o
      where o.workspace_id = w.id
        and o.placed_at >= v_day_start and o.placed_at < v_day_end
        and o.payment_method = 'cod'
    ),
    (
      select count(*)::int from public.orders o
      where o.workspace_id = w.id
        and o.placed_at >= v_day_start and o.placed_at < v_day_end
        and o.payment_method in ('atmos_full', 'atmos_prepay')
    ),
    (
      select count(*)::int from public.orders o
      where o.workspace_id = w.id
        and o.shipped_at >= v_day_start and o.shipped_at < v_day_end
    ),
    (
      select count(*)::int from public.orders o
      where o.workspace_id = w.id
        and o.delivered_at >= v_day_start and o.delivered_at < v_day_end
    ),
    (
      select count(*)::int from public.orders o
      where o.workspace_id = w.id
        and o.returned_at >= v_day_start and o.returned_at < v_day_end
    ),
    -- Tasdiqlangan, lekin 24 soatdan beri jo'natilmagan
    coalesce((
      select array_agg(s.number order by s.number)
      from (
        select o.number
        from public.orders o
        where o.workspace_id = w.id
          and o.stage = 'placed'
          and o.fulfillment_status = 'confirmed'
          and coalesce(
            o.confirmed_at,
            (
              select max(oe.created_at)
              from public.order_events oe
              where oe.order_id = o.id
                and oe.type = 'fulfillment'
                and oe.to_value = 'confirmed'
            )
          ) < v_now - v_confirmed_after
      ) s
    ), '{}'::bigint[]),
    -- Jo'natilgan, 7 kundan beri yakunlanmagan
    coalesce((
      select array_agg(o.number order by o.number)
      from public.orders o
      where o.workspace_id = w.id
        and o.stage = 'placed'
        and o.fulfillment_status = 'shipped'
        and o.shipped_at < v_now - v_shipped_after
        and o.delivered_at is null
        and o.returned_at is null
    ), '{}'::bigint[])
  from public.workspaces w
  left join public.integrations mi
    on mi.workspace_id = w.id
   and mi.provider = 'meta_capi'
  where exists (
    select 1 from public.funnels f
    where f.workspace_id = w.id and f.status = 'active'
  );

  -- A) Sotuvchi guruhiga xulosa
  for v_ws in
    select * from tmp_m18_digest d
    where d.tg_connected
    order by d.slug
  loop
    if v_ws.leads + v_ws.cod + v_ws.online + v_ws.shipped + v_ws.delivered + v_ws.returned = 0
       and coalesce(cardinality(v_ws.stale_confirmed), 0) = 0
       and coalesce(cardinality(v_ws.stale_shipped), 0) = 0 then
      continue;
    end if;

    v_vykup := public.fulfillment_metrics(v_ws.workspace_id, v_now - interval '30 days', v_now);

    v_payload := jsonb_build_object(
      'kind', 'daily_digest',
      'date', v_date,
      'leads', v_ws.leads,
      'cod', v_ws.cod,
      'online', v_ws.online,
      'shipped', v_ws.shipped,
      'delivered', v_ws.delivered,
      'returned', v_ws.returned,
      'vykup', jsonb_build_object(
        'delivered', coalesce((v_vykup ->> 'delivered')::int, 0),
        'returned', coalesce((v_vykup ->> 'returned')::int, 0),
        'rate', v_vykup -> 'vykup_rate'
      ),
      'stale_confirmed', to_jsonb(v_ws.stale_confirmed[1:v_list_limit]),
      'stale_confirmed_more', greatest(coalesce(cardinality(v_ws.stale_confirmed), 0) - v_list_limit, 0),
      'stale_shipped', to_jsonb(v_ws.stale_shipped[1:v_list_limit]),
      'stale_shipped_more', greatest(coalesce(cardinality(v_ws.stale_shipped), 0) - v_list_limit, 0)
    );

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      v_ws.workspace_id,
      'telegram.send',
      null,
      v_payload,
      'digest:' || v_ws.workspace_id::text || ':' || v_date
    )
    on conflict (dedupe_key) do nothing;

    get diagnostics v_n = row_count;
    v_inserted := v_inserted + v_n;
  end loop;

  -- B) "Sellera ops" ga bitta umumiy xulosa
  select ps.ops_chat_id into v_ops_chat_id
  from public.platform_settings ps
  where ps.id = 1;

  if v_ops_chat_id is not null and exists (select 1 from tmp_m18_digest) then
    select
      jsonb_agg(jsonb_build_object(
        'slug', d.slug,
        'leads', d.leads,
        'tg_lost', d.tg_lost,
        'stale', coalesce(cardinality(d.stale_confirmed), 0) + coalesce(cardinality(d.stale_shipped), 0),
        'tg_connected', d.tg_connected,
        'has_pixel', d.has_pixel,
        'has_capi', d.has_capi,
        'currency', d.currency,
        'has_usd_rate', d.has_usd_rate,
        'usd_rate_set_at', d.usd_rate_set_at
      ) order by d.slug),
      (array_agg(d.workspace_id order by d.slug))[1]
    into v_ops_rows, v_ops_ws
    from tmp_m18_digest d;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      v_ops_ws,
      'telegram.send',
      null,
      jsonb_build_object('kind', 'ops_digest', 'date', v_date, 'rows', v_ops_rows),
      'ops_digest:' || v_date
    )
    on conflict (dedupe_key) do nothing;

    get diagnostics v_n = row_count;
    v_inserted := v_inserted + v_n;
  end if;

  return v_inserted;
end;
$$;

revoke all on function public.enqueue_daily_digests(timestamptz) from public, anon, authenticated;
grant execute on function public.enqueue_daily_digests(timestamptz) to service_role;

-- 3) enqueue_ops_alert: 0015 dan aynan ko'chirish, faqat NULL'ga chidamli solishtirish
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
  if p_alert is distinct from 'price_mismatch' then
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

-- 4) Migratsiya versiyasi
insert into public.schema_migrations (version, name)
values (16, '0016_m18_daily_digest')
on conflict (version) do nothing;
