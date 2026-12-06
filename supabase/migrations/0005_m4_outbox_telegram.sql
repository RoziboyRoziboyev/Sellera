-- M4: Outbox worker, Telegram guruh ulash, xabarlar va callback amallari.
-- 0001..0004 migratsiyalari o'zgartirilmaydi.

-- ============ TELEGRAM UPDATES DEDUPE ============
create table public.telegram_updates (
  update_id bigint primary key,
  received_at timestamptz not null default now()
);

create index telegram_updates_received_at on public.telegram_updates (received_at);

alter table public.telegram_updates enable row level security;
-- Siyosat yo'q = faqat service_role o'qiydi va yozadi.

create or replace function public.telegram_updates_cleanup()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
begin
  delete from public.telegram_updates
  where received_at < now() - interval '7 days';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- ============ RATE LIMIT CLEANUP NI CRON GA O'TKAZISH ============
-- 0003 dagi random() < 0.01 tozalashni olib tashlaymiz; endi pg_cron tozalaydi.
create or replace function public.rate_limit_hit(
  p_key text,
  p_window_sec int,
  p_max int
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window_start timestamptz;
  v_expires_at timestamptz;
  v_count int;
begin
  if p_window_sec <= 0 or p_max <= 0 then
    raise exception 'INVALID_RATE_LIMIT_ARGS' using errcode = '22023';
  end if;

  v_window_start := to_timestamp(
    floor(extract(epoch from now()) / p_window_sec) * p_window_sec
  );
  v_expires_at := v_window_start + make_interval(secs => p_window_sec);

  insert into public.rate_limits as rl (key, window_start, count, expires_at)
  values (p_key, v_window_start, 1, v_expires_at)
  on conflict (key, window_start) do update
    set count = rl.count + 1
  returning rl.count into v_count;

  return v_count <= p_max;
end;
$$;

-- ============ OUTBOX RPC FUNKSIYALARI ============
create or replace function public.outbox_claim(
  p_topics text[],
  p_limit int default 20,
  p_lock_sec int default 60,
  p_ids bigint[] default null
)
returns setof public.outbox
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with picked as (
    select o.id
    from public.outbox o
    where o.topic = any(p_topics)
      and (p_ids is null or o.id = any(p_ids))
      and (
        (o.status = 'pending' and o.next_attempt_at <= now())
        or (o.status = 'processing' and (o.locked_until is null or o.locked_until < now()))
      )
    order by o.id asc
    limit greatest(1, least(coalesce(p_limit, 20), 200))
    for update skip locked
  )
  update public.outbox o
  set
    status = 'processing',
    locked_until = now() + make_interval(secs => greatest(5, coalesce(p_lock_sec, 60)))
  from picked
  where o.id = picked.id
  returning o.*;
end;
$$;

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
    locked_until = null,
    last_error = case when p_note is null then null else left(p_note, 500) end
  where id = p_id;
end;
$$;

create or replace function public.outbox_fail(
  p_id bigint,
  p_error text,
  p_retry_after_sec int default null,
  p_count_attempt boolean default true,
  p_force_dead boolean default false
)
returns table (
  status text,
  attempts int,
  next_attempt_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.outbox%rowtype;
  v_attempts int;
  v_next timestamptz;
  v_status text;
  v_err text;
begin
  select *
  into v_row
  from public.outbox o
  where o.id = p_id
  for update;

  if not found then
    return;
  end if;

  v_err := left(coalesce(p_error, 'Noma''lum xato'), 2000);

  if p_force_dead then
    v_attempts := case when p_count_attempt then v_row.attempts + 1 else v_row.attempts end;
    v_status := 'dead';
    v_next := v_row.next_attempt_at;
  elsif not p_count_attempt and v_row.created_at <= now() - interval '24 hours' then
    -- Cheksiz defer bo'lishining oldini olish: 24 soatdan keyin dead.
    v_attempts := v_row.attempts;
    v_status := 'dead';
    v_next := v_row.next_attempt_at;
    v_err := 'message_id kutish muddati tugadi';
  elsif p_retry_after_sec is not null then
    v_attempts := case when p_count_attempt then v_row.attempts + 1 else v_row.attempts end;
    if v_attempts >= 8 then
      v_status := 'dead';
      v_next := v_row.next_attempt_at;
    else
      v_status := 'pending';
      v_next := now() + make_interval(secs => greatest(1, p_retry_after_sec));
    end if;
  else
    v_attempts := case when p_count_attempt then v_row.attempts + 1 else v_row.attempts end;
    if v_attempts >= 8 then
      v_status := 'dead';
      v_next := v_row.next_attempt_at;
    else
      v_status := 'pending';
      v_next := now() + make_interval(mins => least(power(2, least(v_row.attempts, 6))::int, 60));
    end if;
  end if;

  update public.outbox
  set
    status = v_status,
    attempts = v_attempts,
    next_attempt_at = v_next,
    locked_until = null,
    last_error = v_err
  where id = p_id;

  return query select v_status, v_attempts, v_next;
end;
$$;

-- ============ TELEGRAM GURUHNI ULASH VA HARAKATLAR ============
create or replace function public.telegram_connect(
  p_code text,
  p_chat_id bigint,
  p_update_id bigint default null
)
returns table (
  workspace_id uuid,
  workspace_name text,
  changed boolean,
  duplicate boolean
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
      return query select null::uuid, null::text, false, true;
      return;
    end if;
  end if;

  select w.id, w.name
  into v_ws_id, v_ws_name
  from public.workspaces w
  where w.telegram_connect_code = p_code
  for update;

  if not found then
    return query select null::uuid, null::text, false, false;
    return;
  end if;

  update public.workspaces
  set
    telegram_chat_id = p_chat_id,
    telegram_connect_code = null
  where id = v_ws_id;

  return query select v_ws_id, v_ws_name, true, false;
end;
$$;

create or replace function public.telegram_migrate_chat(
  p_old_chat_id bigint,
  p_new_chat_id bigint,
  p_update_id bigint default null
)
returns table (
  workspace_id uuid,
  changed boolean,
  duplicate boolean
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
      return query select null::uuid, false, true;
      return;
    end if;
  end if;

  update public.workspaces
  set telegram_chat_id = p_new_chat_id
  where telegram_chat_id = p_old_chat_id
  returning id into v_ws_id;

  if not found then
    return query select null::uuid, false, false;
    return;
  end if;

  return query select v_ws_id, true, false;
end;
$$;

create or replace function public.set_telegram_message_id(
  p_workspace_id uuid,
  p_order_id uuid,
  p_message_id bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.orders
  set
    telegram_message_id = p_message_id,
    updated_at = now()
  where id = p_order_id
    and workspace_id = p_workspace_id;
end;
$$;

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
      'telegram_call',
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

    update public.orders
    set
      fulfillment_status = 'confirmed',
      confirmed_at = coalesce(confirmed_at, now()),
      updated_at = now()
    where id = p_order_id
      and workspace_id = p_workspace_id;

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

  -- cancel: new | confirmed -> cancelled
  if v_order.fulfillment_status = 'cancelled' then
    return query select false, false, 'cancelled'::text, 'cancelled'::text, v_order.stage, v_order.payment_status;
    return;
  end if;

  v_to_status := 'cancelled';

  update public.orders
  set
    fulfillment_status = 'cancelled',
    updated_at = now()
  where id = p_order_id
    and workspace_id = p_workspace_id;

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

-- ============ RUXSATLAR ============
revoke all on function public.telegram_updates_cleanup() from public, anon, authenticated;
grant execute on function public.telegram_updates_cleanup() to service_role;

revoke all on function public.rate_limit_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, int, int) to service_role;

revoke all on function public.outbox_claim(text[], int, int, bigint[]) from public, anon, authenticated;
grant execute on function public.outbox_claim(text[], int, int, bigint[]) to service_role;

revoke all on function public.outbox_complete(bigint, text) from public, anon, authenticated;
grant execute on function public.outbox_complete(bigint, text) to service_role;

revoke all on function public.outbox_fail(bigint, text, int, boolean, boolean) from public, anon, authenticated;
grant execute on function public.outbox_fail(bigint, text, int, boolean, boolean) to service_role;

revoke all on function public.telegram_connect(text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.telegram_connect(text, bigint, bigint) to service_role;

revoke all on function public.telegram_migrate_chat(bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.telegram_migrate_chat(bigint, bigint, bigint) to service_role;

revoke all on function public.set_telegram_message_id(uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.set_telegram_message_id(uuid, uuid, bigint) to service_role;

revoke all on function public.apply_telegram_action(uuid, uuid, text, text, bigint) from public, anon, authenticated;
grant execute on function public.apply_telegram_action(uuid, uuid, text, text, bigint) to service_role;
