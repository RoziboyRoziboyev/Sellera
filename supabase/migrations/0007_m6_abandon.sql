-- M6: Abandon cron (abandon_stale_orders) + M4 kuzatuvlari (telegram_action, cancel himoyasi, yagona chat_id).
-- 0001..0006 migratsiyalari o'zgartirilmaydi.

-- ============ 1. ABANDON STALE ORDERS ============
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

-- ============ 2. M4 KUZATUVI: TELEGRAM_ACTION & CANCEL HIMOYASI ============
update public.order_events
set
  type = 'telegram_action',
  data = coalesce(data, '{}'::jsonb) || '{"action":"call"}'::jsonb
where type = 'telegram_call';

create or replace function public.apply_telegram_action(
  p_workspace_id uuid,
  p_order_id uuid,
  p_action text,
  p_actor text,
  p_update_id bigint default null
)
returns table (
  changed boolean,
  duplicate boolean,
  from_status text,
  to_status text,
  stage text,
  payment_status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_event_id bigint;
  v_to_status text;
begin
  if p_action not in ('call', 'confirm', 'cancel') then
    raise exception 'INVALID_TELEGRAM_ACTION' using errcode = '22023';
  end if;

  if p_update_id is not null then
    insert into public.telegram_updates (update_id)
    values (p_update_id)
    on conflict (update_id) do nothing;

    if not found then
      return query select false, true, null::text, null::text, null::text, null::text;
      return;
    end if;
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

  if p_action = 'call' then
    if v_order.fulfillment_status <> 'new' then
      return query select false, false, v_order.fulfillment_status, v_order.fulfillment_status, v_order.stage, v_order.payment_status;
      return;
    end if;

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
      'telegram_action',
      v_order.fulfillment_status,
      v_order.fulfillment_status,
      p_actor,
      jsonb_build_object('action', 'call')
    )
    returning id into v_event_id;

    insert into public.outbox (
      workspace_id,
      topic,
      order_id,
      payload,
      dedupe_key
    )
    values (
      p_workspace_id,
      'telegram.edit',
      p_order_id,
      jsonb_build_object('order_id', p_order_id, 'action', 'call', 'event_id', v_event_id),
      'tg:edit:call:' || p_order_id::text || ':' || v_event_id::text
    )
    on conflict (dedupe_key) do nothing;

    return query select true, false, v_order.fulfillment_status, v_order.fulfillment_status, v_order.stage, v_order.payment_status;
    return;
  end if;

  if p_action = 'confirm' then
    if v_order.fulfillment_status <> 'new' then
      return query select false, false, v_order.fulfillment_status, v_order.fulfillment_status, v_order.stage, v_order.payment_status;
      return;
    end if;
    v_to_status := 'confirmed';

    update public.orders u
    set
      fulfillment_status = 'confirmed',
      confirmed_at = coalesce(u.confirmed_at, now()),
      updated_at = now()
    where u.id = p_order_id
      and u.workspace_id = p_workspace_id;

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
      'fulfillment',
      v_order.fulfillment_status,
      v_to_status,
      p_actor,
      jsonb_build_object('action', 'confirm')
    );

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values
      (
        p_workspace_id,
        'telegram.edit',
        p_order_id,
        jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'confirmed'),
        'tg:edit:confirmed:' || p_order_id::text
      ),
      (
        p_workspace_id,
        'crm.update',
        p_order_id,
        jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'confirmed'),
        'crm:upd:confirmed:' || p_order_id::text
      )
    on conflict (dedupe_key) do nothing;

    return query select true, false, v_order.fulfillment_status, v_to_status, v_order.stage, v_order.payment_status;
    return;
  end if;

  -- cancel: allaqachon cancelled bo'lsa idempotent (changed=false);
  -- faqat new | confirmed dan cancelled ga ruxsat; shipped/delivered/returned -> INVALID_TRANSITION.
  if v_order.fulfillment_status = 'cancelled' then
    return query select false, false, 'cancelled'::text, 'cancelled'::text, v_order.stage, v_order.payment_status;
    return;
  end if;

  if v_order.fulfillment_status not in ('new', 'confirmed') then
    raise exception 'INVALID_TRANSITION' using errcode = '22023';
  end if;

  v_to_status := 'cancelled';

  update public.orders u
  set
    fulfillment_status = 'cancelled',
    updated_at = now()
  where u.id = p_order_id
    and u.workspace_id = p_workspace_id;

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
    'fulfillment',
    v_order.fulfillment_status,
    v_to_status,
    p_actor,
    jsonb_build_object('action', 'cancel')
  );

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values
    (
      p_workspace_id,
      'telegram.edit',
      p_order_id,
      jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'cancelled'),
      'tg:edit:cancelled:' || p_order_id::text
    ),
    (
      p_workspace_id,
      'crm.update',
      p_order_id,
      jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'cancelled'),
      'crm:upd:cancelled:' || p_order_id::text
    )
  on conflict (dedupe_key) do nothing;

  return query select true, false, v_order.fulfillment_status, v_to_status, v_order.stage, v_order.payment_status;
end;
$$;

-- ============ 3. M4 KUZATUVI: BITTA TELEGRAM GURUH = BITTA WORKSPACE ============
do $$
begin
  if exists (
    select 1
    from public.workspaces
    where telegram_chat_id is not null
    group by telegram_chat_id
    having count(*) > 1
  ) then
    raise exception 'DUPLICATE_TELEGRAM_CHAT: Bir xil telegram_chat_id bir nechta workspace ga biriktirilgan';
  end if;
end $$;

create unique index workspaces_telegram_chat_id_uniq
  on public.workspaces (telegram_chat_id)
  where telegram_chat_id is not null;

drop function if exists public.telegram_connect(text, bigint, bigint);
create function public.telegram_connect(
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

drop function if exists public.telegram_migrate_chat(bigint, bigint, bigint);
create function public.telegram_migrate_chat(
  p_old_chat_id bigint,
  p_new_chat_id bigint,
  p_update_id bigint default null
)
returns table (
  workspace_id uuid,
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
begin
  if p_update_id is not null then
    insert into public.telegram_updates (update_id)
    values (p_update_id)
    on conflict (update_id) do nothing;

    if not found then
      return query select null::uuid, false, true, false;
      return;
    end if;
  end if;

  select w.id
  into v_ws_id
  from public.workspaces w
  where w.telegram_chat_id = p_old_chat_id
  for update;

  if not found then
    return query select null::uuid, false, false, false;
    return;
  end if;

  if exists (
    select 1
    from public.workspaces other
    where other.telegram_chat_id = p_new_chat_id
      and other.id <> v_ws_id
  ) then
    return query select null::uuid, false, false, true;
    return;
  end if;

  begin
    update public.workspaces w
    set telegram_chat_id = p_new_chat_id
    where w.id = v_ws_id;
  exception
    when unique_violation then
      return query select null::uuid, false, false, true;
      return;
  end;

  return query select v_ws_id, true, false, false;
end;
$$;

-- ============ RUXSATLAR ============
revoke all on function public.abandon_stale_orders(int, timestamptz) from public, anon, authenticated;
grant execute on function public.abandon_stale_orders(int, timestamptz) to service_role;

revoke all on function public.apply_telegram_action(uuid, uuid, text, text, bigint) from public, anon, authenticated;
grant execute on function public.apply_telegram_action(uuid, uuid, text, text, bigint) to service_role;

revoke all on function public.telegram_connect(text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.telegram_connect(text, bigint, bigint) to service_role;

revoke all on function public.telegram_migrate_chat(bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.telegram_migrate_chat(bigint, bigint, bigint) to service_role;
