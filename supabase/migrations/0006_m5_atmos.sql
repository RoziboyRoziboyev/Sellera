-- M5: Atmos to'lovlari (payments.account_no va to'lov RPC funksiyalari).
-- 0001..0005 migratsiyalari o'zgartirilmaydi.

-- Atmos account / invoice maydoni uchun ketma-ket raqamli identifikator.
alter table public.payments
  add column account_no bigint generated always as identity unique;

create index payments_pending_created
  on public.payments (state, created_at)
  where state = 'pending';

-- ============ START PAYMENT ============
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

-- ============ ATTACH PAYMENT TXN ============
create or replace function public.attach_payment_txn(
  p_workspace_id uuid,
  p_payment_id uuid,
  p_provider_txn_id text,
  p_payload jsonb,
  p_redirect_url text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid;
  v_pay public.payments%rowtype;
  v_order public.orders%rowtype;
begin
  -- Qulflash tartibi (deadlock oldini olish): avval order_id qulfsiz, keyin orders -> payments.
  select p.order_id
  into v_order_id
  from public.payments p
  where p.id = p_payment_id
    and p.workspace_id = p_workspace_id;

  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select *
  into v_order
  from public.orders o
  where o.id = v_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    return;
  end if;

  select *
  into v_pay
  from public.payments p
  where p.id = p_payment_id
    and p.workspace_id = p_workspace_id
  for update;

  -- Faqat 'created' holatdagi to'lovga ishlaydi; takroriy chaqiruvda o'zgarishsiz qaytadi.
  if not found or v_pay.state <> 'created' then
    return;
  end if;

  update public.payments
  set
    state = 'pending',
    provider_txn_id = p_provider_txn_id,
    provider_payload = coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('redirect_url', p_redirect_url),
    updated_at = now()
  where id = p_payment_id
    and workspace_id = p_workspace_id;

  if v_order.stage = 'abandoned' then
    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      p_workspace_id, v_order.id, 'stage', 'abandoned', 'checkout_opened', 'system',
      jsonb_build_object('reason', 'return_to_pay')
    );

    update public.orders
    set
      stage = 'payment_started',
      checkout_opened_at = coalesce(checkout_opened_at, now()),
      payment_started_at = coalesce(payment_started_at, now()),
      updated_at = now()
    where id = v_order.id
      and workspace_id = p_workspace_id;

    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      p_workspace_id, v_order.id, 'stage', 'checkout_opened', 'payment_started', 'system',
      jsonb_build_object('payment_id', p_payment_id, 'provider_txn_id', p_provider_txn_id)
    );
  elsif v_order.stage in ('lead_captured', 'checkout_opened') then
    update public.orders
    set
      stage = 'payment_started',
      payment_started_at = coalesce(payment_started_at, now()),
      updated_at = now()
    where id = v_order.id
      and workspace_id = p_workspace_id;

    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      p_workspace_id, v_order.id, 'stage', v_order.stage, 'payment_started', 'system',
      jsonb_build_object('payment_id', p_payment_id, 'provider_txn_id', p_provider_txn_id)
    );
  end if;

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values (
    p_workspace_id,
    'telegram.edit',
    v_order.id,
    jsonb_build_object('order_id', v_order.id, 'stage', 'payment_started', 'payment_id', p_payment_id),
    'tg:edit:pay_started:' || p_payment_id::text
  )
  on conflict (dedupe_key) do nothing;
end;
$$;

-- ============ MARK PAYMENT FAILED ============
create or replace function public.mark_payment_failed(
  p_workspace_id uuid,
  p_payment_id uuid,
  p_reason text,
  p_next_state text default 'failed'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.payments%rowtype;
begin
  if p_next_state not in ('failed', 'cancelled') then
    raise exception 'INVALID_PAYMENT_STATE' using errcode = '22023';
  end if;

  select *
  into v_pay
  from public.payments p
  where p.id = p_payment_id
    and p.workspace_id = p_workspace_id
  for update;

  if not found or v_pay.state not in ('created', 'pending') then
    return;
  end if;

  update public.payments
  set
    state = p_next_state,
    provider_payload = coalesce(provider_payload, '{}'::jsonb)
      || jsonb_build_object('error_reason', left(coalesce(p_reason, ''), 500)),
    updated_at = now()
  where id = p_payment_id
    and workspace_id = p_workspace_id;
end;
$$;

-- ============ APPLY PAYMENT CALLBACK ============
create or replace function public.apply_payment_callback(
  p_workspace_id uuid,
  p_payment_id uuid,
  p_provider_txn_id text,
  p_amount_tiyin bigint
)
returns table (
  result text,
  message text,
  order_id uuid,
  changed boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid;
  v_pay public.payments%rowtype;
  v_order public.orders%rowtype;
  v_new_paid bigint;
  v_new_pay_status text;
  v_new_stage text;
  v_stage_changed boolean := false;
  v_was_abandoned boolean := false;
  v_from_cod boolean := false;
begin
  -- Qulflash tartibi (deadlock oldini olish): avval order_id qulfsiz, keyin orders -> payments.
  select p.order_id
  into v_order_id
  from public.payments p
  where p.id = p_payment_id
    and p.workspace_id = p_workspace_id;

  if not found then
    return query select 'rejected'::text, 'To''lov topilmadi'::text, null::uuid, false;
    return;
  end if;

  select *
  into v_order
  from public.orders o
  where o.id = v_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    return query select 'rejected'::text, 'Buyurtma topilmadi'::text, v_order_id, false;
    return;
  end if;

  select *
  into v_pay
  from public.payments p
  where p.id = p_payment_id
    and p.workspace_id = p_workspace_id
  for update;

  if not found then
    return query select 'rejected'::text, 'To''lov topilmadi'::text, v_order_id, false;
    return;
  end if;

  if v_pay.provider_txn_id is null or v_pay.provider_txn_id <> p_provider_txn_id then
    return query select 'rejected'::text, 'Tranzaksiya ID mos emas'::text, v_pay.order_id, false;
    return;
  end if;

  if v_pay.state = 'paid' then
    return query select 'already_paid'::text, 'muvaffaqiyatli'::text, v_pay.order_id, false;
    return;
  end if;

  if v_pay.state in ('cancelled', 'failed', 'refunded') then
    return query select 'rejected'::text, 'To''lov bekor qilingan yoki yaroqsiz'::text, v_pay.order_id, false;
    return;
  end if;

  if p_amount_tiyin <> v_pay.amount_tiyin then
    return query select 'rejected'::text, 'To''lov summasi mos emas'::text, v_pay.order_id, false;
    return;
  end if;

  if v_order.payment_status <> 'unpaid' then
    return query select 'rejected'::text, 'INVALID_TRANSITION: payment_status'::text, v_order.id, false;
    return;
  end if;

  v_new_paid := v_order.paid_tiyin + p_amount_tiyin;
  v_new_pay_status := case
    when v_new_paid >= v_order.total_tiyin then 'paid'
    else 'partially_paid'
  end;

  v_was_abandoned := (v_order.stage = 'abandoned');
  v_from_cod := (v_order.stage = 'placed' and v_order.payment_method = 'cod');

  if v_order.stage in ('lead_captured', 'checkout_opened', 'payment_started', 'abandoned') then
    v_new_stage := 'placed';
    v_stage_changed := true;
  elsif v_order.stage = 'placed' then
    v_new_stage := 'placed';
    v_stage_changed := false;
  else
    return query select 'rejected'::text, 'INVALID_TRANSITION: stage'::text, v_order.id, false;
    return;
  end if;

  update public.payments
  set
    state = 'paid',
    paid_at = coalesce(paid_at, now()),
    updated_at = now()
  where id = p_payment_id
    and workspace_id = p_workspace_id;

  update public.orders
  set
    paid_tiyin = v_new_paid,
    paid_at = coalesce(paid_at, now()),
    payment_status = v_new_pay_status,
    stage = v_new_stage,
    placed_at = case when v_stage_changed then coalesce(placed_at, now()) else placed_at end,
    updated_at = now()
  where id = v_order.id
    and workspace_id = p_workspace_id;

  insert into public.order_events (
    workspace_id, order_id, type, from_value, to_value, actor, data
  )
  values (
    p_workspace_id,
    v_order.id,
    'payment',
    v_order.payment_status,
    v_new_pay_status,
    'atmos',
    jsonb_build_object(
      'payment_id', p_payment_id,
      'provider_txn_id', p_provider_txn_id,
      'amount_tiyin', p_amount_tiyin
    )
  );

  if v_stage_changed then
    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      p_workspace_id,
      v_order.id,
      'stage',
      v_order.stage,
      'placed',
      'atmos',
      jsonb_build_object('was_abandoned', v_was_abandoned)
    );
  end if;

  if v_new_pay_status = 'paid' then
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values
      (
        p_workspace_id,
        'telegram.edit',
        v_order.id,
        jsonb_build_object('order_id', v_order.id, 'stage', 'placed', 'payment_status', 'paid'),
        'tg:edit:paid:' || v_order.id::text
      ),
      (
        p_workspace_id,
        'capi.send',
        v_order.id,
        jsonb_build_object('order_id', v_order.id, 'event_name', 'Purchase', 'value_tiyin', v_order.total_tiyin),
        'capi:Purchase:' || v_order.id::text
      ),
      (
        p_workspace_id,
        'crm.update',
        v_order.id,
        jsonb_build_object('order_id', v_order.id, 'stage', 'placed', 'payment_status', 'paid'),
        'crm:upd:paid:' || v_order.id::text
      )
    on conflict (dedupe_key) do nothing;
  else
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values
      (
        p_workspace_id,
        'telegram.edit',
        v_order.id,
        jsonb_build_object('order_id', v_order.id, 'stage', 'placed', 'payment_status', 'partially_paid'),
        'tg:edit:prepaid:' || v_order.id::text
      ),
      (
        p_workspace_id,
        'capi.send',
        v_order.id,
        jsonb_build_object('order_id', v_order.id, 'event_name', 'Prepaid', 'value_tiyin', p_amount_tiyin),
        'capi:Prepaid:' || v_order.id::text
      ),
      (
        p_workspace_id,
        'crm.update',
        v_order.id,
        jsonb_build_object('order_id', v_order.id, 'stage', 'placed', 'payment_status', 'partially_paid'),
        'crm:upd:prepaid:' || v_order.id::text
      )
    on conflict (dedupe_key) do nothing;
  end if;

  if v_was_abandoned or v_from_cod then
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      p_workspace_id,
      'telegram.reply',
      v_order.id,
      jsonb_build_object(
        'order_id', v_order.id,
        'kind', 'late_payment',
        'text', E'🚨 To''lov keldi — qo''ng''iroq qilmang'
      ),
      'tg:reply:latepay:' || v_order.id::text
    )
    on conflict (dedupe_key) do nothing;
  end if;

  return query select 'paid'::text, 'muvaffaqiyatli'::text, v_order.id, true;
end;
$$;

-- ============ RUXSATLAR ============
revoke all on function public.start_payment(
  uuid, uuid, text, bigint, bigint, bigint, bigint, bigint, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.start_payment(
  uuid, uuid, text, bigint, bigint, bigint, bigint, bigint, text, text, text, text
) to service_role;

revoke all on function public.attach_payment_txn(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.attach_payment_txn(uuid, uuid, text, jsonb, text) to service_role;

revoke all on function public.mark_payment_failed(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.mark_payment_failed(uuid, uuid, text, text) to service_role;

revoke all on function public.apply_payment_callback(uuid, uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.apply_payment_callback(uuid, uuid, text, bigint) to service_role;
