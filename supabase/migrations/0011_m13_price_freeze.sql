-- M13: Lid paytida narxni qotirish (lead_delivery_fee_tiyin + narx invariantlari)

-- 1) orders.lead_delivery_fee_tiyin ustuni va backfill
alter table public.orders
  add column lead_delivery_fee_tiyin bigint;

update public.orders o
set lead_delivery_fee_tiyin = coalesce(f.delivery_fee_tiyin, o.delivery_fee_tiyin)
from public.funnels f
where o.funnel_id = f.id
  and o.lead_delivery_fee_tiyin is null;

update public.orders o
set lead_delivery_fee_tiyin = o.delivery_fee_tiyin
where o.lead_delivery_fee_tiyin is null;

alter table public.orders
  alter column lead_delivery_fee_tiyin set not null;

alter table public.orders
  add constraint orders_lead_delivery_fee_non_negative
  check (lead_delivery_fee_tiyin >= 0);

-- 2) create_lead_order ni o'zgartirmasdan BEFORE INSERT trigger
create or replace function public.set_order_lead_delivery_fee()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.lead_delivery_fee_tiyin := coalesce(new.lead_delivery_fee_tiyin, new.delivery_fee_tiyin);
  return new;
end;
$$;

drop trigger if exists orders_set_lead_delivery_fee on public.orders;
create trigger orders_set_lead_delivery_fee
  before insert on public.orders
  for each row
  execute function public.set_order_lead_delivery_fee();

-- 3) place_cod_order: idempotentlik qaytishidan KEYIN narx invariant tekshiruvi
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

  if p_delivery_fee_tiyin <> v_lead_delivery
     or p_discount_tiyin < 0
     or p_discount_tiyin > v_subtotal
     or p_total_tiyin <> (v_subtotal - p_discount_tiyin + p_delivery_fee_tiyin) then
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

-- 4) start_payment: erta qaytishlardan KEYIN narx invariant tekshiruvi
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

  if p_delivery_fee_tiyin not in (v_order.lead_delivery_fee_tiyin, 0)
     or (p_delivery_fee_tiyin = 0 and v_order.lead_delivery_fee_tiyin <> 0 and p_kind <> 'full')
     or p_discount_tiyin < 0
     or p_discount_tiyin > v_order.subtotal_tiyin
     or p_total_tiyin <> (v_order.subtotal_tiyin - p_discount_tiyin + p_delivery_fee_tiyin)
     or (p_kind = 'full' and p_amount_tiyin <> p_total_tiyin)
     or (p_kind = 'prepay' and (p_prepay_tiyin <= 0 or p_prepay_tiyin > p_total_tiyin or p_amount_tiyin <> p_prepay_tiyin)) then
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

-- ============ RUXSATLAR ============
revoke all on function public.set_order_lead_delivery_fee() from public, anon, authenticated;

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
