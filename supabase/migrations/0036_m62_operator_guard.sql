-- M62: operator amali u ko'rgan buyurtma versiyasiga bog'lanadi.
-- Holatni solishtirish yetmaydi: xaridor bekor qilingan lidni qayta rasmiylashtirsa (0022) holat yana 'new'
-- bo'ladi va eski sahifadagi "Bekor" yangi buyurtmani yopib qo'yadi. Versiya esa faqat oshadi.
-- Solishtirish va yozish bitta tranzaksiyada, buyurtma qulfi ostida. Amalning o'zi eski funksiyalarda qoladi.
-- Ustun va yangi funksiyalar qo'shiladi xolos: eski kod bu migratsiya bilan o'zgarishsiz ishlaydi.

-- 1) Buyurtma versiyasi: fulfillment holati o'zgarganda yoki xaridor rasmiylashtirganda +1
alter table public.orders
  add column if not exists status_version int not null default 0;

create or replace function public.bump_order_status_version()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.status_version := old.status_version + case
    when new.fulfillment_status is distinct from old.fulfillment_status
      or (new.stage = 'placed' and old.stage <> 'placed') then 1
    else 0
  end;
  return new;
end;
$$;

revoke all on function public.bump_order_status_version() from public, anon, authenticated;

-- BEFORE trigger'lar nom tartibida ishlaydi. 'zz': orders_revive_cancelled_before (0022) holatni
-- o'zgartirib bo'lgandan KEYIN ko'rishi shart. Ustun ro'yxati ataylab yo'q: 0022 holatni trigger ichida
-- o'zgartiradi, `update of fulfillment_status` uni sezmasdi.
drop trigger if exists orders_zz_status_version on public.orders;
create trigger orders_zz_status_version
  before update on public.orders
  for each row
  execute function public.bump_order_status_version();

-- 2) Operator amallari: kabinet va Telegram tugmalari
create or replace function public.apply_operator_action(
  p_workspace_id uuid,
  p_order_id uuid,
  p_action text,
  p_actor text,
  p_expected_version int,
  p_cancel_reason text default null,
  p_actor_tg_id bigint default null,
  p_update_id bigint default null
)
returns table (
  changed boolean,
  duplicate boolean,
  armed boolean,
  stale boolean,
  from_status text,
  to_status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_version int;
begin
  -- Versiyasiz amal faqat eski Telegram kartasidan kelishi mumkin
  if p_expected_version is null and p_update_id is null then
    raise exception 'EXPECTED_VERSION_REQUIRED' using errcode = '22023';
  end if;

  select o.fulfillment_status, o.status_version into v_status, v_version
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Takror kelgan Telegram update'i "karta eskirgan" deb ko'rinmasin
  if p_update_id is not null
     and exists (select 1 from public.telegram_updates u where u.update_id = p_update_id) then
    return query select false, true, false, false, v_status, v_status;
    return;
  end if;

  if p_expected_version is distinct from v_version then
    -- Karta yangi holat va yangi tugmalar bilan qayta chiziladi
    if p_update_id is not null then
      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
      values (
        p_workspace_id, 'telegram.edit', p_order_id,
        jsonb_build_object('order_id', p_order_id, 'reason', 'stale_card'),
        'tg:edit:stale:' || p_order_id::text || ':' || p_update_id::text
      )
      on conflict (dedupe_key) do nothing;
    end if;
    return query select false, false, false, true, v_status, v_status;
    return;
  end if;

  if p_action in ('ship', 'deliver', 'return') then
    return query
    select r.changed, r.duplicate, r.armed, false, r.from_status, r.to_status
    from public.apply_fulfillment_action(
      p_workspace_id, p_order_id, p_action, p_actor, p_actor_tg_id, p_update_id
    ) r;
  else
    return query
    select r.changed, r.duplicate, false, false, r.from_status, r.to_status
    from public.apply_telegram_action(
      p_workspace_id, p_order_id, p_action, p_actor, p_update_id, p_cancel_reason
    ) r;
  end if;
end;
$$;

revoke all on function public.apply_operator_action(uuid, uuid, text, text, int, text, bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.apply_operator_action(uuid, uuid, text, text, int, text, bigint, bigint)
  to service_role;

-- 3) Izoh va qayta aloqa vaqti: sahifa ochilgandagi qiymat hali o'sha bo'lsa yoziladi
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
