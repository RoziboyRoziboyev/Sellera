-- M16: COD buyurtma yakuni (shipped -> delivered / returned), ikki marta bosish va vykup o'lchovi

-- 1) orders jadvaliga yetkazish bosqichlari vaqti
alter table public.orders add column if not exists shipped_at timestamptz;
alter table public.orders add column if not exists delivered_at timestamptz;
alter table public.orders add column if not exists returned_at timestamptz;

-- 2) apply_fulfillment_action: Telegram guruhi va asoschi paneli uchun fulfillment o'tishlari
create or replace function public.apply_fulfillment_action(
  p_workspace_id uuid,
  p_order_id uuid,
  p_action text,
  p_actor text,
  p_actor_tg_id bigint default null,
  p_update_id bigint default null
)
returns table (
  changed boolean,
  duplicate boolean,
  armed boolean,
  from_status text,
  to_status text,
  payment_status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_order public.orders%rowtype;
  v_cash_amount bigint;
  v_new_paid bigint;
  v_new_cod bigint;
  v_new_pay_status text;
  v_delivered_at timestamptz;
  v_created_cash boolean := false;
begin
  if p_action not in ('ship', 'deliver', 'return') then
    raise exception 'INVALID_FULFILLMENT_ACTION' using errcode = '22023';
  end if;

  if p_actor_tg_id is null and coalesce(p_actor, '') not like 'admin:%' then
    raise exception 'INVALID_FULFILLMENT_ACTION' using errcode = '22023';
  end if;

  -- 1. Telegram update dedupe
  if p_update_id is not null then
    insert into public.telegram_updates (update_id)
    values (p_update_id)
    on conflict (update_id) do nothing;

    if not found then
      return query select false, true, false, null::text, null::text, null::text;
      return;
    end if;
  end if;

  -- 2. Buyurtmani qulflash (orders -> payments tartibi)
  select *
  into v_order
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- 3. Holat tekshiruvi
  if p_action = 'ship' then
    if v_order.stage <> 'placed' or v_order.fulfillment_status <> 'confirmed' then
      return query select false, false, false, v_order.fulfillment_status, v_order.fulfillment_status, v_order.payment_status;
      return;
    end if;
  else
    if v_order.stage <> 'placed' or v_order.fulfillment_status <> 'shipped' then
      return query select false, false, false, v_order.fulfillment_status, v_order.fulfillment_status, v_order.payment_status;
      return;
    end if;
  end if;

  -- 4. Telegram'da deliver/return uchun ikki marta bosish (30 soniya, bir xil tg_id)
  if p_action in ('deliver', 'return') and p_actor_tg_id is not null then
    if not exists (
      select 1
      from public.order_events oe
      where oe.order_id = p_order_id
        and oe.workspace_id = p_workspace_id
        and oe.type = 'telegram_action'
        and oe.data ->> 'action' = p_action || '_arm'
        and (oe.data ->> 'tg_id')::bigint = p_actor_tg_id
        and oe.created_at >= v_now - interval '30 seconds'
    ) then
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
        jsonb_build_object('action', p_action || '_arm', 'tg_id', p_actor_tg_id)
      );

      return query select false, false, true, v_order.fulfillment_status, v_order.fulfillment_status, v_order.payment_status;
      return;
    end if;
  end if;

  -- 5. Amal bajarilishi
  if p_action = 'ship' then
    update public.orders u
    set
      fulfillment_status = 'shipped',
      shipped_at = coalesce(u.shipped_at, v_now),
      updated_at = v_now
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
      'shipped',
      p_actor,
      jsonb_build_object('action', 'ship')
    );

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values
      (
        p_workspace_id,
        'telegram.edit',
        p_order_id,
        jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'shipped'),
        'tg:edit:shipped:' || p_order_id::text
      ),
      (
        p_workspace_id,
        'crm.update',
        p_order_id,
        jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'shipped'),
        'crm:upd:shipped:' || p_order_id::text
      )
    on conflict (dedupe_key) do nothing;

    return query select true, false, false, v_order.fulfillment_status, 'shipped'::text, v_order.payment_status;
    return;
  end if;

  if p_action = 'deliver' then
    -- orders -> payments qulflash tartibi
    perform 1
    from public.payments p
    where p.order_id = p_order_id
      and p.workspace_id = p_workspace_id
    for update;

    if exists (
      select 1
      from public.payments p
      where p.order_id = p_order_id
        and p.workspace_id = p_workspace_id
        and p.provider = 'atmos'
        and p.state in ('created', 'pending')
    ) then
      raise exception 'PAYMENT_IN_PROGRESS' using errcode = 'P0001';
    end if;

    if v_order.payment_status <> 'paid' then
      v_cash_amount := v_order.total_tiyin - v_order.paid_tiyin;
      if v_cash_amount <= 0 or v_cash_amount <> v_order.cod_tiyin then
        raise exception 'PRICE_MISMATCH' using errcode = '22023';
      end if;

      insert into public.payments (
        workspace_id,
        order_id,
        provider,
        kind,
        amount_tiyin,
        state,
        paid_at
      )
      values (
        p_workspace_id,
        p_order_id,
        'cash',
        'cod_remainder',
        v_cash_amount,
        'paid',
        v_now
      );

      update public.orders u
      set
        fulfillment_status = 'delivered',
        delivered_at = coalesce(u.delivered_at, v_now),
        payment_status = 'paid',
        paid_tiyin = u.total_tiyin,
        paid_at = coalesce(u.paid_at, v_now),
        updated_at = v_now
      where u.id = p_order_id
        and u.workspace_id = p_workspace_id
      returning u.delivered_at, u.paid_tiyin, u.cod_tiyin, u.payment_status
      into v_delivered_at, v_new_paid, v_new_cod, v_new_pay_status;

      if v_new_paid <> v_order.total_tiyin or v_new_cod <> 0 then
        raise exception 'PRICE_MISMATCH' using errcode = '22023';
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
      values
        (
          p_workspace_id,
          p_order_id,
          'fulfillment',
          v_order.fulfillment_status,
          'delivered',
          p_actor,
          jsonb_build_object('action', 'deliver')
        ),
        (
          p_workspace_id,
          p_order_id,
          'payment',
          v_order.payment_status,
          'paid',
          p_actor,
          jsonb_build_object('method', 'cash', 'amount_tiyin', v_cash_amount)
        );

      v_created_cash := true;
    else
      update public.orders u
      set
        fulfillment_status = 'delivered',
        delivered_at = coalesce(u.delivered_at, v_now),
        updated_at = v_now
      where u.id = p_order_id
        and u.workspace_id = p_workspace_id
      returning u.delivered_at, u.payment_status
      into v_delivered_at, v_new_pay_status;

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
        'delivered',
        p_actor,
        jsonb_build_object('action', 'deliver')
      );
    end if;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values
      (
        p_workspace_id,
        'telegram.edit',
        p_order_id,
        jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'delivered'),
        'tg:edit:delivered:' || p_order_id::text
      ),
      (
        p_workspace_id,
        'capi.send',
        p_order_id,
        jsonb_build_object(
          'order_id', p_order_id,
          'event_name', 'Purchase',
          'event_time', extract(epoch from v_delivered_at)::bigint
        ) || case
          when v_created_cash then jsonb_build_object('payment_method', 'cod')
          else '{}'::jsonb
        end,
        'capi:Purchase:' || p_order_id::text
      ),
      (
        p_workspace_id,
        'crm.update',
        p_order_id,
        jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'delivered'),
        'crm:upd:delivered:' || p_order_id::text
      )
    on conflict (dedupe_key) do nothing;

    return query select true, false, false, v_order.fulfillment_status, 'delivered'::text, v_new_pay_status;
    return;
  end if;

  -- p_action = 'return'
  update public.orders u
  set
    fulfillment_status = 'returned',
    returned_at = coalesce(u.returned_at, v_now),
    updated_at = v_now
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
    'returned',
    p_actor,
    jsonb_build_object('action', 'return')
  );

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values
    (
      p_workspace_id,
      'telegram.edit',
      p_order_id,
      jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'returned'),
      'tg:edit:returned:' || p_order_id::text
    ),
    (
      p_workspace_id,
      'crm.update',
      p_order_id,
      jsonb_build_object('order_id', p_order_id, 'fulfillment_status', 'returned'),
      'crm:upd:returned:' || p_order_id::text
    )
  on conflict (dedupe_key) do nothing;

  return query select true, false, false, v_order.fulfillment_status, 'returned'::text, v_order.payment_status;
end;
$$;

revoke all on function public.apply_fulfillment_action(uuid, uuid, text, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.apply_fulfillment_action(uuid, uuid, text, text, bigint, bigint) to service_role;

-- 3) fulfillment_metrics: COD yakuni va vykup o'lchovi
create or replace function public.fulfillment_metrics(
  p_workspace_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_confirmed int := 0;
  v_shipped int := 0;
  v_delivered int := 0;
  v_returned int := 0;
  v_cancelled int := 0;
  v_delivered_tiyin bigint := 0;
  v_shipped_over_14d int := 0;
  v_vykup_rate numeric;
  v_cod_del int := 0;
  v_cod_ret int := 0;
  v_pre_del int := 0;
  v_pre_ret int := 0;
  v_full_del int := 0;
  v_full_ret int := 0;
begin
  if p_from is null or p_to is null or p_from >= p_to or (p_to - p_from) > interval '92 days' then
    raise exception 'INVALID_PERIOD' using errcode = '22023';
  end if;

  select
    count(*) filter (where o.fulfillment_status = 'confirmed')::int,
    count(*) filter (where o.fulfillment_status = 'shipped')::int,
    count(*) filter (where o.fulfillment_status = 'delivered')::int,
    count(*) filter (where o.fulfillment_status = 'returned')::int,
    count(*) filter (where o.fulfillment_status = 'cancelled')::int,
    coalesce(sum(o.total_tiyin) filter (where o.fulfillment_status = 'delivered'), 0)::bigint,
    count(*) filter (where o.fulfillment_status = 'delivered' and o.payment_method = 'cod')::int,
    count(*) filter (where o.fulfillment_status = 'returned' and o.payment_method = 'cod')::int,
    count(*) filter (where o.fulfillment_status = 'delivered' and o.payment_method = 'atmos_prepay')::int,
    count(*) filter (where o.fulfillment_status = 'returned' and o.payment_method = 'atmos_prepay')::int,
    count(*) filter (where o.fulfillment_status = 'delivered' and o.payment_method = 'atmos_full')::int,
    count(*) filter (where o.fulfillment_status = 'returned' and o.payment_method = 'atmos_full')::int
  into
    v_confirmed,
    v_shipped,
    v_delivered,
    v_returned,
    v_cancelled,
    v_delivered_tiyin,
    v_cod_del,
    v_cod_ret,
    v_pre_del,
    v_pre_ret,
    v_full_del,
    v_full_ret
  from public.orders o
  where o.stage = 'placed'
    and o.created_at >= p_from
    and o.created_at < p_to
    and (p_workspace_id is null or o.workspace_id = p_workspace_id);

  select count(*)::int
  into v_shipped_over_14d
  from public.orders o
  where o.stage = 'placed'
    and o.fulfillment_status = 'shipped'
    and o.shipped_at < now() - interval '14 days'
    and (p_workspace_id is null or o.workspace_id = p_workspace_id);

  if (v_delivered + v_returned) > 0 then
    v_vykup_rate := round((v_delivered::numeric / (v_delivered + v_returned)::numeric), 4);
  else
    v_vykup_rate := null;
  end if;

  return jsonb_build_object(
    'confirmed', v_confirmed,
    'shipped', v_shipped,
    'delivered', v_delivered,
    'returned', v_returned,
    'cancelled', v_cancelled,
    'vykup_rate', v_vykup_rate,
    'delivered_tiyin', v_delivered_tiyin::text,
    'shipped_over_14d', v_shipped_over_14d,
    'by_method', jsonb_build_object(
      'cod', jsonb_build_object('delivered', v_cod_del, 'returned', v_cod_ret),
      'atmos_prepay', jsonb_build_object('delivered', v_pre_del, 'returned', v_pre_ret),
      'atmos_full', jsonb_build_object('delivered', v_full_del, 'returned', v_full_ret)
    )
  );
end;
$$;

revoke all on function public.fulfillment_metrics(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.fulfillment_metrics(uuid, timestamptz, timestamptz) to service_role;
