-- M15: Pilot nazorati — platform_settings, ops_alert_connect, enqueue_ops_alerts,
-- umumiy is_order_tg_lost ta'rifi va teskari chat tekshiruvi.

-- 1) platform_settings (bitta qator: id = 1)
create table if not exists public.platform_settings (
  id smallint primary key default 1 check (id = 1),
  ops_chat_id bigint,
  ops_connect_code text unique,
  ops_connect_code_expires_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.platform_settings enable row level security;
revoke all on table public.platform_settings from public, anon, authenticated;
grant select, insert, update, delete on table public.platform_settings to service_role;

insert into public.platform_settings (id)
values (1)
on conflict (id) do nothing;

-- 2) Umumiy "yo'qolgan lid" ta'rifi (pilot_metrics va enqueue_ops_alerts uchun yagona manba)
create or replace function public.is_order_tg_lost(
  p_telegram_message_id bigint,
  p_created_at timestamptz,
  p_tg_new_status text
)
returns boolean
language sql
stable
set search_path = public
as $$
  select
    p_telegram_message_id is null
    and (
      p_created_at <= now() - interval '5 minutes'
      or coalesce(p_tg_new_status, '') = 'dead'
    );
$$;

revoke all on function public.is_order_tg_lost(bigint, timestamptz, text) from public, anon, authenticated;
grant execute on function public.is_order_tg_lost(bigint, timestamptz, text) to service_role;

-- 3) pilot_metrics: 0012 dan aynan ko'chirish, faqat is_order_tg_lost umumiy funksiyasi bilan
create or replace function public.pilot_metrics(
  p_workspace_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  if p_from is null
     or p_to is null
     or p_from >= p_to
     or (p_to - p_from) > interval '92 days' then
    raise exception 'INVALID_PERIOD' using errcode = '22023';
  end if;

  with scoped_orders as (
    select
      o.id,
      o.workspace_id,
      o.number,
      o.created_at,
      o.payment_started_at,
      o.abandoned_at,
      o.placed_at,
      o.payment_method,
      o.telegram_message_id,
      f.payment_wait_sec,
      ob_new.status as tg_new_status,
      ob_new.attempts as tg_new_attempts,
      ob_new.last_error as tg_new_last_error,
      ob_new.done_at as tg_new_done_at,
      public.is_order_tg_lost(o.telegram_message_id, o.created_at, ob_new.status) as is_tg_lost,
      (
        o.telegram_message_id is null
        and not public.is_order_tg_lost(o.telegram_message_id, o.created_at, ob_new.status)
      ) as is_tg_pending
    from public.orders o
    join public.funnels f
      on f.id = o.funnel_id
     and f.workspace_id = o.workspace_id
    left join public.outbox ob_new
      on ob_new.dedupe_key = 'tg:new:' || o.id::text
    where o.created_at >= p_from
      and o.created_at < p_to
      and (p_workspace_id is null or o.workspace_id = p_workspace_id)
  ),
  lost_rows as (
    select
      so.number,
      so.created_at,
      so.tg_new_status as status,
      so.tg_new_attempts as attempts,
      case
        when so.tg_new_last_error is null then null
        else left(so.tg_new_last_error, 500)
      end as last_error
    from scoped_orders so
    where so.is_tg_lost
    order by so.created_at desc
    limit 50
  ),
  abandon_rows as (
    select
      so.id,
      first_ev.from_value,
      case
        when first_ev.from_value in ('lead_captured', 'checkout_opened') then 'lead'
        when first_ev.from_value = 'payment_started' then 'payment'
        else null
      end as abandon_group,
      case
        when first_ev.from_value in ('lead_captured', 'checkout_opened') then so.created_at
        when first_ev.from_value = 'payment_started' then so.payment_started_at
        else null
      end as start_ts,
      case
        when first_ev.from_value in ('lead_captured', 'checkout_opened') then 240
        when first_ev.from_value = 'payment_started' then so.payment_wait_sec + 60
        else null
      end as limit_sec,
      (
        select min(ob_ab.done_at)
        from public.outbox ob_ab
        where ob_ab.order_id = so.id
          and ob_ab.topic = 'telegram.edit'
          and ob_ab.payload ->> 'stage' = 'abandoned'
      ) as ab_done_at
    from scoped_orders so
    cross join lateral (
      select oe.from_value
      from public.order_events oe
      where oe.order_id = so.id
        and oe.type = 'stage'
        and oe.to_value = 'abandoned'
      order by oe.id asc
      limit 1
    ) first_ev
    where so.abandoned_at is not null
  ),
  abandon_delays as (
    select
      ar.abandon_group,
      ar.limit_sec,
      case
        when ar.ab_done_at is not null and ar.start_ts is not null
          then extract(epoch from (ar.ab_done_at - ar.start_ts))
        else null
      end as delay_sec
    from abandon_rows ar
    where ar.abandon_group in ('lead', 'payment')
  ),
  lead_tg_stats as (
    select
      count(*) filter (where so.tg_new_done_at is not null)::int as n,
      count(*) filter (where so.tg_new_status = 'done' and so.tg_new_done_at is null)::int as unknown,
      round(percentile_cont(0.5) within group (order by extract(epoch from (so.tg_new_done_at - so.created_at)))
        filter (where so.tg_new_done_at is not null))::int as p50,
      round(percentile_cont(0.95) within group (order by extract(epoch from (so.tg_new_done_at - so.created_at)))
        filter (where so.tg_new_done_at is not null))::int as p95,
      round(max(extract(epoch from (so.tg_new_done_at - so.created_at)))
        filter (where so.tg_new_done_at is not null))::int as max_sec
    from scoped_orders so
  ),
  ab_lead_stats as (
    select
      count(*) filter (where ad.delay_sec is not null)::int as n,
      count(*) filter (where ad.delay_sec is null)::int as unknown,
      count(*) filter (where ad.delay_sec is not null and ad.delay_sec > ad.limit_sec)::int as over_limit,
      round(percentile_cont(0.5) within group (order by ad.delay_sec)
        filter (where ad.delay_sec is not null))::int as p50,
      round(percentile_cont(0.95) within group (order by ad.delay_sec)
        filter (where ad.delay_sec is not null))::int as p95,
      round(max(ad.delay_sec) filter (where ad.delay_sec is not null))::int as max_sec
    from abandon_delays ad
    where ad.abandon_group = 'lead'
  ),
  ab_pay_stats as (
    select
      count(*) filter (where ad.delay_sec is not null)::int as n,
      count(*) filter (where ad.delay_sec is null)::int as unknown,
      count(*) filter (where ad.delay_sec is not null and ad.delay_sec > ad.limit_sec)::int as over_limit,
      round(percentile_cont(0.5) within group (order by ad.delay_sec)
        filter (where ad.delay_sec is not null))::int as p50,
      round(percentile_cont(0.95) within group (order by ad.delay_sec)
        filter (where ad.delay_sec is not null))::int as p95,
      round(max(ad.delay_sec) filter (where ad.delay_sec is not null))::int as max_sec
    from abandon_delays ad
    where ad.abandon_group = 'payment'
  ),
  order_counts as (
    select
      count(*)::int as leads,
      count(*) filter (where so.telegram_message_id is not null)::int as tg_delivered,
      count(*) filter (where so.is_tg_pending)::int as tg_pending,
      count(*) filter (where so.is_tg_lost)::int as tg_lost,
      count(*) filter (where so.placed_at is not null)::int as placed,
      count(*) filter (where so.placed_at is not null and so.payment_method = 'cod')::int as cod_cnt,
      count(*) filter (where so.placed_at is not null and so.payment_method = 'atmos_full')::int as full_cnt,
      count(*) filter (where so.placed_at is not null and so.payment_method = 'atmos_prepay')::int as prepay_cnt
    from scoped_orders so
  )
  select jsonb_build_object(
    'leads', oc.leads,
    'tg_delivered', oc.tg_delivered,
    'tg_pending', oc.tg_pending,
    'tg_lost', oc.tg_lost,
    'lost_orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'number', lr.number,
        'created_at', lr.created_at,
        'status', lr.status,
        'attempts', lr.attempts,
        'last_error', lr.last_error
      ))
      from lost_rows lr
    ), '[]'::jsonb),
    'lead_tg_sec', jsonb_build_object(
      'p50', lts.p50,
      'p95', lts.p95,
      'max', lts.max_sec,
      'n', lts.n,
      'unknown', lts.unknown
    ),
    'abandon', jsonb_build_object(
      'lead', jsonb_build_object(
        'n', als.n,
        'p50', als.p50,
        'p95', als.p95,
        'max', als.max_sec,
        'over_limit', als.over_limit,
        'unknown', als.unknown
      ),
      'payment', jsonb_build_object(
        'n', aps.n,
        'p50', aps.p50,
        'p95', aps.p95,
        'max', aps.max_sec,
        'over_limit', aps.over_limit,
        'unknown', aps.unknown
      )
    ),
    'placed', oc.placed,
    'by_method', jsonb_build_object(
      'cod', oc.cod_cnt,
      'atmos_full', oc.full_cnt,
      'atmos_prepay', oc.prepay_cnt
    ),
    'online_share_pct', case
      when oc.placed = 0 then null
      else round(((oc.full_cnt + oc.prepay_cnt)::numeric * 100.0) / oc.placed, 1)
    end
  )
  into v_result
  from order_counts oc, lead_tg_stats lts, ab_lead_stats als, ab_pay_stats aps;

  return v_result;
end;
$$;

revoke all on function public.pilot_metrics(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.pilot_metrics(uuid, timestamptz, timestamptz) to service_role;

-- 4) telegram_connect: 0007 dan aynan ko'chirish + ops_chat_id teskari tekshiruvi
create or replace function public.telegram_connect(
  p_code text,
  p_chat_id bigint,
  p_update_id bigint default null
)
returns table (
  workspace_id uuid,
  workspace_name text,
  changed boolean,
  duplicate boolean,
  already_connected boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws_id uuid;
  v_ws_name text;
begin
  if p_update_id is not null then
    insert into public.telegram_updates (update_id)
    values (p_update_id)
    on conflict (update_id) do nothing;

    if not found then
      return query select null::uuid, null::text, false, true, false;
      return;
    end if;
  end if;

  select w.id, w.name
  into v_ws_id, v_ws_name
  from public.workspaces w
  where w.telegram_connect_code = p_code
  for update;

  if not found then
    return query select null::uuid, null::text, false, false, false;
    return;
  end if;

  if exists (
    select 1
    from public.workspaces other
    where other.telegram_chat_id = p_chat_id
      and other.id <> v_ws_id
  ) or exists (
    select 1
    from public.platform_settings ps
    where ps.ops_chat_id = p_chat_id
  ) then
    return query select null::uuid, null::text, false, false, true;
    return;
  end if;

  begin
    update public.workspaces w
    set
      telegram_chat_id = p_chat_id,
      telegram_connect_code = null
    where w.id = v_ws_id;
  exception
    when unique_violation then
      return query select null::uuid, null::text, false, false, true;
      return;
  end;

  return query select v_ws_id, v_ws_name, true, false, false;
end;
$$;

revoke all on function public.telegram_connect(text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.telegram_connect(text, bigint, bigint) to service_role;

-- 5) ops_alert_connect: "Sellera ops" guruhini ulash
create or replace function public.ops_alert_connect(
  p_code text,
  p_chat_id bigint,
  p_update_id bigint default null
)
returns table (
  changed boolean,
  duplicate boolean,
  conflict_workspace boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id smallint;
begin
  if p_update_id is not null then
    insert into public.telegram_updates (update_id)
    values (p_update_id)
    on conflict (update_id) do nothing;

    if not found then
      return query select false, true, false;
      return;
    end if;
  end if;

  if exists (
    select 1
    from public.workspaces w
    where w.telegram_chat_id = p_chat_id
  ) then
    return query select false, false, true;
    return;
  end if;

  select ps.id
  into v_id
  from public.platform_settings ps
  where ps.id = 1
    and ps.ops_connect_code = p_code
    and ps.ops_connect_code_expires_at > now()
  for update;

  if not found then
    return query select false, false, false;
    return;
  end if;

  update public.platform_settings
  set
    ops_chat_id = p_chat_id,
    ops_connect_code = null,
    ops_connect_code_expires_at = null,
    updated_at = now()
  where id = v_id;

  return query select true, false, false;
end;
$$;

revoke all on function public.ops_alert_connect(text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.ops_alert_connect(text, bigint, bigint) to service_role;

-- 6) enqueue_ops_alerts: oxirgi 24 soatdagi muammolarni outbox'ga navbatga qo'yish
create or replace function public.enqueue_ops_alerts(
  p_limit int default 20
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ops_chat_id bigint;
  v_limit int := greatest(coalesce(p_limit, 20), 1);
  v_since timestamptz := now() - interval '24 hours';
  v_total_candidates int := 0;
  v_inserted int := 0;
  v_remaining int := 0;
  v_first_ws_id uuid;
  v_summary_epoch bigint;
begin
  select ps.ops_chat_id
  into v_ops_chat_id
  from public.platform_settings ps
  where ps.id = 1;

  if v_ops_chat_id is null then
    return 0;
  end if;

  create temporary table if not exists tmp_m15_ops_candidates (
    workspace_id uuid not null,
    order_id uuid,
    dedupe_key text not null,
    payload jsonb not null,
    sort_ts timestamptz not null
  ) on commit drop;

  truncate tmp_m15_ops_candidates;

  -- A) lost_lead: pilot_metrics bilan bir xil is_order_tg_lost ta'rifi
  insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
  select
    o.workspace_id,
    o.id,
    'ops:lost:' || o.id::text,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'lost_lead',
      'order_number', o.number,
      'shop_slug', w.slug
    ),
    o.created_at
  from public.orders o
  join public.workspaces w on w.id = o.workspace_id
  left join public.outbox ob_new on ob_new.dedupe_key = 'tg:new:' || o.id::text
  where o.created_at >= v_since
    and public.is_order_tg_lost(o.telegram_message_id, o.created_at, ob_new.status)
    and not exists (
      select 1 from public.outbox ex where ex.dedupe_key = 'ops:lost:' || o.id::text
    );

  -- B) outbox_dead: ops_alert dan tashqari dead yozuvlar
  insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
  select
    ob.workspace_id,
    ob.order_id,
    'ops:dead:' || ob.id::text,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'outbox_dead',
      'topic', ob.topic,
      'attempts', ob.attempts,
      'shop_slug', w.slug,
      'order_number', o.number
    ),
    ob.created_at
  from public.outbox ob
  join public.workspaces w on w.id = ob.workspace_id
  left join public.orders o on o.id = ob.order_id
  where ob.created_at >= v_since
    and ob.status = 'dead'
    and coalesce(ob.payload ->> 'kind', '') <> 'ops_alert'
    and not exists (
      select 1 from public.outbox ex where ex.dedupe_key = 'ops:dead:' || ob.id::text
    );

  -- C) abandon_slow: lead guruhida kechikish > 240 s
  insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
  select
    o.workspace_id,
    o.id,
    'ops:abslow:' || o.id::text,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'abandon_slow',
      'order_number', o.number,
      'shop_slug', w.slug,
      'delay_sec', round(extract(epoch from (ab.min_done_at - o.created_at)))::int
    ),
    o.created_at
  from public.orders o
  join public.workspaces w on w.id = o.workspace_id
  cross join lateral (
    select oe.from_value
    from public.order_events oe
    where oe.order_id = o.id
      and oe.type = 'stage'
      and oe.to_value = 'abandoned'
    order by oe.id asc
    limit 1
  ) first_ev
  cross join lateral (
    select min(ob_ab.done_at) as min_done_at
    from public.outbox ob_ab
    where ob_ab.order_id = o.id
      and ob_ab.topic = 'telegram.edit'
      and ob_ab.payload ->> 'stage' = 'abandoned'
  ) ab
  where o.created_at >= v_since
    and o.abandoned_at is not null
    and first_ev.from_value in ('lead_captured', 'checkout_opened')
    and ab.min_done_at is not null
    and extract(epoch from (ab.min_done_at - o.created_at)) > 240
    and not exists (
      select 1 from public.outbox ex where ex.dedupe_key = 'ops:abslow:' || o.id::text
    );

  select count(*)::int into v_total_candidates from tmp_m15_ops_candidates;
  if v_total_candidates = 0 then
    return 0;
  end if;

  with picked as (
    select workspace_id, order_id, dedupe_key, payload
    from tmp_m15_ops_candidates
    order by sort_ts desc, dedupe_key asc
    limit v_limit
  ),
  ins as (
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    select workspace_id, 'telegram.send', order_id, payload, dedupe_key
    from picked
    on conflict (dedupe_key) do nothing
    returning 1
  )
  select count(*)::int into v_inserted from ins;

  v_remaining := v_total_candidates - v_limit;
  if v_remaining > 0 then
    select workspace_id into v_first_ws_id
    from tmp_m15_ops_candidates
    order by sort_ts desc
    limit 1;

    v_summary_epoch := floor(extract(epoch from now()) / 300)::bigint;
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      v_first_ws_id,
      'telegram.send',
      null,
      jsonb_build_object(
        'kind', 'ops_alert',
        'alert', 'summary',
        'remaining', v_remaining
      ),
      'ops:summary:' || v_summary_epoch::text
    )
    on conflict (dedupe_key) do nothing;
  end if;

  return v_inserted;
end;
$$;

revoke all on function public.enqueue_ops_alerts(int) from public, anon, authenticated;
grant execute on function public.enqueue_ops_alerts(int) to service_role;
