-- M25: Operator tasdiqlagan lid COD buyurtmaga aylanadi + enqueue_ops_alert p_action.

-- 1) apply_telegram_action: 0019 dagi 6-parametrli imzo o'zgarmaydi.
--    Faqat 'confirm' bo'limi kengayadi; qolgan barcha bo'limlar 0019 bilan aynan bir xil.
create or replace function public.apply_telegram_action(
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
  v_delivery_fee bigint;
  v_discount bigint;
  v_total bigint;
  v_result_stage text;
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

    if v_order.stage = 'payment_started' then
      raise exception 'PAYMENT_IN_PROGRESS' using errcode = '55P03';
    end if;

    v_to_status := 'confirmed';

    if v_order.stage = 'placed' then
      v_result_stage := v_order.stage;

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
    elsif v_order.stage in ('lead_captured', 'checkout_opened', 'abandoned') then
      if v_order.paid_tiyin > 0 then
        raise exception 'ALREADY_PAID_PARTIAL' using errcode = '22023';
      end if;

      v_delivery_fee := v_order.lead_delivery_fee_tiyin;
      v_discount := 0;
      v_total := v_order.subtotal_tiyin - v_discount + v_delivery_fee;

      if v_order.subtotal_tiyin < 0
        or v_delivery_fee < 0
        or v_total < 0
        or v_total <> (v_order.subtotal_tiyin - v_discount + v_delivery_fee)
      then
        raise exception 'PRICE_MISMATCH' using errcode = '22023';
      end if;

      v_result_stage := 'placed';

      update public.orders u
      set
        stage = 'placed',
        payment_method = 'cod',
        placed_at = coalesce(u.placed_at, now()),
        delivery_fee_tiyin = v_delivery_fee,
        discount_tiyin = v_discount,
        prepay_tiyin = 0,
        total_tiyin = v_total,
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
      values
        (
          p_workspace_id,
          p_order_id,
          'stage',
          v_order.stage,
          'placed',
          p_actor,
          jsonb_build_object('payment_method', 'cod', 'via', 'operator', 'total_tiyin', v_total)
        ),
        (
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
          jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'confirmed', 'stage', 'placed', 'payment_method', 'cod'),
          'tg:edit:confirmed:' || p_order_id::text
        ),
        (
          p_workspace_id,
          'crm.update',
          p_order_id,
          jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'confirmed', 'stage', 'placed', 'payment_method', 'cod'),
          'crm:upd:confirmed:' || p_order_id::text
        )
      on conflict (dedupe_key) do nothing;
    else
      raise exception 'INVALID_TRANSITION' using errcode = '22023';
    end if;

    return query select true, false, v_order.fulfillment_status, v_to_status, v_result_stage, v_order.payment_status;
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

-- 2) enqueue_ops_alert: p_action ('deliver' | 'confirm', default 'deliver') qo'shildi.
--    Eski 3-parametrli chaqiruvlar default bilan uzluksiz ishlaydi.
drop function if exists public.enqueue_ops_alert(uuid, uuid, text);

create function public.enqueue_ops_alert(
  p_workspace_id uuid,
  p_order_id uuid,
  p_alert text,
  p_action text default 'deliver'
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

  if p_action is null or p_action not in ('deliver', 'confirm') then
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
      'action', p_action,
      'order_number', v_order_number,
      'shop_slug', v_shop_slug
    ),
    'ops:price_mismatch:' || p_order_id::text
  )
  on conflict (dedupe_key) do nothing;

  return found;
end;
$$;

revoke all on function public.enqueue_ops_alert(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.enqueue_ops_alert(uuid, uuid, text, text) to service_role;

insert into public.schema_migrations (version, name)
values (20, '0020_m25_operator_cod')
on conflict (version) do nothing;
