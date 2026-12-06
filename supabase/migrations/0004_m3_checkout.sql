-- M3: Checkout ochilishi va COD buyurtmani rasmiylashtirish RPC funksiyalari.
-- 0001..0003 migratsiyalar o'zgartirilmaydi.

create or replace function public.mark_checkout_opened(
  p_workspace_id uuid,
  p_order_id uuid
)
returns table (
  stage text,
  changed boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stage text;
  v_subtotal_tiyin bigint;
begin
  select o.stage, o.subtotal_tiyin
    into v_stage, v_subtotal_tiyin
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_stage in ('lead_captured', 'abandoned', 'payment_started') then
    update public.orders o
    set
      stage = 'checkout_opened',
      checkout_opened_at = coalesce(o.checkout_opened_at, now()),
      updated_at = now()
    where o.id = p_order_id
      and o.workspace_id = p_workspace_id;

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
      'checkout_opened',
      'system',
      '{}'::jsonb
    );

    insert into public.outbox (
      workspace_id,
      topic,
      order_id,
      payload,
      dedupe_key
    )
    values (
      p_workspace_id,
      'capi.send',
      p_order_id,
      jsonb_build_object(
        'order_id', p_order_id,
        'event_name', 'InitiateCheckout',
        'event_id', p_order_id::text || ':InitiateCheckout',
        'event_time', now(),
        'value_tiyin', v_subtotal_tiyin
      ),
      'capi:InitiateCheckout:' || p_order_id::text
    )
    on conflict (dedupe_key) do nothing;

    return query select 'checkout_opened'::text, true;
    return;
  end if;

  return query select v_stage, false;
end;
$$;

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
  v_was_abandoned boolean;
begin
  select o.id, o.stage, o.payment_method, o.customer_id
    into v_id, v_stage, v_payment_method, v_customer_id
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

-- ============ RUXSATLAR ============
revoke all on function public.mark_checkout_opened(uuid, uuid) from public, anon, authenticated;
grant execute on function public.mark_checkout_opened(uuid, uuid) to service_role;

revoke all on function public.place_cod_order(
  uuid, uuid, text, text, text, text, bigint, bigint, bigint
) from public, anon, authenticated;
grant execute on function public.place_cod_order(
  uuid, uuid, text, text, text, text, bigint, bigint, bigint
) to service_role;
