-- M62: operator amali sahifada (yoki Telegram kartasida) ko'ringan holatga bog'lanadi.
-- Solishtirish va yozish bitta tranzaksiyada, buyurtma qulfi ostida. Amalning o'zi eski funksiyalarda qoladi.
-- Yangi funksiyalar xolos: eski kod bu migratsiya bilan o'zgarishsiz ishlaydi.

-- 1) Holat amallari: call, confirm, cancel, ship, deliver, return
create or replace function public.apply_operator_action(
  p_workspace_id uuid,
  p_order_id uuid,
  p_action text,
  p_actor text,
  p_expected_status text,
  p_cancel_reason text default null,
  p_update_id bigint default null
)
returns table (
  changed boolean,
  duplicate boolean,
  from_status text,
  to_status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if p_expected_status is null then
    raise exception 'EXPECTED_STATUS_REQUIRED' using errcode = '22023';
  end if;

  select o.fulfillment_status into v_status
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Takror kelgan Telegram update'i "boshqa odam o'zgartirgan" deb ko'rinmasin
  if p_update_id is not null
     and exists (select 1 from public.telegram_updates u where u.update_id = p_update_id) then
    return query select false, true, v_status, v_status;
    return;
  end if;

  if v_status <> p_expected_status then
    return query select false, false, v_status, v_status;
    return;
  end if;

  if p_action in ('ship', 'deliver', 'return') then
    return query
    select r.changed, r.duplicate, r.from_status, r.to_status
    from public.apply_fulfillment_action(p_workspace_id, p_order_id, p_action, p_actor, null, p_update_id) r;
  else
    return query
    select r.changed, r.duplicate, r.from_status, r.to_status
    from public.apply_telegram_action(p_workspace_id, p_order_id, p_action, p_actor, p_update_id, p_cancel_reason) r;
  end if;
end;
$$;

revoke all on function public.apply_operator_action(uuid, uuid, text, text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.apply_operator_action(uuid, uuid, text, text, text, text, bigint)
  to service_role;

-- 2) Izoh va qayta aloqa vaqti: sahifa ochilgandagi qiymat hali o'sha bo'lsa yoziladi
create or replace function public.save_order_followup(
  p_workspace_id uuid,
  p_order_id uuid,
  p_note text,
  p_callback_at timestamptz,
  p_prev_note text,
  p_prev_callback_at timestamptz,
  p_actor text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note text;
  v_callback timestamptz;
begin
  select o.operator_note, o.callback_at into v_note, v_callback
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Sahifa vaqtni daqiqagacha ko'rsatadi
  if coalesce(v_note, '') <> coalesce(p_prev_note, '')
     or date_trunc('minute', v_callback) is distinct from date_trunc('minute', p_prev_callback_at) then
    raise exception 'FOLLOWUP_CONFLICT' using errcode = 'P0001';
  end if;

  return public.set_order_followup(
    p_workspace_id,
    p_order_id,
    p_note,
    -- Vaqtga tegilmagan: bazadagi aniq qiymat qoladi, o'tib ketgan vaqt izohni to'smaydi
    case
      when p_callback_at is not distinct from p_prev_callback_at then v_callback
      else p_callback_at
    end,
    p_actor
  );
end;
$$;

revoke all on function public.save_order_followup(uuid, uuid, text, timestamptz, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.save_order_followup(uuid, uuid, text, timestamptz, text, timestamptz, text)
  to service_role;

insert into public.schema_migrations (version, name)
values (36, '0036_m62_operator_guard')
on conflict (version) do nothing;
