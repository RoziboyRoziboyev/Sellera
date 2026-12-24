-- M30 (PR-B): Oson Pochta jo'natma ochish, bekor qilish, holat sinxroni va qulf triggeri.
-- 0001..0024 migratsiyalari o'zgartirilmaydi.

-- 1) pochta_shipments jadvali (mijoz shaxsiy ma'lumotlari saqlanmaydi)
create table public.pochta_shipments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  seq int not null check (seq >= 1),
  attempt_no int not null default 1 check (attempt_no >= 1),
  external_ref text not null check (external_ref ~ '^[A-Z0-9]{6,20}$'),
  tracking text,
  tracking_url text check (tracking_url is null or tracking_url like 'https://%'),
  state text not null check (state in ('creating', 'active', 'delivered', 'returned', 'cancelled', 'failed')),
  pochta_status text,
  district_id int not null references public.pochta_districts(id),
  weight_g int not null check (weight_g between 1 and 10000000),
  cod_tiyin bigint not null check (cod_tiyin >= 0 and cod_tiyin % 100 = 0),
  is_test boolean not null default true,
  error_code text,
  remote_updated_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pochta_shipments_workspace_external_ref_uniq unique (workspace_id, external_ref),
  constraint pochta_shipments_order_seq_uniq unique (order_id, seq)
);

create unique index pochta_shipments_one_open_per_order
  on public.pochta_shipments (order_id)
  where state in ('creating', 'active');

create index pochta_shipments_workspace_tracking_idx
  on public.pochta_shipments (workspace_id, tracking)
  where tracking is not null;

create index pochta_shipments_active_sync_idx
  on public.pochta_shipments (state, last_synced_at)
  where state = 'active';

create index pochta_shipments_workspace_order_seq_idx
  on public.pochta_shipments (workspace_id, order_id, seq desc);

alter table public.pochta_shipments enable row level security;
revoke all on table public.pochta_shipments from public, anon, authenticated;
grant select, insert, update, delete on table public.pochta_shipments to service_role;

-- 2) orders qulf triggeri: ochiq pochta jo'natmasi bor paytda (new/confirmed/shipped)
-- bekor qilish, manzil/mijoz tahriri va creating/created paytida shipped ga o'tishni bloklaydi
create or replace function public.guard_orders_active_pochta_shipment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.fulfillment_status not in ('new', 'confirmed', 'shipped') then
    return new;
  end if;

  if (
    (new.fulfillment_status = 'cancelled' and old.fulfillment_status is distinct from 'cancelled')
    or new.customer_name is distinct from old.customer_name
    or new.customer_phone is distinct from old.customer_phone
    or new.region is distinct from old.region
    or new.district is distinct from old.district
    or new.address is distinct from old.address
    or new.customer_comment is distinct from old.customer_comment
  ) and exists (
    select 1
    from public.pochta_shipments ps
    where ps.order_id = old.id
      and ps.state in ('creating', 'active')
  ) then
    raise exception 'SHIPMENT_ACTIVE' using errcode = '22023';
  end if;

  if old.fulfillment_status = 'confirmed'
     and new.fulfillment_status = 'shipped'
     and exists (
       select 1
       from public.pochta_shipments ps
       where ps.order_id = old.id
         and ps.state in ('creating', 'active')
         and (ps.state = 'creating' or coalesce(ps.pochta_status, 'created') = 'created')
     ) then
    raise exception 'SHIPMENT_ACTIVE' using errcode = '22023';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_orders_active_pochta_shipment() from public, anon, authenticated;

drop trigger if exists orders_guard_active_pochta_shipment on public.orders;
create trigger orders_guard_active_pochta_shipment
  before update on public.orders
  for each row
  execute function public.guard_orders_active_pochta_shipment();

-- 3) apply_fulfillment_action: 0014 bilan aynan bir xil, faqat 'pochta:%' actor qo'shildi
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

  if p_actor_tg_id is null
     and coalesce(p_actor, '') not like 'admin:%'
     and coalesce(p_actor, '') not like 'pochta:%' then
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

-- 4) Pochta ops ogohlantirishi (shaxsiy ma'lumotsiz, dedupe bilan)
create or replace function public.enqueue_pochta_ops_alert(
  p_workspace_id uuid,
  p_order_id uuid,
  p_alert text,
  p_detail text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_number int;
  v_slug text;
  v_detail text := nullif(btrim(coalesce(p_detail, '')), '');
  v_inserted int;
begin
  if p_alert not in (
    'pochta_price_mismatch',
    'pochta_ref_mismatch',
    'pochta_outcome_conflict',
    'pochta_remote_not_found',
    'pochta_test_mismatch'
  ) then
    raise exception 'INVALID_POCHTA_ALERT' using errcode = '22023';
  end if;

  select o.number, w.slug
  into v_order_number, v_slug
  from public.orders o
  join public.workspaces w on w.id = o.workspace_id
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id;

  if not found then
    return false;
  end if;

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values (
    p_workspace_id,
    'telegram.send',
    p_order_id,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', p_alert,
      'order_id', p_order_id,
      'order_number', v_order_number,
      'shop_slug', v_slug,
      'detail', v_detail
    ),
    'ops:' || p_alert || ':' || p_order_id::text || case when v_detail is not null then ':' || v_detail else '' end
  )
  on conflict (dedupe_key) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted > 0;
end;
$$;

revoke all on function public.enqueue_pochta_ops_alert(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.enqueue_pochta_ops_alert(uuid, uuid, text, text) to service_role;

-- 5) request_pochta_shipment: jo'natma ochish yoki qayta urinish (bitta tranzaksiyada)
create or replace function public.request_pochta_shipment(
  p_workspace_id uuid,
  p_order_id uuid,
  p_district_id int,
  p_expected_region text,
  p_expected_district text,
  p_actor text,
  p_update_id bigint default null
)
returns table (
  changed boolean,
  duplicate boolean,
  already_open boolean,
  shipment_id uuid,
  seq int,
  attempt_no int,
  external_ref text,
  is_test boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_order public.orders%rowtype;
  v_int public.integrations%rowtype;
  v_unit_weight_g int;
  v_weight_g int;
  v_is_test boolean;
  v_open public.pochta_shipments%rowtype;
  v_latest public.pochta_shipments%rowtype;
  v_ship_id uuid;
  v_seq int;
  v_attempt_no int;
  v_ref text;
  v_prev_state text := 'none';
  v_num_str text;
  v_event_id bigint;
begin
  if p_update_id is not null then
    insert into public.telegram_updates (update_id)
    values (p_update_id)
    on conflict (update_id) do nothing;

    if not found then
      return query select false, true, false, null::uuid, null::int, null::int, null::text, null::boolean;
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

  if v_order.stage <> 'placed' or v_order.fulfillment_status <> 'confirmed' then
    raise exception 'INVALID_TRANSITION' using errcode = '22023';
  end if;

  if v_order.customer_phone = '000000000000' or v_order.customer_phone like 'erased:%' then
    raise exception 'CUSTOMER_ERASED' using errcode = '22023';
  end if;

  if nullif(btrim(coalesce(v_order.region, '')), '') is null
     or nullif(btrim(coalesce(v_order.district, '')), '') is null then
    raise exception 'REGION_DISTRICT_MISSING' using errcode = '22023';
  end if;

  -- Tuman poygasi himoyasi: manzil o'zgargan bo'lsa eski tuman ID si yuborilmasin
  if v_order.region is distinct from p_expected_region
     or v_order.district is distinct from p_expected_district then
    raise exception 'STALE_ORDER' using errcode = '22023';
  end if;

  if nullif(btrim(coalesce(v_order.address, '')), '') is null then
    raise exception 'ADDRESS_REQUIRED' using errcode = '22023';
  end if;

  if v_order.cod_tiyin < 0 or v_order.cod_tiyin % 100 <> 0 then
    raise exception 'COD_NOT_WHOLE_UZS' using errcode = '22023';
  end if;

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
    raise exception 'PAYMENT_IN_PROGRESS' using errcode = '55P03';
  end if;

  select *
  into v_int
  from public.integrations i
  where i.workspace_id = p_workspace_id
    and i.provider = 'oson_pochta'
  limit 1;

  if not found
     or v_int.status <> 'connected'
     or v_int.secret_id is null
     or nullif(btrim(coalesce(v_int.config ->> 'key_verified_at', '')), '') is null
     or coalesce((v_int.config ->> 'has_webhook_secret')::boolean, false) <> true then
    raise exception 'POCHTA_NOT_CONNECTED' using errcode = '22023';
  end if;

  if jsonb_typeof(v_int.config -> 'unit_weight_g') <> 'number' then
    raise exception 'POCHTA_NOT_CONNECTED' using errcode = '22023';
  end if;

  v_unit_weight_g := (v_int.config ->> 'unit_weight_g')::int;
  if v_unit_weight_g < 1 or v_unit_weight_g > 100000 then
    raise exception 'POCHTA_NOT_CONNECTED' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.pochta_districts pd
    where pd.id = p_district_id
      and pd.active = true
  ) then
    raise exception 'DISTRICT_NOT_MAPPED' using errcode = '22023';
  end if;

  v_weight_g := v_unit_weight_g * greatest(coalesce(v_order.quantity, 1), 1);
  if v_weight_g < 1 or v_weight_g > 10000000 then
    raise exception 'INVALID_WEIGHT' using errcode = '22023';
  end if;

  v_is_test := case
    when jsonb_typeof(v_int.config -> 'test_mode') = 'boolean'
      then (v_int.config ->> 'test_mode')::boolean
    else true
  end;

  perform 1
  from public.pochta_shipments ps
  where ps.order_id = p_order_id
  for update;

  select *
  into v_open
  from public.pochta_shipments ps
  where ps.order_id = p_order_id
    and ps.state in ('creating', 'active')
  limit 1;

  if found then
    return query select false, false, true, v_open.id, v_open.seq, v_open.attempt_no, v_open.external_ref, v_open.is_test;
    return;
  end if;

  select *
  into v_latest
  from public.pochta_shipments ps
  where ps.order_id = p_order_id
  order by ps.seq desc
  limit 1;

  if found
     and v_latest.state = 'failed'
     and coalesce(v_latest.error_code, '') not in ('ref_taken', 'detached') then
    -- Qayta urinish: o'sha qator va o'sha external_ref, attempt_no + 1
    v_prev_state := v_latest.state;
    v_ship_id := v_latest.id;
    v_seq := v_latest.seq;
    v_attempt_no := v_latest.attempt_no + 1;
    v_ref := v_latest.external_ref;

    update public.pochta_shipments ps
    set
      state = 'creating',
      attempt_no = v_attempt_no,
      district_id = p_district_id,
      weight_g = v_weight_g,
      cod_tiyin = v_order.cod_tiyin,
      is_test = v_is_test,
      error_code = null,
      updated_at = v_now
    where ps.id = v_ship_id;
  else
    if found then
      v_prev_state := v_latest.state;
      v_seq := v_latest.seq + 1;
    else
      v_seq := 1;
    end if;

    v_attempt_no := 1;
    v_num_str := case
      when length(v_order.number::text) < 3 then lpad(v_order.number::text, 3, '0')
      else v_order.number::text
    end;
    v_ref := case
      when v_seq = 1 then 'SEL' || v_num_str
      else 'SEL' || v_num_str || 'R' || v_seq::text
    end;

    if v_ref !~ '^[A-Z0-9]{6,20}$' then
      raise exception 'INVALID_EXTERNAL_REF' using errcode = '22023';
    end if;

    insert into public.pochta_shipments (
      workspace_id,
      order_id,
      seq,
      attempt_no,
      external_ref,
      state,
      district_id,
      weight_g,
      cod_tiyin,
      is_test,
      created_at,
      updated_at
    )
    values (
      p_workspace_id,
      p_order_id,
      v_seq,
      v_attempt_no,
      v_ref,
      'creating',
      p_district_id,
      v_weight_g,
      v_order.cod_tiyin,
      v_is_test,
      v_now,
      v_now
    )
    returning id into v_ship_id;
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
    'pochta',
    v_prev_state,
    'creating',
    p_actor,
    jsonb_build_object(
      'action', 'request',
      'shipment_id', v_ship_id,
      'seq', v_seq,
      'attempt_no', v_attempt_no,
      'external_ref', v_ref,
      'is_test', v_is_test
    )
  )
  returning id into v_event_id;

  -- Ism, telefon, manzil outbox payload'iga yozilmaydi
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values
    (
      p_workspace_id,
      'pochta.create',
      p_order_id,
      jsonb_build_object('shipment_id', v_ship_id, 'attempt_no', v_attempt_no),
      'pochta:create:' || v_ship_id::text || ':' || v_event_id::text
    ),
    (
      p_workspace_id,
      'telegram.edit',
      p_order_id,
      jsonb_build_object('order_id', p_order_id),
      'tg:edit:pochta_req:' || v_event_id::text
    )
  on conflict (dedupe_key) do nothing;

  return query select true, false, false, v_ship_id, v_seq, v_attempt_no, v_ref, v_is_test;
end;
$$;

revoke all on function public.request_pochta_shipment(uuid, uuid, int, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.request_pochta_shipment(uuid, uuid, int, text, text, text, bigint) to service_role;

-- 6) complete_pochta_create
create or replace function public.complete_pochta_create(
  p_workspace_id uuid,
  p_shipment_id uuid,
  p_tracking text,
  p_tracking_url text,
  p_pochta_status text,
  p_remote_updated_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_order_id uuid;
  v_ship public.pochta_shipments%rowtype;
  v_tracking text := nullif(btrim(coalesce(p_tracking, '')), '');
  v_url text := case
    when p_tracking_url is not null and btrim(p_tracking_url) like 'https://%'
      then btrim(p_tracking_url)
    else null
  end;
  v_status text := coalesce(nullif(btrim(coalesce(p_pochta_status, '')), ''), 'created');
  v_event_id bigint;
begin
  if v_tracking is null then
    raise exception 'INVALID_TRACKING' using errcode = '22023';
  end if;

  select ps.order_id
  into v_order_id
  from public.pochta_shipments ps
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id;

  if not found then
    return false;
  end if;

  perform 1
  from public.orders o
  where o.id = v_order_id
    and o.workspace_id = p_workspace_id
  for update;

  select *
  into v_ship
  from public.pochta_shipments ps
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id
  for update;

  if v_ship.state <> 'creating' then
    return false;
  end if;

  -- Item 5: complete_pochta_create har doim pochta_status='created', remote_updated_at=null yozadi;
  -- kelgan status 'created' bo'lmasa shu tranzaksiyada pochta.sync navbatga qo'yiladi.
  update public.pochta_shipments ps
  set
    state = 'active',
    tracking = v_tracking,
    tracking_url = v_url,
    pochta_status = 'created',
    error_code = null,
    remote_updated_at = null,
    last_synced_at = v_now,
    updated_at = v_now
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id;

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
    v_order_id,
    'pochta',
    'creating',
    'active',
    'pochta:Oson Pochta',
    jsonb_build_object(
      'action', 'created',
      'shipment_id', p_shipment_id,
      'tracking', v_tracking
    )
  )
  returning id into v_event_id;

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values (
    p_workspace_id,
    'telegram.edit',
    v_order_id,
    jsonb_build_object('order_id', v_order_id),
    'tg:edit:pochta_ok:' || v_event_id::text
  )
  on conflict (dedupe_key) do nothing;

  if v_status <> 'created' then
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      p_workspace_id,
      'pochta.sync',
      v_order_id,
      jsonb_build_object('shipment_id', p_shipment_id, 'source', 'create_status'),
      'pochta:sync:init:' || p_shipment_id::text
    )
    on conflict (dedupe_key) do nothing;
  end if;

  return true;
end;
$$;

revoke all on function public.complete_pochta_create(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.complete_pochta_create(uuid, uuid, text, text, text, timestamptz) to service_role;

-- 7) fail_pochta_shipment
create or replace function public.fail_pochta_shipment(
  p_workspace_id uuid,
  p_shipment_id uuid,
  p_error_code text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_order_id uuid;
  v_ship public.pochta_shipments%rowtype;
  v_code text := coalesce(nullif(btrim(coalesce(p_error_code, '')), ''), 'unknown_error');
  v_event_id bigint;
begin
  select ps.order_id
  into v_order_id
  from public.pochta_shipments ps
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id;

  if not found then
    return false;
  end if;

  perform 1
  from public.orders o
  where o.id = v_order_id
    and o.workspace_id = p_workspace_id
  for update;

  select *
  into v_ship
  from public.pochta_shipments ps
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id
  for update;

  if v_ship.state <> 'creating' then
    return false;
  end if;

  update public.pochta_shipments ps
  set
    state = 'failed',
    error_code = v_code,
    updated_at = v_now
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id;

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
    v_order_id,
    'pochta',
    'creating',
    'failed',
    'pochta:Oson Pochta',
    jsonb_build_object(
      'action', 'failed',
      'shipment_id', p_shipment_id,
      'error_code', v_code
    )
  )
  returning id into v_event_id;

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values (
    p_workspace_id,
    'telegram.edit',
    v_order_id,
    jsonb_build_object('order_id', v_order_id),
    'tg:edit:pochta_fail:' || v_event_id::text
  )
  on conflict (dedupe_key) do nothing;

  return true;
end;
$$;

revoke all on function public.fail_pochta_shipment(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fail_pochta_shipment(uuid, uuid, text) to service_role;

-- 8) detach_pochta_shipment: faqat asoschi uchun qulfdan chiqarish (Oson Pochtadagi jo'natma bekor bo'lmaydi)
create or replace function public.detach_pochta_shipment(
  p_workspace_id uuid,
  p_order_id uuid,
  p_actor text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_ship public.pochta_shipments%rowtype;
  v_event_id bigint;
begin
  if coalesce(p_actor, '') not like 'admin:%' then
    raise exception 'FORBIDDEN_ACTOR' using errcode = '22023';
  end if;

  perform 1
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  select *
  into v_ship
  from public.pochta_shipments ps
  where ps.order_id = p_order_id
    and ps.workspace_id = p_workspace_id
    and ps.state in ('creating', 'active')
  for update;

  if not found then
    raise exception 'NO_OPEN_SHIPMENT' using errcode = '22023';
  end if;

  update public.pochta_shipments ps
  set
    state = 'failed',
    error_code = 'detached',
    updated_at = v_now
  where ps.id = v_ship.id
    and ps.workspace_id = p_workspace_id;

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
    'pochta',
    v_ship.state,
    'failed',
    p_actor,
    jsonb_build_object(
      'action', 'detach',
      'shipment_id', v_ship.id,
      'error_code', 'detached'
    )
  )
  returning id into v_event_id;

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values (
    p_workspace_id,
    'telegram.edit',
    p_order_id,
    jsonb_build_object('order_id', p_order_id),
    'tg:edit:pochta_detach:' || v_event_id::text
  )
  on conflict (dedupe_key) do nothing;

  return v_ship.id;
end;
$$;

revoke all on function public.detach_pochta_shipment(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.detach_pochta_shipment(uuid, uuid, text) to service_role;

-- 9) request_pochta_cancel: takror bosishni bloklaydi, sinov jo'natmasini istalgan holatda bekor qilish mumkin
create or replace function public.request_pochta_cancel(
  p_workspace_id uuid,
  p_order_id uuid,
  p_actor text,
  p_update_id bigint default null
)
returns table (
  changed boolean,
  duplicate boolean,
  already_cancelling boolean,
  shipment_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_ship public.pochta_shipments%rowtype;
  v_event_id bigint;
begin
  if p_update_id is not null then
    insert into public.telegram_updates (update_id)
    values (p_update_id)
    on conflict (update_id) do nothing;

    if not found then
      return query select false, true, false, null::uuid;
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

  select *
  into v_ship
  from public.pochta_shipments ps
  where ps.order_id = p_order_id
    and ps.workspace_id = p_workspace_id
    and ps.state = 'active'
  for update;

  if not found
     or v_ship.tracking is null
     or (not v_ship.is_test and coalesce(v_ship.pochta_status, 'created') <> 'created') then
    raise exception 'SHIPMENT_NOT_CANCELLABLE' using errcode = '22023';
  end if;

  -- Sinov jo'natmasini buyurtma qaysi holatda bo'lmasin bekor qilish mumkin
  if not v_ship.is_test
     and (v_order.stage <> 'placed' or v_order.fulfillment_status <> 'confirmed') then
    raise exception 'SHIPMENT_NOT_CANCELLABLE' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.outbox ob
    where ob.workspace_id = p_workspace_id
      and ob.topic = 'pochta.cancel'
      and ob.status in ('pending', 'processing')
      and ob.payload ->> 'shipment_id' = v_ship.id::text
  ) then
    return query select false, false, true, v_ship.id;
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
    'pochta',
    'active',
    'cancelling',
    p_actor,
    jsonb_build_object('action', 'cancel_request', 'shipment_id', v_ship.id)
  )
  returning id into v_event_id;

  -- Dedupe kalit event_id bilan: dead/not_cancellable dan keyin qayta bosish mumkin
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values
    (
      p_workspace_id,
      'pochta.cancel',
      p_order_id,
      jsonb_build_object('shipment_id', v_ship.id, 'event_id', v_event_id),
      'pochta:cancel:' || v_ship.id::text || ':' || v_event_id::text
    ),
    (
      p_workspace_id,
      'telegram.edit',
      p_order_id,
      jsonb_build_object('order_id', p_order_id),
      'tg:edit:pcancel_req:' || v_event_id::text
    )
  on conflict (dedupe_key) do nothing;

  return query select true, false, false, v_ship.id;
end;
$$;

revoke all on function public.request_pochta_cancel(uuid, uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.request_pochta_cancel(uuid, uuid, text, bigint) to service_role;

-- 10) complete_pochta_cancel: 'cancelled' | 'not_cancellable' | 'dead'
create or replace function public.complete_pochta_cancel(
  p_workspace_id uuid,
  p_shipment_id uuid,
  p_outcome text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_order_id uuid;
  v_ship public.pochta_shipments%rowtype;
  v_event_id bigint;
begin
  if p_outcome not in ('cancelled', 'not_cancellable', 'dead') then
    raise exception 'INVALID_CANCEL_OUTCOME' using errcode = '22023';
  end if;

  select ps.order_id
  into v_order_id
  from public.pochta_shipments ps
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id;

  if not found then
    return false;
  end if;

  perform 1
  from public.orders o
  where o.id = v_order_id
    and o.workspace_id = p_workspace_id
  for update;

  select *
  into v_ship
  from public.pochta_shipments ps
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id
  for update;

  if v_ship.state <> 'active' then
    return false;
  end if;

  if p_outcome = 'cancelled' then
    update public.pochta_shipments ps
    set
      state = 'cancelled',
      pochta_status = 'cancelled',
      updated_at = v_now
    where ps.id = p_shipment_id
      and ps.workspace_id = p_workspace_id;

    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      p_workspace_id, v_order_id, 'pochta', 'active', 'cancelled', 'pochta:Oson Pochta',
      jsonb_build_object('action', 'cancelled', 'shipment_id', p_shipment_id)
    )
    returning id into v_event_id;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      p_workspace_id,
      'telegram.edit',
      v_order_id,
      jsonb_build_object('order_id', v_order_id),
      'tg:edit:pcancel_ok:' || v_event_id::text
    )
    on conflict (dedupe_key) do nothing;

    return true;
  end if;

  if p_outcome = 'not_cancellable' then
    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      p_workspace_id, v_order_id, 'pochta', 'active', 'active', 'pochta:Oson Pochta',
      jsonb_build_object('action', 'not_cancellable', 'shipment_id', p_shipment_id)
    )
    returning id into v_event_id;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values
      (
        p_workspace_id,
        'telegram.reply',
        v_order_id,
        jsonb_build_object(
          'order_id', v_order_id,
          'text', 'Posilka pochtaga topshirilgan, operatorga qo''ng''iroq qiling'
        ),
        'tg:reply:pnc:' || v_event_id::text
      ),
      (
        p_workspace_id,
        'telegram.edit',
        v_order_id,
        jsonb_build_object('order_id', v_order_id),
        'tg:edit:pnc:' || v_event_id::text
      ),
      (
        p_workspace_id,
        'pochta.sync',
        v_order_id,
        jsonb_build_object('shipment_id', p_shipment_id, 'source', 'not_cancellable'),
        'pochta:sync:nc:' || p_shipment_id::text || ':' || v_event_id::text
      )
    on conflict (dedupe_key) do nothing;

    return true;
  end if;

  -- p_outcome = 'dead' (8 urinishdan keyin tugma qaytsin va guruhga xabar borsin)
  insert into public.order_events (
    workspace_id, order_id, type, from_value, to_value, actor, data
  )
  values (
    p_workspace_id, v_order_id, 'pochta', 'active', 'active', 'pochta:Oson Pochta',
    jsonb_build_object('action', 'cancel_dead', 'shipment_id', p_shipment_id)
  )
  returning id into v_event_id;

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values
    (
      p_workspace_id,
      'telegram.reply',
      v_order_id,
      jsonb_build_object(
        'order_id', v_order_id,
        'text', 'Pochta javob bermadi'
      ),
      'tg:reply:pcdead:' || v_event_id::text
    ),
    (
      p_workspace_id,
      'telegram.edit',
      v_order_id,
      jsonb_build_object('order_id', v_order_id),
      'tg:edit:pcdead:' || v_event_id::text
    )
  on conflict (dedupe_key) do nothing;

  return true;
end;
$$;

revoke all on function public.complete_pochta_cancel(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.complete_pochta_cancel(uuid, uuid, text) to service_role;

-- 11) apply_pochta_status: state = POSILKA holati, buyurtmaniki emas; orders -> payments qulf tartibi
create or replace function public.apply_pochta_status(
  p_workspace_id uuid,
  p_shipment_id uuid,
  p_pochta_status text,
  p_remote_is_test boolean,
  p_remote_updated_at timestamptz,
  p_cod_amount_uzs bigint,
  p_partial_at timestamptz,
  p_attempt_count int default null,
  p_tracking_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_order_id uuid;
  v_order public.orders%rowtype;
  v_ship public.pochta_shipments%rowtype;
  v_status text := btrim(coalesce(p_pochta_status, ''));
  v_next_state text;
  v_url text;
  v_auto_deliver boolean := false;
  v_has_partial boolean := false;
  v_cod_mismatch boolean := false;
  v_event_id bigint;
  v_ts_key text;
begin
  select ps.order_id
  into v_order_id
  from public.pochta_shipments ps
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id;

  if not found then
    raise exception 'SHIPMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Qulf tartibi: orders -> pochta_shipments (va deliver/ship ichida orders -> payments)
  select *
  into v_order
  from public.orders o
  where o.id = v_order_id
    and o.workspace_id = p_workspace_id
  for update;

  select *
  into v_ship
  from public.pochta_shipments ps
  where ps.id = p_shipment_id
    and ps.workspace_id = p_workspace_id
  for update;

  v_url := case
    when p_tracking_url is not null and btrim(p_tracking_url) like 'https://%'
      then btrim(p_tracking_url)
    else v_ship.tracking_url
  end;

  -- is_test farqi: buyurtma o'zgarmaydi, ops ogohlantirishi
  if p_remote_is_test is not null and p_remote_is_test is distinct from v_ship.is_test then
    update public.pochta_shipments ps
    set
      error_code = 'test_mode_mismatch',
      last_synced_at = v_now,
      updated_at = v_now
    where ps.id = p_shipment_id;

    perform public.enqueue_pochta_ops_alert(p_workspace_id, v_order.id, 'pochta_test_mismatch', p_shipment_id::text);

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      p_workspace_id,
      'telegram.edit',
      v_order.id,
      jsonb_build_object('order_id', v_order.id),
      'tg:edit:ptest_mm:' || p_shipment_id::text
    )
    on conflict (dedupe_key) do nothing;

    return jsonb_build_object('changed', false, 'reason', 'test_mode_mismatch');
  end if;

  -- updated_at tartibi: eski yoki teng holat qayta qo'llanmaydi, lekin last_synced_at yangilanadi
  if v_ship.remote_updated_at is not null and p_remote_updated_at is not null then
    if p_remote_updated_at < v_ship.remote_updated_at then
      update public.pochta_shipments ps
      set last_synced_at = v_now
      where ps.id = p_shipment_id;

      return jsonb_build_object('changed', false, 'reason', 'stale_timestamp');
    end if;

    if p_remote_updated_at = v_ship.remote_updated_at
       and v_status is not distinct from v_ship.pochta_status then
      update public.pochta_shipments ps
      set last_synced_at = v_now
      where ps.id = p_shipment_id;

      return jsonb_build_object('changed', false, 'reason', 'equal_timestamp');
    end if;
  end if;

  -- Item 2: buyurtmani FAQAT state='active' jo'natma o'zgartiradi.
  -- Boshqa state'da (failed/detached/cancelled/delivered/returned/creating) faqat pochta_status va last_synced_at yangilanadi.
  if v_ship.state <> 'active' then
    update public.pochta_shipments ps
    set
      pochta_status = v_status,
      tracking_url = v_url,
      remote_updated_at = coalesce(p_remote_updated_at, ps.remote_updated_at),
      last_synced_at = v_now,
      updated_at = v_now
    where ps.id = p_shipment_id;

    if v_status in ('delivered', 'returned') and v_ship.state <> v_status then
      perform public.enqueue_pochta_ops_alert(
        p_workspace_id,
        v_order.id,
        'pochta_outcome_conflict',
        v_ship.state || '_vs_' || v_status
      );
    end if;

    return jsonb_build_object('changed', false, 'reason', 'shipment_not_active', 'parcel_state', v_ship.state);
  end if;

  -- state = POSILKA holati (buyurtmaniki emas)
  if v_status = 'delivered' then
    v_next_state := 'delivered';
  elsif v_status = 'returned' then
    v_next_state := 'returned';
  elsif v_status = 'cancelled' then
    v_next_state := 'cancelled';
  else
    v_next_state := v_ship.state;
  end if;

  v_ts_key := coalesce(extract(epoch from p_remote_updated_at)::bigint::text, extract(epoch from v_now)::bigint::text);

  -- Sinov jo'natmasi: buyurtma HECH QACHON o'zgarmaydi
  if v_ship.is_test then
    update public.pochta_shipments ps
    set
      state = v_next_state,
      pochta_status = v_status,
      tracking_url = v_url,
      remote_updated_at = coalesce(p_remote_updated_at, ps.remote_updated_at),
      last_synced_at = v_now,
      updated_at = v_now
    where ps.id = p_shipment_id;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      p_workspace_id,
      'telegram.edit',
      v_order.id,
      jsonb_build_object('order_id', v_order.id),
      'tg:edit:psync_test:' || p_shipment_id::text || ':' || v_status || ':' || v_ts_key
    )
    on conflict (dedupe_key) do nothing;

    return jsonb_build_object('changed', true, 'is_test', true, 'parcel_state', v_next_state);
  end if;

  -- Yakuniy buyurtma (delivered/returned/cancelled): posilka holati baribir yakunlanadi
  if v_order.fulfillment_status in ('delivered', 'returned', 'cancelled') then
    update public.pochta_shipments ps
    set
      state = v_next_state,
      pochta_status = v_status,
      tracking_url = v_url,
      remote_updated_at = coalesce(p_remote_updated_at, ps.remote_updated_at),
      last_synced_at = v_now,
      updated_at = v_now
    where ps.id = p_shipment_id;

    if (v_order.fulfillment_status = 'delivered' and v_status = 'returned')
       or (v_order.fulfillment_status = 'returned' and v_status = 'delivered') then
      perform public.enqueue_pochta_ops_alert(
        p_workspace_id,
        v_order.id,
        'pochta_outcome_conflict',
        v_order.fulfillment_status || '_vs_' || v_status
      );
    end if;

    if v_ship.state is distinct from v_next_state
       or v_ship.pochta_status is distinct from v_status then
      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
      values (
        p_workspace_id,
        'telegram.edit',
        v_order.id,
        jsonb_build_object('order_id', v_order.id),
        'tg:edit:psync_term:' || p_shipment_id::text || ':' || v_status || ':' || v_ts_key
      )
      on conflict (dedupe_key) do nothing;
    end if;

    return jsonb_build_object('changed', true, 'order_terminal', true, 'parcel_state', v_next_state);
  end if;

  -- Real posilka holatlari
  if v_status = 'created' then
    update public.pochta_shipments ps
    set
      state = v_next_state,
      pochta_status = v_status,
      tracking_url = v_url,
      remote_updated_at = coalesce(p_remote_updated_at, ps.remote_updated_at),
      last_synced_at = v_now,
      updated_at = v_now
    where ps.id = p_shipment_id;

    return jsonb_build_object('changed', false, 'parcel_state', v_next_state);
  end if;

  if v_status = 'cancelled' then
    update public.pochta_shipments ps
    set
      state = 'cancelled',
      pochta_status = 'cancelled',
      tracking_url = v_url,
      remote_updated_at = coalesce(p_remote_updated_at, ps.remote_updated_at),
      last_synced_at = v_now,
      updated_at = v_now
    where ps.id = p_shipment_id;

    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      p_workspace_id, v_order.id, 'pochta', v_ship.state, 'cancelled', 'pochta:Oson Pochta',
      jsonb_build_object('action', 'remote_cancelled', 'shipment_id', p_shipment_id)
    )
    returning id into v_event_id;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values
      (
        p_workspace_id,
        'telegram.reply',
        v_order.id,
        jsonb_build_object(
          'order_id', v_order.id,
          'text', '📮 Oson Pochtadagi jo''natma bekor qilindi'
        ),
        'tg:reply:pcancelled:' || p_shipment_id::text
      ),
      (
        p_workspace_id,
        'telegram.edit',
        v_order.id,
        jsonb_build_object('order_id', v_order.id),
        'tg:edit:pcancelled:' || v_event_id::text
      )
    on conflict (dedupe_key) do nothing;

    return jsonb_build_object('changed', true, 'parcel_state', 'cancelled');
  end if;

  if v_status in (
    'picked_up', 'at_warehouse', 'sorting', 'in_transit',
    'at_branch', 'out_for_delivery', 'delivery_failed', 'returning'
  ) then
    -- Item 1: pochta_status ni ship chaqirishdan OLDIN yozamiz (trigger urilmasin)
    update public.pochta_shipments ps
    set
      state = v_next_state,
      pochta_status = v_status,
      tracking_url = v_url,
      remote_updated_at = coalesce(p_remote_updated_at, ps.remote_updated_at),
      last_synced_at = v_now,
      updated_at = v_now
    where ps.id = p_shipment_id;

    if v_order.stage = 'placed' and v_order.fulfillment_status = 'confirmed' then
      perform * from public.apply_fulfillment_action(
        p_workspace_id,
        v_order.id,
        'ship',
        'pochta:Oson Pochta',
        null,
        null
      );
    end if;

    if v_status = 'delivery_failed' then
      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
      values (
        p_workspace_id,
        'telegram.reply',
        v_order.id,
        jsonb_build_object(
          'order_id', v_order.id,
          'text', '⚠️ Oson Pochta: topshirish amalga oshmadi (urinish: ' || coalesce(p_attempt_count, 1)::text || ')'
        ),
        'tg:reply:pfail:' || p_shipment_id::text || ':' || coalesce(p_attempt_count, 1)::text || ':' || v_ts_key
      )
      on conflict (dedupe_key) do nothing;
    end if;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      p_workspace_id,
      'telegram.edit',
      v_order.id,
      jsonb_build_object('order_id', v_order.id),
      'tg:edit:psync:' || p_shipment_id::text || ':' || v_status || ':' || v_ts_key
    )
    on conflict (dedupe_key) do nothing;

    return jsonb_build_object('changed', true, 'parcel_state', v_next_state);
  end if;

  if v_status = 'returned' then
    -- Item 1: pochta_status ni ship/return chaqirishdan OLDIN yozamiz
    update public.pochta_shipments ps
    set
      state = 'returned',
      pochta_status = 'returned',
      tracking_url = v_url,
      remote_updated_at = coalesce(p_remote_updated_at, ps.remote_updated_at),
      last_synced_at = v_now,
      updated_at = v_now
    where ps.id = p_shipment_id;

    if v_order.stage = 'placed' and v_order.fulfillment_status = 'confirmed' then
      perform * from public.apply_fulfillment_action(
        p_workspace_id, v_order.id, 'ship', 'pochta:Oson Pochta', null, null
      );
      select * into v_order from public.orders o where o.id = v_order.id;
    end if;

    if v_order.stage = 'placed' and v_order.fulfillment_status = 'shipped' then
      perform * from public.apply_fulfillment_action(
        p_workspace_id, v_order.id, 'return', 'pochta:Oson Pochta', null, null
      );
    end if;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      p_workspace_id,
      'telegram.edit',
      v_order.id,
      jsonb_build_object('order_id', v_order.id),
      'tg:edit:psync_ret:' || p_shipment_id::text || ':' || v_ts_key
    )
    on conflict (dedupe_key) do nothing;

    return jsonb_build_object('changed', true, 'parcel_state', 'returned');
  end if;

  if v_status = 'delivered' then
    select coalesce((i.config ->> 'auto_deliver')::boolean, false)
    into v_auto_deliver
    from public.integrations i
    where i.workspace_id = p_workspace_id
      and i.provider = 'oson_pochta'
      and i.status <> 'disabled'
    limit 1;

    v_has_partial := (p_partial_at is not null);
    v_cod_mismatch := (p_cod_amount_uzs is null)
      or (p_cod_amount_uzs * 100 <> v_ship.cod_tiyin)
      or (v_ship.cod_tiyin <> v_order.cod_tiyin);

    -- Item 1: pochta_status va state='delivered' ni ship/deliver chaqirishdan OLDIN yozamiz
    update public.pochta_shipments ps
    set
      state = 'delivered',
      pochta_status = 'delivered',
      tracking_url = v_url,
      error_code = case
        when v_has_partial then 'partial_delivery'
        when v_cod_mismatch then 'cod_mismatch'
        else ps.error_code
      end,
      remote_updated_at = coalesce(p_remote_updated_at, ps.remote_updated_at),
      last_synced_at = v_now,
      updated_at = v_now
    where ps.id = p_shipment_id;

    if v_order.stage = 'placed' and v_order.fulfillment_status = 'confirmed' then
      perform * from public.apply_fulfillment_action(
        p_workspace_id, v_order.id, 'ship', 'pochta:Oson Pochta', null, null
      );
      select * into v_order from public.orders o where o.id = v_order.id;
    end if;

    if v_has_partial or v_cod_mismatch then
      perform public.enqueue_pochta_ops_alert(
        p_workspace_id,
        v_order.id,
        'pochta_price_mismatch',
        case when v_has_partial then 'partial' else 'cod' end
      );

      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
      values
        (
          p_workspace_id,
          'telegram.reply',
          v_order.id,
          jsonb_build_object(
            'order_id', v_order.id,
            'text', '⚠️ Oson Pochta: posilka yetkazildi, lekin summa yoki qisman topshirish farq qildi. Pulni qo''lda tekshiring.'
          ),
          'tg:reply:pmismatch:' || p_shipment_id::text
        ),
        (
          p_workspace_id,
          'telegram.edit',
          v_order.id,
          jsonb_build_object('order_id', v_order.id),
          'tg:edit:pmismatch:' || p_shipment_id::text
        )
      on conflict (dedupe_key) do nothing;

      return jsonb_build_object('changed', true, 'parcel_state', 'delivered', 'order_delivered', false, 'reason', 'mismatch');
    end if;

    if not coalesce(v_auto_deliver, false) then
      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
      values (
        p_workspace_id,
        'telegram.edit',
        v_order.id,
        jsonb_build_object('order_id', v_order.id),
        'tg:edit:pdeliv_manual:' || p_shipment_id::text
      )
      on conflict (dedupe_key) do nothing;

      return jsonb_build_object('changed', true, 'parcel_state', 'delivered', 'order_delivered', false, 'reason', 'auto_deliver_off');
    end if;

    -- auto_deliver = true va barcha shartlar mos: PRICE_MISMATCH ichki blokda ushlanadi,
    -- PAYMENT_IN_PROGRESS esa butun tranzaksiyani qaytarib retry qiladi.
    if v_order.stage = 'placed' and v_order.fulfillment_status = 'shipped' then
      begin
        perform * from public.apply_fulfillment_action(
          p_workspace_id,
          v_order.id,
          'deliver',
          'pochta:Oson Pochta',
          null,
          null
        );
      exception
        when others then
          if sqlerrm like '%PRICE_MISMATCH%' then
            update public.pochta_shipments ps
            set error_code = 'price_mismatch', updated_at = v_now
            where ps.id = p_shipment_id;

            perform public.enqueue_pochta_ops_alert(
              p_workspace_id,
              v_order.id,
              'pochta_price_mismatch',
              'rpc_price_mismatch'
            );

            insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
            values (
              p_workspace_id,
              'telegram.reply',
              v_order.id,
              jsonb_build_object(
                'order_id', v_order.id,
                'text', '⚠️ Oson Pochta: posilka yetkazildi, lekin to''lov summasida farq bor. Pulni qo''lda tekshiring.'
              ),
              'tg:reply:prpcmismatch:' || p_shipment_id::text
            )
            on conflict (dedupe_key) do nothing;

            insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
            values (
              p_workspace_id,
              'telegram.edit',
              v_order.id,
              jsonb_build_object('order_id', v_order.id),
              'tg:edit:prpcmismatch:' || p_shipment_id::text
            )
            on conflict (dedupe_key) do nothing;

            return jsonb_build_object('changed', true, 'parcel_state', 'delivered', 'order_delivered', false, 'reason', 'price_mismatch');
          else
            raise;
          end if;
      end;
    end if;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      p_workspace_id,
      'telegram.edit',
      v_order.id,
      jsonb_build_object('order_id', v_order.id),
      'tg:edit:pdeliv_ok:' || p_shipment_id::text
    )
    on conflict (dedupe_key) do nothing;

    return jsonb_build_object('changed', true, 'parcel_state', 'delivered', 'order_delivered', true);
  end if;

  -- Notanish pochta holati: saqlanadi, buyurtma o'zgarmaydi
  update public.pochta_shipments ps
  set
    pochta_status = v_status,
    tracking_url = v_url,
    remote_updated_at = coalesce(p_remote_updated_at, ps.remote_updated_at),
    last_synced_at = v_now,
    updated_at = v_now
  where ps.id = p_shipment_id;

  return jsonb_build_object('changed', true, 'parcel_state', v_next_state, 'unknown_status', true);
end;
$$;

revoke all on function public.apply_pochta_status(uuid, uuid, text, boolean, timestamptz, bigint, timestamptz, int, text) from public, anon, authenticated;
grant execute on function public.apply_pochta_status(uuid, uuid, text, boolean, timestamptz, bigint, timestamptz, int, text) to service_role;

-- 12) enqueue_stale_pochta_syncs: 6 soatdan beri tekshirilmagan faol jo'natmalarni navbatga qo'yish
create or replace function public.enqueue_stale_pochta_syncs(
  p_limit int default 5
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_lim int := greatest(1, least(coalesce(p_limit, 5), 20));
  v_bucket bigint := floor(extract(epoch from v_now) / 21600)::bigint;
  v_row record;
  v_count int := 0;
begin
  for v_row in
    select ps.id, ps.workspace_id, ps.order_id
    from public.pochta_shipments ps
    where ps.state = 'active'
      and ps.tracking is not null
      and coalesce(ps.last_synced_at, ps.created_at) < v_now - interval '6 hours'
    order by coalesce(ps.last_synced_at, ps.created_at) asc
    limit v_lim
    for update skip locked
  loop
    update public.pochta_shipments ps
    set last_synced_at = v_now
    where ps.id = v_row.id;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      v_row.workspace_id,
      'pochta.sync',
      v_row.order_id,
      jsonb_build_object('shipment_id', v_row.id, 'source', 'stale_check'),
      'pochta:stale:' || v_row.id::text || ':' || v_bucket::text
    )
    on conflict (dedupe_key) do nothing;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.enqueue_stale_pochta_syncs(int) from public, anon, authenticated;
grant execute on function public.enqueue_stale_pochta_syncs(int) to service_role;

insert into public.schema_migrations (version, name)
values (25, '0025_m30b_pochta_shipments')
on conflict (version) do nothing;
