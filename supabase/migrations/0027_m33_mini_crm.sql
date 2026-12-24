-- M33: mini CRM (kabinetdan buyurtma boshqarish) va ixtiyoriy Telegram guruh.
-- Holat o'zgarishi eski RPC'larda qoladi (apply_telegram_action, apply_fulfillment_action).

-- 1) Operator izohi va qayta aloqa vaqti
alter table public.orders
  add column if not exists operator_note text,
  add column if not exists callback_at timestamptz;

alter table public.orders
  drop constraint if exists orders_operator_note_len;
alter table public.orders
  add constraint orders_operator_note_len
  check (operator_note is null or char_length(operator_note) <= 500);

create index if not exists orders_callback_due
  on public.orders (workspace_id, callback_at)
  where callback_at is not null and fulfillment_status = 'new';

-- 2) Izoh va qayta aloqa vaqtini saqlash. Izoh matni order_events ga yozilmaydi.
create or replace function public.set_order_followup(
  p_workspace_id uuid,
  p_order_id uuid,
  p_note text,
  p_callback_at timestamptz,
  p_actor text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if nullif(btrim(coalesce(p_actor, '')), '') is null then
    raise exception 'INVALID_ACTOR' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'INVALID_NOTE' using errcode = '22023';
  end if;

  select * into v_order
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_order.customer_phone = '000000000000' then
    raise exception 'CUSTOMER_ERASED' using errcode = '22023';
  end if;

  if v_note is not distinct from v_order.operator_note
     and p_callback_at is not distinct from v_order.callback_at then
    return false;
  end if;

  -- Vaqt faqat yangi lidga va kelajakka qo'yiladi; tozalash va izoh har doim mumkin.
  if p_callback_at is not null and p_callback_at is distinct from v_order.callback_at then
    if v_order.fulfillment_status <> 'new' then
      raise exception 'CALLBACK_CLOSED' using errcode = '22023';
    end if;
    if p_callback_at <= now() or p_callback_at > now() + interval '60 days' then
      raise exception 'INVALID_CALLBACK' using errcode = '22023';
    end if;
  end if;

  update public.orders
  set operator_note = v_note,
      callback_at = p_callback_at,
      updated_at = now()
  where id = p_order_id
    and workspace_id = p_workspace_id;

  insert into public.order_events (workspace_id, order_id, type, from_value, to_value, actor, data)
  values (
    p_workspace_id,
    p_order_id,
    'followup',
    null,
    null,
    p_actor,
    jsonb_build_object(
      'note_changed', v_note is distinct from v_order.operator_note,
      'callback_at', p_callback_at
    )
  );
  return true;
end;
$$;

revoke all on function public.set_order_followup(uuid, uuid, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.set_order_followup(uuid, uuid, text, timestamptz, text)
  to service_role;

-- 3) Mijoz ma'lumoti o'chirilganda izoh ham o'chadi (erase_customer_data o'zgarmaydi)
create or replace function public.clear_followup_on_erase()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.customer_phone = '000000000000' then
    new.operator_note := null;
    new.callback_at := null;
  end if;
  return new;
end;
$$;

revoke all on function public.clear_followup_on_erase() from public, anon, authenticated;

drop trigger if exists orders_clear_followup_on_erase on public.orders;
create trigger orders_clear_followup_on_erase
  before update of customer_phone on public.orders
  for each row
  execute function public.clear_followup_on_erase();

-- 4) Telegram'siz do'kon: xabar 'done' bo'lib yopiladi (last_error = 'no_chat').
--    Bunday lid kabinetda turadi, "yo'qolgan" emas.
create or replace function public.is_order_tg_lost(
  p_telegram_message_id bigint,
  p_created_at timestamptz,
  p_tg_new_status text
)
returns boolean
language sql
stable
set search_path = public
as $$
  select
    p_telegram_message_id is null
    and coalesce(p_tg_new_status, '') <> 'done'
    and (
      p_created_at <= now() - interval '5 minutes'
      or coalesce(p_tg_new_status, '') = 'dead'
    );
$$;

revoke all on function public.is_order_tg_lost(bigint, timestamptz, text) from public, anon, authenticated;
grant execute on function public.is_order_tg_lost(bigint, timestamptz, text) to service_role;

--    outbox_complete: 0012 dan ko'chirish; 'no_chat' da done_at yo'q, yetkazish tezligiga qo'shilmaydi.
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
    done_at = case when p_note = 'no_chat' then null else now() end,
    locked_until = null,
    last_error = case when p_note is null then null else left(p_note, 500) end
  where id = p_id;
end;
$$;

revoke all on function public.outbox_complete(bigint, text) from public, anon, authenticated;
grant execute on function public.outbox_complete(bigint, text) to service_role;

-- 5) Guruh keyin ulansa, oxirgi 24 soatdagi ochiq lidlar (ko'pi bilan 20 ta) guruhga boradi
create or replace function public.requeue_leads_on_telegram_connect()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.telegram_chat_id is null and new.telegram_chat_id is not null then
    update public.outbox ob
    set status = 'pending',
        attempts = 0,
        next_attempt_at = now(),
        locked_until = null,
        last_error = null
    where ob.id in (
      select q.id
      from public.orders o
      join public.outbox q on q.dedupe_key = 'tg:new:' || o.id::text
      where o.workspace_id = new.id
        and o.telegram_message_id is null
        and o.fulfillment_status in ('new', 'confirmed')
        and o.created_at > now() - interval '24 hours'
        and q.status = 'done'
        and q.last_error = 'no_chat'
      order by o.created_at desc
      limit 20
    );
  end if;
  return new;
end;
$$;

revoke all on function public.requeue_leads_on_telegram_connect() from public, anon, authenticated;

drop trigger if exists workspaces_requeue_leads_on_connect on public.workspaces;
create trigger workspaces_requeue_leads_on_connect
  after update of telegram_chat_id on public.workspaces
  for each row
  execute function public.requeue_leads_on_telegram_connect();

-- 6) apply_fulfillment_action: 0025 bilan aynan bir xil, faqat 'seller:%' actor qo'shildi (kabinet)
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
     and coalesce(p_actor, '') not like 'pochta:%'
     and coalesce(p_actor, '') not like 'seller:%' then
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

insert into public.schema_migrations (version, name)
values (27, '0027_m33_mini_crm.sql')
on conflict (version) do nothing;
