-- M24: Operator konteksti — mijoz tarixi indekslari va bekor qilish sababi (2 bosqichli Telegram bekor qilish).

-- 1) orders.cancel_reason ustuni va tekshiruvlar
alter table public.orders
  add column if not exists cancel_reason text
    check (cancel_reason in ('no_answer', 'refused', 'expensive', 'duplicate', 'other'));

alter table public.orders
  drop constraint if exists orders_cancel_reason_only_when_cancelled;

alter table public.orders
  add constraint orders_cancel_reason_only_when_cancelled
    check (cancel_reason is null or fulfillment_status = 'cancelled');

-- 2) Indekslar: mijoz tarixi va bekor qilish sabablari statistikasi
create index if not exists orders_ws_customer_created
  on public.orders (workspace_id, customer_id, created_at desc);

create index if not exists orders_ws_cancelled_created
  on public.orders (workspace_id, created_at desc)
  where fulfillment_status = 'cancelled';

-- 3) apply_telegram_action: eski 5-parametrli imzoni olib tashlash va 6-parametrli yangisini yaratish
drop function if exists public.apply_telegram_action(uuid, uuid, text, text, bigint);

create function public.apply_telegram_action(
  p_workspace_id uuid,
  p_order_id uuid,
  p_action text,
  p_actor text,
  p_update_id bigint default null,
  p_cancel_reason text default null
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
  if p_action not in ('call', 'confirm', 'cancel', 'cancel_ask', 'cancel_back') then
    raise exception 'INVALID_TELEGRAM_ACTION' using errcode = '22023';
  end if;

  if p_action = 'cancel' and (
    p_cancel_reason is null
    or p_cancel_reason not in ('no_answer', 'refused', 'expensive', 'duplicate', 'other')
  ) then
    raise exception 'INVALID_CANCEL_REASON' using errcode = '22023';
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

  if p_action in ('cancel_ask', 'cancel_back') then
    if v_order.fulfillment_status not in ('new', 'confirmed') then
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
      jsonb_build_object('action', p_action)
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
      jsonb_build_object('order_id', p_order_id, 'action', p_action, 'event_id', v_event_id),
      'tg:edit:' || p_action || ':' || p_order_id::text || ':' || v_event_id::text
    )
    on conflict (dedupe_key) do nothing;

    return query select true, false, v_order.fulfillment_status, v_order.fulfillment_status, v_order.stage, v_order.payment_status;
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
    cancel_reason = p_cancel_reason,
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
    jsonb_build_object('action', 'cancel', 'reason', p_cancel_reason)
  );

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values
    (
      p_workspace_id,
      'telegram.edit',
      p_order_id,
      jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'cancelled', 'cancel_reason', p_cancel_reason),
      'tg:edit:cancelled:' || p_order_id::text
    ),
    (
      p_workspace_id,
      'crm.update',
      p_order_id,
      jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'cancelled', 'cancel_reason', p_cancel_reason),
      'crm:upd:cancelled:' || p_order_id::text
    )
  on conflict (dedupe_key) do nothing;

  return query select true, false, v_order.fulfillment_status, v_to_status, v_order.stage, v_order.payment_status;
end;
$$;

revoke all on function public.apply_telegram_action(uuid, uuid, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.apply_telegram_action(uuid, uuid, text, text, bigint, text) to service_role;

insert into public.schema_migrations (version, name)
values (19, '0019_m24_operator_context')
on conflict (version) do nothing;
