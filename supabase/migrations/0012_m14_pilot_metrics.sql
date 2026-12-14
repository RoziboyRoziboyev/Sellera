-- M14: Pilot o'lchovlari (outbox.done_at, pilot_metrics) va M13 narx invariant tuzatishlari

-- 1) outbox.done_at ustuni (backfill yo'q)
alter table public.outbox
  add column done_at timestamptz;

create index if not exists outbox_order_topic
  on public.outbox (order_id, topic);

-- 2) outbox_complete: 0005 dan aynan ko'chirish + done_at = now()
create or replace function public.outbox_complete(
  p_id bigint,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.outbox
  set
    status = 'done',
    done_at = now(),
    locked_until = null,
    last_error = case when p_note is null then null else left(p_note, 500) end
  where id = p_id;
end;
$$;

revoke all on function public.outbox_complete(bigint, text) from public, anon, authenticated;
grant execute on function public.outbox_complete(bigint, text) to service_role;

-- 3) pilot_metrics: barcha hisob bazada (p_workspace_id = null -> barcha workspace'lar)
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
      (
        o.telegram_message_id is null
        and (
          o.created_at <= now() - interval '5 minutes'
          or ob_new.status = 'dead'
        )
      ) as is_tg_lost,
      (
        o.telegram_message_id is null
        and o.created_at > now() - interval '5 minutes'
        and coalesce(ob_new.status, '') <> 'dead'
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

-- 4) B qism: place_cod_order va start_payment (0011 dan aynan ko'chirish, faqat NULL / is distinct from tuzatishlari)
create or replace function public.place_cod_order(
  p_workspace_id uuid,
  p_order_id uuid,
  p_region text,
  p_district text,
  p_address text,
  p_comment text,
  p_discount_tiyin bigint,
  p_delivery_fee_tiyin bigint,
  p_total_tiyin bigint
)
returns table (
  order_id uuid,
  stage text,
  placed boolean,
  was_abandoned boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_stage text;
  v_payment_method text;
  v_customer_id uuid;
  v_subtotal bigint;
  v_lead_delivery bigint;
  v_was_abandoned boolean;
begin
  select o.id, o.stage, o.payment_method, o.customer_id, o.subtotal_tiyin, o.lead_delivery_fee_tiyin
    into v_id, v_stage, v_payment_method, v_customer_id, v_subtotal, v_lead_delivery
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Idempotentlik: allaqachon placed va cod bo'lsa o'zgarishsiz qaytaradi
  if v_stage = 'placed' and v_payment_method = 'cod' then
    return query select v_id, 'placed'::text, true, false;
    return;
  end if;

  if v_stage not in ('lead_captured', 'checkout_opened', 'payment_started', 'abandoned') then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
  end if;

  if p_discount_tiyin is null
     or p_delivery_fee_tiyin is null
     or p_total_tiyin is null
     or p_delivery_fee_tiyin is distinct from v_lead_delivery
     or p_discount_tiyin < 0
     or p_discount_tiyin > v_subtotal
     or p_total_tiyin is distinct from (v_subtotal - p_discount_tiyin + p_delivery_fee_tiyin) then
    raise exception 'PRICE_MISMATCH' using errcode = 'P0001';
  end if;

  v_was_abandoned := (v_stage = 'abandoned');

  update public.orders o
  set
    stage = 'placed',
    payment_method = 'cod',
    placed_at = coalesce(o.placed_at, now()),
    checkout_opened_at = case
      when v_was_abandoned then coalesce(o.checkout_opened_at, now())
      else o.checkout_opened_at
    end,
    region = p_region,
    district = p_district,
    address = p_address,
    customer_comment = p_comment,
    discount_tiyin = p_discount_tiyin,
    delivery_fee_tiyin = p_delivery_fee_tiyin,
    total_tiyin = p_total_tiyin,
    prepay_tiyin = 0,
    updated_at = now()
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id;

  update public.customers c
  set
    region = p_region,
    district = p_district,
    address = p_address
  where c.id = v_customer_id
    and c.workspace_id = p_workspace_id;

  if v_was_abandoned then
    -- 5.1: abandoned -> checkout_opened ("xaridor qaytib keldi") -> placed
    insert into public.order_events (
      workspace_id,
      order_id,
      type,
      from_value,
      to_value,
      actor,
      data
    )
    values
      (
        p_workspace_id,
        p_order_id,
        'stage',
        'abandoned',
        'checkout_opened',
        'system',
        jsonb_build_object('reason', 'cod_return')
      ),
      (
        p_workspace_id,
        p_order_id,
        'stage',
        'checkout_opened',
        'placed',
        'system',
        jsonb_build_object(
          'payment_method', 'cod',
          'total_tiyin', p_total_tiyin,
          'was_abandoned', true
        )
      );
  else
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
      p_workspace_id,
      p_order_id,
      'stage',
      v_stage,
      'placed',
      'system',
      jsonb_build_object(
        'payment_method', 'cod',
        'total_tiyin', p_total_tiyin
      )
    );
  end if;

  -- 5.2 "placed (COD)": telegram.edit + crm.update (Purchase yuborilmaydi)
  insert into public.outbox (
    workspace_id,
    topic,
    order_id,
    payload,
    dedupe_key
  )
  values
    (
      p_workspace_id,
      'telegram.edit',
      p_order_id,
      jsonb_build_object(
        'order_id', p_order_id,
        'stage', 'placed',
        'payment_method', 'cod'
      ),
      'tg:edit:placed:' || p_order_id::text
    ),
    (
      p_workspace_id,
      'crm.update',
      p_order_id,
      jsonb_build_object(
        'order_id', p_order_id,
        'stage', 'placed',
        'payment_method', 'cod'
      ),
      'crm:upd:placed:' || p_order_id::text
    )
  on conflict (dedupe_key) do nothing;

  if v_was_abandoned then
    insert into public.outbox (
      workspace_id,
      topic,
      order_id,
      payload,
      dedupe_key
    )
    values (
      p_workspace_id,
      'telegram.reply',
      p_order_id,
      jsonb_build_object(
        'order_id', p_order_id,
        'kind', 'late_cod',
        'text', E'🚨 Xaridor o''zi COD rasmiylashtirdi — qo''ng''iroq qilmang'
      ),
      'tg:reply:late:' || p_order_id::text
    )
    on conflict (dedupe_key) do nothing;
  end if;

  return query select v_id, 'placed'::text, true, v_was_abandoned;
end;
$$;

create or replace function public.start_payment(
  p_workspace_id uuid,
  p_order_id uuid,
  p_kind text,
  p_amount_tiyin bigint,
  p_discount_tiyin bigint,
  p_delivery_fee_tiyin bigint,
  p_total_tiyin bigint,
  p_prepay_tiyin bigint,
  p_region text default null,
  p_district text default null,
  p_address text default null,
  p_comment text default null
)
returns table (
  payment_id uuid,
  account_no bigint,
  existing_pending boolean,
  redirect_url text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_existing public.payments%rowtype;
  v_pay_id uuid;
  v_acc_no bigint;
  v_method text;
begin
  if p_kind not in ('full', 'prepay') or p_amount_tiyin <= 0 then
    raise exception 'INVALID_PAYMENT_ARGS' using errcode = '22023';
  end if;

  select *
  into v_order
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_order.stage not in ('lead_captured', 'checkout_opened', 'abandoned', 'payment_started') then
    raise exception 'INVALID_TRANSITION' using errcode = '22023';
  end if;

  -- Qayta bosish: shu summa va turdagi faol pending to'lov bo'lsa o'shani qaytaramiz.
  select *
  into v_existing
  from public.payments p
  where p.order_id = p_order_id
    and p.workspace_id = p_workspace_id
    and p.provider = 'atmos'
    and p.kind = p_kind
    and p.amount_tiyin = p_amount_tiyin
    and p.state = 'pending'
    and p.expires_at > now()
  order by p.created_at desc
  limit 1
  for update;

  if found then
    return query select
      v_existing.id,
      v_existing.account_no,
      true,
      v_existing.provider_payload ->> 'redirect_url';
    return;
  end if;

  if exists (
    select 1
    from public.payments p
    where p.order_id = p_order_id
      and p.workspace_id = p_workspace_id
      and p.provider = 'atmos'
      and p.state = 'created'
      and p.created_at > now() - interval '30 seconds'
  ) then
    raise exception 'PAYMENT_IN_PROGRESS' using errcode = '55P03';
  end if;

  if p_amount_tiyin is null
     or p_discount_tiyin is null
     or p_delivery_fee_tiyin is null
     or p_total_tiyin is null
     or p_prepay_tiyin is null
     or (p_delivery_fee_tiyin is distinct from v_order.lead_delivery_fee_tiyin and p_delivery_fee_tiyin is distinct from 0)
     or (p_delivery_fee_tiyin = 0 and v_order.lead_delivery_fee_tiyin is distinct from 0 and p_kind <> 'full')
     or p_discount_tiyin < 0
     or p_discount_tiyin > v_order.subtotal_tiyin
     or p_total_tiyin is distinct from (v_order.subtotal_tiyin - p_discount_tiyin + p_delivery_fee_tiyin)
     or (p_kind = 'full' and (p_amount_tiyin is distinct from p_total_tiyin or p_prepay_tiyin is distinct from 0))
     or (p_kind = 'prepay' and (p_prepay_tiyin <= 0 or p_prepay_tiyin > p_total_tiyin or p_amount_tiyin is distinct from p_prepay_tiyin)) then
    raise exception 'PRICE_MISMATCH' using errcode = 'P0001';
  end if;

  v_method := case when p_kind = 'full' then 'atmos_full' else 'atmos_prepay' end;

  update public.orders
  set
    payment_method = v_method,
    discount_tiyin = p_discount_tiyin,
    delivery_fee_tiyin = p_delivery_fee_tiyin,
    total_tiyin = p_total_tiyin,
    prepay_tiyin = p_prepay_tiyin,
    region = coalesce(nullif(btrim(p_region), ''), region),
    district = coalesce(nullif(btrim(p_district), ''), district),
    address = coalesce(nullif(btrim(p_address), ''), address),
    customer_comment = coalesce(nullif(btrim(p_comment), ''), customer_comment),
    updated_at = now()
  where id = p_order_id
    and workspace_id = p_workspace_id;

  insert into public.payments (
    workspace_id,
    order_id,
    provider,
    kind,
    amount_tiyin,
    state,
    expires_at
  )
  values (
    p_workspace_id,
    p_order_id,
    'atmos',
    p_kind,
    p_amount_tiyin,
    'created',
    now() + interval '24 hours'
  )
  returning id, payments.account_no into v_pay_id, v_acc_no;

  return query select v_pay_id, v_acc_no, false, null::text;
end;
$$;

revoke all on function public.place_cod_order(
  uuid, uuid, text, text, text, text, bigint, bigint, bigint
) from public, anon, authenticated;
grant execute on function public.place_cod_order(
  uuid, uuid, text, text, text, text, bigint, bigint, bigint
) to service_role;

revoke all on function public.start_payment(
  uuid, uuid, text, bigint, bigint, bigint, bigint, bigint, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.start_payment(
  uuid, uuid, text, bigint, bigint, bigint, bigint, bigint, text, text, text, text
) to service_role;
