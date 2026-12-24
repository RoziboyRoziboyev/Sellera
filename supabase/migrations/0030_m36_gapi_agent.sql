-- M36 (oldingi M31): GAPI ovozli agenti — agent_calls jadvali, customers.agent_opt_out,
-- integrations.provider ('gapi'), outbox.topic ('agent.*'), o'chirish triggeri va RPC'lar.
-- 0001..0029 migratsiyalari o'zgartirilmaydi.

-- 1) integrations.provider check'iga 'gapi' qo'shiladi (mavjud 6 tasi qoladi)
alter table public.integrations
  drop constraint if exists integrations_provider_check;

alter table public.integrations
  add constraint integrations_provider_check
  check (provider in ('atmos', 'meta_capi', 'crm_5crm', 'crm_webhook', 'oson_pochta', 'lead_form', 'gapi'));

-- 2) outbox.topic check cheklovini dinamik topib yangilaymiz (0025 dagi hamma topic qoladi)
do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    join pg_attribute a on a.attrelid = t.oid and a.attname = 'topic'
    where n.nspname = 'public'
      and t.relname = 'outbox'
      and c.contype = 'c'
      and a.attnum = any(c.conkey)
  loop
    execute format('alter table public.outbox drop constraint %I', v_conname);
  end loop;
end $$;

alter table public.outbox
  add constraint outbox_topic_check
  check (
    topic in (
      'telegram.send',
      'telegram.edit',
      'telegram.reply',
      'capi.send',
      'crm.upsert',
      'crm.update',
      'pochta.geo',
      'pochta.sync',
      'pochta.create',
      'pochta.cancel',
      'agent.setup',
      'agent.call',
      'agent.sync',
      'agent.transcript'
    )
  );

-- 3) Mijoz "boshqa qo'ng'iroq qilmang" bayrog'i
alter table public.customers
  add column if not exists agent_opt_out boolean not null default false;

-- 4) agent_calls jadvali
create table public.agent_calls (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade,
  kind text not null check (kind in ('test', 'abandoned', 'cod', 'form')),
  attempt int not null default 1 check (attempt in (1, 2)),
  state text not null check (state in ('queued', 'dialing', 'ended', 'failed', 'skipped')),
  gapi_call_id text,
  room text,
  end_reason text,
  outcome text,
  error_code text,
  duration_seconds numeric check (duration_seconds is null or duration_seconds >= 0),
  charged_g numeric check (charged_g is null or charged_g >= 0),
  decision text check (decision is null or decision in ('confirmed', 'refused', 'callback', 'do_not_call')),
  heard_address text check (heard_address is null or char_length(heard_address) <= 500),
  heard_note text check (heard_note is null or char_length(heard_note) <= 500),
  callback_text text check (callback_text is null or char_length(callback_text) <= 500),
  test_phone text check (kind = 'test' or test_phone is null),
  -- Sinov qaysi kalit bilan qilingani: token almashsa eski sinov hisoblanmaydi
  key_version text,
  -- Suhbat matni: [{"role": "...", "text": "..."}], faqat buyurtma qo'ng'iroqlarida
  transcript jsonb check (
    transcript is null
    or (jsonb_typeof(transcript) = 'array' and octet_length(transcript::text) <= 65536)
  ),
  scheduled_at timestamptz not null default now(),
  dialed_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint agent_calls_order_kind_check check (
    (kind = 'test' and order_id is null)
    or (kind in ('abandoned', 'cod', 'form') and order_id is not null)
  ),
  constraint agent_calls_order_kind_attempt_uniq unique (order_id, kind, attempt)
);

create unique index agent_calls_one_open_per_order
  on public.agent_calls (order_id)
  where order_id is not null and state in ('queued', 'dialing');

create unique index agent_calls_gapi_call_id_uniq
  on public.agent_calls (gapi_call_id)
  where gapi_call_id is not null;

create unique index agent_calls_room_uniq
  on public.agent_calls (room)
  where room is not null;

create index agent_calls_ws_created_idx
  on public.agent_calls (workspace_id, created_at desc);

create index agent_calls_ws_order_idx
  on public.agent_calls (workspace_id, order_id, created_at desc);

alter table public.agent_calls enable row level security;
revoke all on table public.agent_calls from public, anon, authenticated;
grant select, insert, update, delete on table public.agent_calls to service_role;

-- 5) Mijoz o'chirilganda (erase_customer_data ta'rifiga tegmasdan) agent eshitgan matnlarni tozalash
create or replace function public.scrub_agent_calls_on_order_erase()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.customer_phone = '000000000000'
     and old.customer_phone is distinct from '000000000000' then
    update public.agent_calls ac
    set
      heard_address = null,
      heard_note = null,
      callback_text = null,
      transcript = null,
      state = case when ac.state = 'queued' then 'skipped' else ac.state end,
      ended_at = case when ac.state = 'queued' then coalesce(ac.ended_at, now()) else ac.ended_at end,
      updated_at = now()
    where ac.order_id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function public.scrub_agent_calls_on_order_erase() from public, anon, authenticated;

drop trigger if exists orders_scrub_agent_calls_on_erase on public.orders;
create trigger orders_scrub_agent_calls_on_erase
  after update on public.orders
  for each row
  execute function public.scrub_agent_calls_on_order_erase();

-- 6) Toshkent 09:00-20:00 ish vaqti oynasi
create or replace function public.next_agent_window_start(
  p_now timestamptz default now()
)
returns timestamptz
language plpgsql
immutable
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_local timestamp := v_now at time zone 'Asia/Tashkent';
  v_time time := v_local::time;
begin
  if v_time >= time '09:00:00' and v_time < time '20:00:00' then
    return v_now;
  elsif v_time < time '09:00:00' then
    return (date_trunc('day', v_local) + interval '9 hours') at time zone 'Asia/Tashkent';
  else
    return (date_trunc('day', v_local) + interval '1 day 9 hours') at time zone 'Asia/Tashkent';
  end if;
end;
$$;

revoke all on function public.next_agent_window_start(timestamptz) from public, anon, authenticated;
grant execute on function public.next_agent_window_start(timestamptz) to service_role;

-- 6b) Agent faqat Pro va Agency tarifida, sinov davrida yopiq. Tarifsiz (eski) do'kon cheklovsiz.
create or replace function public.workspace_can_use_agent(
  p_workspace_id uuid,
  p_now timestamptz default now()
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.workspace_can_sell(p_workspace_id, p_now)
     and coalesce((
       select not w.is_trial and (w.plan is null or pl.gapi)
       from public.workspaces w
       left join public.plan_limits pl on pl.plan = w.plan
       where w.id = p_workspace_id
     ), false);
$$;

revoke all on function public.workspace_can_use_agent(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.workspace_can_use_agent(uuid, timestamptz) to service_role;

-- 7) Navbatga mos qo'ng'iroqlarni qo'yish (Tuzatish #1: pg_advisory_xact_lock + har qator oldidan qayta tekshiruv)
create or replace function public.enqueue_due_agent_calls(
  p_limit int default 5,
  p_now timestamptz default now()
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_lim int := greatest(1, least(coalesce(p_limit, 5), 50));
  v_local_time time := (v_now at time zone 'Asia/Tashkent')::time;
  v_today_date date := (v_now at time zone 'Asia/Tashkent')::date;
  v_enqueued int := 0;
  v_int record;
  v_auto_abandoned boolean;
  v_auto_cod boolean;
  v_auto_form boolean;
  v_enabled_at timestamptz;
  v_daily_limit int;
  v_order record;
  v_kind text;
  v_today_count int;
  v_phone_recent boolean;
  v_call_id uuid;
begin
  -- Faqat 09:00-20:00 Toshkent
  if v_local_time < time '09:00:00' or v_local_time >= time '20:00:00' then
    return 0;
  end if;

  for v_int in
    select i.workspace_id, i.config
    from public.integrations i
    where i.provider = 'gapi'
      and i.status = 'connected'
      and (
        coalesce((i.config ->> 'auto_abandoned')::boolean, false)
        or coalesce((i.config ->> 'auto_cod')::boolean, false)
        or coalesce((i.config ->> 'auto_form')::boolean, false)
      )
      and public.workspace_can_use_agent(i.workspace_id, v_now)
      and nullif(btrim(coalesce(i.config ->> 'auto_enabled_at', '')), '') is not null
    order by i.workspace_id asc
  loop
    exit when v_enqueued >= v_lim;

    -- Do'kon bo'yicha tranzaksiya darajasidagi advisory lock
    perform pg_advisory_xact_lock(
      hashtext('agent_calls_ws'),
      hashtext(v_int.workspace_id::text)
    );

    v_auto_abandoned := coalesce((v_int.config ->> 'auto_abandoned')::boolean, false);
    v_auto_cod := coalesce((v_int.config ->> 'auto_cod')::boolean, false);
    v_auto_form := coalesce((v_int.config ->> 'auto_form')::boolean, false);
    v_enabled_at := (v_int.config ->> 'auto_enabled_at')::timestamptz;
    v_daily_limit := greatest(
      1,
      least(coalesce((v_int.config ->> 'daily_call_limit')::int, 30), 200)
    );

    for v_order in
      select
        o.id,
        o.workspace_id,
        o.customer_phone,
        case
          when o.stage = 'abandoned' then 'abandoned'
          when o.stage = 'lead_captured' then 'form'
          else 'cod'
        end as call_kind
      from public.orders o
      join public.customers c
        on c.id = o.customer_id
       and c.workspace_id = o.workspace_id
      where o.workspace_id = v_int.workspace_id
        and o.created_at >= v_enabled_at
        and o.created_at >= v_now - interval '24 hours'
        and o.fulfillment_status = 'new'
        -- Sotuvchi qayta aloqa vaqtini qo'ygan bo'lsa, mijoz bilan o'zi gaplashadi
        and o.callback_at is null
        and o.customer_phone <> '000000000000'
        and o.customer_phone not like 'erased:%'
        and c.agent_opt_out = false
        and c.phone not like 'erased:%'
        and (
          (
            v_auto_abandoned
            and o.stage = 'abandoned'
            and o.payment_status = 'unpaid'
            and o.abandoned_at is not null
            and o.abandoned_at <= v_now - interval '1 minute'
          )
          or (
            v_auto_cod
            and o.stage = 'placed'
            and o.payment_method = 'cod'
            and o.payment_status <> 'paid'
            and o.placed_at is not null
            and o.placed_at <= v_now - interval '3 minutes'
          )
          or (
            -- Forma lidi hech qachon 'abandoned' bo'lmaydi, lead_captured da turadi
            v_auto_form
            and o.source = 'form'
            and o.stage = 'lead_captured'
            and o.payment_status = 'unpaid'
            and o.created_at <= v_now - interval '1 minute'
          )
        )
        and not exists (
          select 1
          from public.order_events oe
          where oe.order_id = o.id
            and oe.workspace_id = o.workspace_id
            and oe.type = 'telegram_action'
            and coalesce(oe.data ->> 'action', 'call') = 'call'
        )
        and not exists (
          select 1
          from public.agent_calls ac
          where ac.order_id = o.id
            and ac.state <> 'skipped'
        )
      order by o.created_at asc, o.id asc
      for update of o skip locked
    loop
      exit when v_enqueued >= v_lim;

      -- Har qator qo'shishdan oldin kunlik chegara qayta tekshiriladi
      select count(*)::int
      into v_today_count
      from public.agent_calls ac
      where ac.workspace_id = v_int.workspace_id
        and ac.kind <> 'test'
        and ac.state in ('queued', 'dialing', 'ended', 'failed')
        and (ac.created_at at time zone 'Asia/Tashkent')::date = v_today_date;

      if v_today_count >= v_daily_limit then
        exit;
      end if;

      -- Har qator qo'shishdan oldin "bir telefonga 24 soatda bir marta" qayta tekshiriladi
      select exists (
        select 1
        from public.agent_calls ac
        join public.orders o2 on o2.id = ac.order_id
        where ac.workspace_id = v_int.workspace_id
          and ac.kind <> 'test'
          and ac.state <> 'skipped'
          and o2.customer_phone = v_order.customer_phone
          and coalesce(ac.dialed_at, ac.created_at) >= v_now - interval '24 hours'
      ) into v_phone_recent;

      if v_phone_recent then
        continue;
      end if;

      v_kind := v_order.call_kind;

      insert into public.agent_calls (
        workspace_id,
        order_id,
        kind,
        attempt,
        state,
        scheduled_at,
        created_at,
        updated_at
      )
      values (
        v_order.workspace_id,
        v_order.id,
        v_kind,
        1,
        'queued',
        v_now,
        v_now,
        v_now
      )
      on conflict do nothing
      returning id into v_call_id;

      if v_call_id is null then
        continue;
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
        v_order.workspace_id,
        v_order.id,
        'agent_call',
        null,
        'queued',
        'agent:GAPI',
        jsonb_build_object(
          'kind', v_kind,
          'attempt', 1,
          'state', 'queued',
          'end_reason', null,
          'decision', null
        )
      );

      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
      values
        (
          v_order.workspace_id,
          'agent.call',
          v_order.id,
          jsonb_build_object('call_id', v_call_id),
          'agent:call:' || v_call_id::text,
          v_now
        ),
        (
          v_order.workspace_id,
          'telegram.edit',
          v_order.id,
          jsonb_build_object('order_id', v_order.id),
          'tg:edit:agent:q:' || v_call_id::text,
          v_now
        )
      on conflict (dedupe_key) do nothing;

      v_enqueued := v_enqueued + 1;
    end loop;
  end loop;

  return v_enqueued;
end;
$$;

revoke all on function public.enqueue_due_agent_calls(int, timestamptz) from public, anon, authenticated;
grant execute on function public.enqueue_due_agent_calls(int, timestamptz) to service_role;

-- 8) Qo'ng'iroqni boshlash (orders -> agent_calls qulf tartibi)
create or replace function public.begin_agent_call(
  p_call_id uuid,
  p_now timestamptz default now()
)
returns table (
  action text,
  retry_after_sec int,
  workspace_id uuid,
  order_id uuid,
  kind text,
  attempt int,
  test_phone text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_ref_order_id uuid;
  v_ref_ws_id uuid;
  v_order public.orders%rowtype;
  v_call public.agent_calls%rowtype;
  v_int public.integrations%rowtype;
  v_opt_out boolean := false;
  v_cust_phone text;
  v_has_op_call boolean := false;
  v_auto_enabled boolean := false;
  v_enabled_at timestamptz;
  v_eligible boolean := false;
  v_in_hours boolean := false;
  v_wait_sec int := 0;
begin
  select ac.order_id, ac.workspace_id
  into v_ref_order_id, v_ref_ws_id
  from public.agent_calls ac
  where ac.id = p_call_id;

  if not found then
    return query select 'not_found'::text, 0, null::uuid, null::uuid, null::text, 0, null::text;
    return;
  end if;

  -- Qulf tartibi: orders -> agent_calls
  if v_ref_order_id is not null then
    select *
    into v_order
    from public.orders o
    where o.id = v_ref_order_id
      and o.workspace_id = v_ref_ws_id
    for update;
  end if;

  select *
  into v_call
  from public.agent_calls ac
  where ac.id = p_call_id
  for update;

  if not found then
    return query select 'not_found'::text, 0, null::uuid, null::uuid, null::text, 0, null::text;
    return;
  end if;

  if v_call.gapi_call_id is not null then
    return query select 'already_dialed'::text, 0, v_call.workspace_id, v_call.order_id, v_call.kind, v_call.attempt, v_call.test_phone;
    return;
  end if;

  if v_call.state in ('ended', 'failed', 'skipped') then
    return query select 'skip'::text, 0, v_call.workspace_id, v_call.order_id, v_call.kind, v_call.attempt, null::text;
    return;
  end if;

  select *
  into v_int
  from public.integrations i
  where i.workspace_id = v_call.workspace_id
    and i.provider = 'gapi'
  limit 1;

  -- Sinov qo'ng'irog'i ish vaqtidan qat'i nazar darhol ketadi, lekin 15 daqiqada eskiradi
  if v_call.kind = 'test' then
    if v_call.created_at < v_now - interval '15 minutes' then
      update public.agent_calls ac
      set
        state = 'failed',
        error_code = case when v_call.state = 'dialing' then 'unknown_dial' else 'test_expired' end,
        test_phone = null,
        ended_at = coalesce(ac.ended_at, v_now),
        updated_at = v_now
      where ac.id = v_call.id;

      return query select
        case when v_call.state = 'dialing' then 'unknown_dial' else 'skip' end::text,
        0, v_call.workspace_id, null::uuid, v_call.kind, v_call.attempt, null::text;
      return;
    end if;

    if v_int.id is null
       or v_int.status <> 'connected'
       or nullif(btrim(coalesce(v_call.test_phone, '')), '') is null then
      update public.agent_calls ac
      set
        state = 'skipped',
        test_phone = null,
        ended_at = coalesce(ac.ended_at, v_now),
        updated_at = v_now
      where ac.id = v_call.id;

      return query select 'skip'::text, 0, v_call.workspace_id, null::uuid, v_call.kind, v_call.attempt, null::text;
      return;
    end if;

    update public.agent_calls ac
    set
      state = 'dialing',
      dialed_at = coalesce(ac.dialed_at, v_now),
      updated_at = v_now
    where ac.id = v_call.id;

    return query select 'dial'::text, 0, v_call.workspace_id, null::uuid, v_call.kind, v_call.attempt, v_call.test_phone;
    return;
  end if;

  -- 5-bo'lim shartlarini qayta tekshirish (uchtasidan tashqari: agent_calls yo'qligi, 24s bir telefon, kunlik chegara)
  v_in_hours := (
    (v_now at time zone 'Asia/Tashkent')::time >= time '09:00:00'
    and (v_now at time zone 'Asia/Tashkent')::time < time '20:00:00'
  );

  if v_order.id is not null and v_int.id is not null and v_int.status = 'connected' then
    v_auto_enabled := case
      when v_call.kind = 'abandoned' then coalesce((v_int.config ->> 'auto_abandoned')::boolean, false)
      when v_call.kind = 'form' then coalesce((v_int.config ->> 'auto_form')::boolean, false)
      else coalesce((v_int.config ->> 'auto_cod')::boolean, false)
    end;

    if nullif(btrim(coalesce(v_int.config ->> 'auto_enabled_at', '')), '') is not null then
      v_enabled_at := (v_int.config ->> 'auto_enabled_at')::timestamptz;
    end if;

    select c.agent_opt_out, c.phone
    into v_opt_out, v_cust_phone
    from public.customers c
    where c.id = v_order.customer_id
      and c.workspace_id = v_call.workspace_id;

    select exists (
      select 1
      from public.order_events oe
      where oe.order_id = v_order.id
        and oe.workspace_id = v_call.workspace_id
        and oe.type = 'telegram_action'
        and coalesce(oe.data ->> 'action', 'call') = 'call'
    ) into v_has_op_call;

    v_eligible :=
      v_auto_enabled
      and public.workspace_can_use_agent(v_call.workspace_id, v_now)
      and v_order.callback_at is null
      and v_enabled_at is not null
      and v_order.created_at >= v_enabled_at
      and v_order.created_at >= v_now - interval '24 hours'
      and v_order.fulfillment_status = 'new'
      and v_order.customer_phone <> '000000000000'
      and v_order.customer_phone not like 'erased:%'
      and coalesce(v_opt_out, false) = false
      and coalesce(v_cust_phone, '') not like 'erased:%'
      and not v_has_op_call
      and (
        (v_call.kind = 'abandoned' and v_order.stage = 'abandoned' and v_order.payment_status = 'unpaid')
        or (v_call.kind = 'form' and v_order.source = 'form' and v_order.stage = 'lead_captured' and v_order.payment_status = 'unpaid')
        or (v_call.kind = 'cod' and v_order.stage = 'placed' and v_order.payment_method = 'cod' and v_order.payment_status <> 'paid')
      );
  else
    v_eligible := false;
  end if;

  -- Tuzatish #2: dialing da qolgan qator (POST timeout/5xx)
  if v_call.state = 'dialing' then
    if v_eligible and v_in_hours then
      return query select 'dial'::text, 0, v_call.workspace_id, v_call.order_id, v_call.kind, v_call.attempt, null::text;
      return;
    end if;

    update public.agent_calls ac
    set
      state = 'failed',
      error_code = 'unknown_dial',
      ended_at = coalesce(ac.ended_at, v_now),
      updated_at = v_now
    where ac.id = v_call.id;

    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      v_call.workspace_id,
      v_call.order_id,
      'agent_call',
      'dialing',
      'failed',
      'agent:GAPI',
      jsonb_build_object(
        'kind', v_call.kind,
        'attempt', v_call.attempt,
        'state', 'failed',
        'end_reason', null,
        'decision', v_call.decision
      )
    );

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
    values (
      v_call.workspace_id,
      'telegram.edit',
      v_call.order_id,
      jsonb_build_object('order_id', v_call.order_id),
      'tg:edit:agent:unk:' || v_call.id::text,
      v_now
    )
    on conflict (dedupe_key) do nothing;

    return query select 'unknown_dial'::text, 0, v_call.workspace_id, v_call.order_id, v_call.kind, v_call.attempt, null::text;
    return;
  end if;

  -- queued holat. Oldingi urinishning javobi kech kelgan bo'lsa, qayta qo'ng'iroq qilinmaydi.
  if exists (
    select 1
    from public.agent_calls prev
    where prev.order_id = v_call.order_id
      and prev.kind = v_call.kind
      and prev.id <> v_call.id
      and prev.decision is not null
  ) then
    v_eligible := false;
  end if;

  if not v_eligible then
    update public.agent_calls ac
    set
      state = 'skipped',
      ended_at = coalesce(ac.ended_at, v_now),
      updated_at = v_now
    where ac.id = v_call.id;

    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      v_call.workspace_id,
      v_call.order_id,
      'agent_call',
      'queued',
      'skipped',
      'agent:GAPI',
      jsonb_build_object(
        'kind', v_call.kind,
        'attempt', v_call.attempt,
        'state', 'skipped',
        'end_reason', null,
        'decision', v_call.decision
      )
    );

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
    values (
      v_call.workspace_id,
      'telegram.edit',
      v_call.order_id,
      jsonb_build_object('order_id', v_call.order_id),
      'tg:edit:agent:skip:' || v_call.id::text,
      v_now
    )
    on conflict (dedupe_key) do nothing;

    return query select 'skip'::text, 0, v_call.workspace_id, v_call.order_id, v_call.kind, v_call.attempt, null::text;
    return;
  end if;

  if not v_in_hours then
    v_wait_sec := greatest(
      60,
      ceil(extract(epoch from (public.next_agent_window_start(v_now) - v_now)))::int
    );
    return query select 'defer'::text, v_wait_sec, v_call.workspace_id, v_call.order_id, v_call.kind, v_call.attempt, null::text;
    return;
  end if;

  update public.agent_calls ac
  set
    state = 'dialing',
    dialed_at = coalesce(ac.dialed_at, v_now),
    updated_at = v_now
  where ac.id = v_call.id;

  insert into public.order_events (
    workspace_id, order_id, type, from_value, to_value, actor, data
  )
  values (
    v_call.workspace_id,
    v_call.order_id,
    'agent_call',
    'queued',
    'dialing',
    'agent:GAPI',
    jsonb_build_object(
      'kind', v_call.kind,
      'attempt', v_call.attempt,
      'state', 'dialing',
      'end_reason', null,
      'decision', v_call.decision
    )
  );

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
  values (
    v_call.workspace_id,
    'telegram.edit',
    v_call.order_id,
    jsonb_build_object('order_id', v_call.order_id),
    'tg:edit:agent:dial:' || v_call.id::text,
    v_now
  )
  on conflict (dedupe_key) do nothing;

  return query select 'dial'::text, 0, v_call.workspace_id, v_call.order_id, v_call.kind, v_call.attempt, null::text;
end;
$$;

revoke all on function public.begin_agent_call(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.begin_agent_call(uuid, timestamptz) to service_role;

-- 8b) Agent rozi bo'lgan mijoz buyurtmasini o'zi tasdiqlaydi (asoschi qarori, 2026-12-24).
-- Qo'ng'iroq tugagach chaqiriladi: suhbat ichida fikridan qaytsa, oxirgi javob hisoblanadi.
-- Holat o'sha umumiy RPC orqali o'zgaradi (apply_telegram_action). Xato bo'lsa javob
-- baribir saqlanadi va sotuvchi o'zi tasdiqlaydi.
create or replace function public.agent_confirm_order(
  p_workspace_id uuid,
  p_order_id uuid,
  p_call_id uuid,
  p_heard_address text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_changed boolean := false;
begin
  begin
    select r.changed into v_changed
    from public.apply_telegram_action(p_workspace_id, p_order_id, 'confirm', 'agent:GAPI') r;
  exception when others then
    -- To'lov ketyapti yoki summa mos emas: qarorni sotuvchi qabul qiladi
    v_changed := null;
  end;

  -- Sotuvchi allaqachon hal qilgan bo'lsa jim qolamiz
  if v_changed is not distinct from false then
    return false;
  end if;

  if v_changed then
    select * into v_order
    from public.orders o
    where o.id = p_order_id and o.workspace_id = p_workspace_id;

    -- Faqat bo'sh manzil to'ldiriladi, sotuvchi yoki mijoz yozgani almashtirilmaydi
    if nullif(btrim(coalesce(p_heard_address, '')), '') is not null
       and nullif(btrim(coalesce(v_order.address, '')), '') is null
       and nullif(btrim(coalesce(v_order.region, '')), '') is not null
       and nullif(btrim(coalesce(v_order.district, '')), '') is not null then
      begin
        perform public.update_order_address(
          p_workspace_id, p_order_id, v_order.region, v_order.district, p_heard_address,
          v_order.customer_comment, v_order.updated_at, 'agent:GAPI'
        );
      exception when others then
        null; -- eshitilgan manzil kartada qoladi
      end;
    end if;
  end if;

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values (
    p_workspace_id,
    'telegram.reply',
    p_order_id,
    jsonb_build_object(
      'order_id', p_order_id,
      'text', case
        when v_changed then '🤖 Xaridor rozi, agent buyurtmani tasdiqladi. Jo''natishdan oldin manzilni ko''ring'
        else '🤖 Xaridor rozi, lekin buyurtma o''zi tasdiqlanmadi. Kartani tekshiring'
      end
    ),
    'tg:reply:agent:' || p_call_id::text
  )
  on conflict (dedupe_key) do nothing;

  return coalesce(v_changed, false);
end;
$$;

revoke all on function public.agent_confirm_order(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.agent_confirm_order(uuid, uuid, uuid, text) to service_role;

-- 9) Qo'ng'iroq holatini yozish, keyingi agent.sync va ikkinchi urinish
-- Tuzatish #3: 429 da queued ga qaytarish
-- Tuzatish #4: decision saqlangan bo'lsa ikkinchi urinish yo'q (agent_failed bo'lsa ham)
create or replace function public.record_agent_call_state(
  p_workspace_id uuid,
  p_call_id uuid,
  p_state text,
  p_gapi_call_id text default null,
  p_room text default null,
  p_end_reason text default null,
  p_outcome text default null,
  p_error_code text default null,
  p_duration_seconds numeric default null,
  p_charged_g numeric default null,
  p_schedule_sync boolean default false,
  p_sync_seq int default 1,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_ref_order_id uuid;
  v_order public.orders%rowtype;
  v_call public.agent_calls%rowtype;
  v_evt_id bigint;
  v_delay interval;
  v_next_at timestamptz;
  v_retry_id uuid;
  v_opt_out boolean := false;
  v_clean_gapi_id text := nullif(btrim(coalesce(p_gapi_call_id, '')), '');
  v_clean_room text := nullif(btrim(coalesce(p_room, '')), '');
  v_clean_end_reason text := nullif(btrim(coalesce(p_end_reason, '')), '');
  v_clean_outcome text := nullif(btrim(coalesce(p_outcome, '')), '');
  v_clean_error_code text := nullif(btrim(coalesce(p_error_code, '')), '');
  v_sync_seq int := greatest(1, coalesce(p_sync_seq, 1));
  v_effective_end_reason text;
  v_effective_outcome text;
begin
  if p_state not in ('queued', 'dialing', 'ended', 'failed', 'skipped') then
    raise exception 'INVALID_AGENT_CALL_STATE' using errcode = '22023';
  end if;

  select ac.order_id
  into v_ref_order_id
  from public.agent_calls ac
  where ac.id = p_call_id
    and ac.workspace_id = p_workspace_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if v_ref_order_id is not null then
    select *
    into v_order
    from public.orders o
    where o.id = v_ref_order_id
      and o.workspace_id = p_workspace_id
    for update;
  end if;

  select *
  into v_call
  from public.agent_calls ac
  where ac.id = p_call_id
    and ac.workspace_id = p_workspace_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  -- Tuzatish #3: HTTP 429 da qo'ng'iroq ketmagan — dialing -> queued
  if p_state = 'queued' then
    if v_call.state = 'dialing' and v_call.gapi_call_id is null then
      update public.agent_calls ac
      set
        state = 'queued',
        dialed_at = null,
        updated_at = v_now
      where ac.id = v_call.id;
      return jsonb_build_object('ok', true, 'state', 'queued');
    end if;
    return jsonb_build_object('ok', true, 'state', v_call.state, 'unchanged', true);
  end if;

  if v_call.state in ('ended', 'failed', 'skipped') then
    return jsonb_build_object('ok', true, 'already_terminal', true, 'state', v_call.state);
  end if;

  -- Active / created sinxronizatsiyasi
  if p_state = 'dialing' then
    update public.agent_calls ac
    set
      gapi_call_id = coalesce(v_clean_gapi_id, ac.gapi_call_id),
      room = coalesce(v_clean_room, ac.room),
      duration_seconds = coalesce(p_duration_seconds, ac.duration_seconds),
      charged_g = coalesce(p_charged_g, ac.charged_g),
      updated_at = v_now
    where ac.id = v_call.id;

    if p_schedule_sync then
      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
      values (
        p_workspace_id,
        'agent.sync',
        v_call.order_id,
        jsonb_build_object('call_id', v_call.id, 'sync_seq', v_sync_seq),
        'agent:sync:' || v_call.id::text || ':' || v_sync_seq::text,
        v_now + interval '30 seconds'
      )
      on conflict (dedupe_key) do nothing;
    end if;

    return jsonb_build_object('ok', true, 'state', 'dialing', 'sync_scheduled', p_schedule_sync);
  end if;

  -- Tugagan, lekin outcome hali bo'sh (< 60s): yana bitta sync kutamiz
  if p_state = 'ended' and p_schedule_sync then
    update public.agent_calls ac
    set
      gapi_call_id = coalesce(v_clean_gapi_id, ac.gapi_call_id),
      room = coalesce(v_clean_room, ac.room),
      end_reason = coalesce(v_clean_end_reason, ac.end_reason),
      duration_seconds = coalesce(p_duration_seconds, ac.duration_seconds),
      charged_g = coalesce(p_charged_g, ac.charged_g),
      ended_at = coalesce(ac.ended_at, v_now),
      updated_at = v_now
    where ac.id = v_call.id;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
    values (
      p_workspace_id,
      'agent.sync',
      v_call.order_id,
      jsonb_build_object('call_id', v_call.id, 'sync_seq', v_sync_seq),
      'agent:sync:' || v_call.id::text || ':' || v_sync_seq::text,
      v_now + interval '30 seconds'
    )
    on conflict (dedupe_key) do nothing;

    return jsonb_build_object('ok', true, 'state', 'dialing', 'awaiting_outcome', true);
  end if;

  -- Yakuniy holat (ended / failed / skipped)
  v_effective_end_reason := coalesce(v_clean_end_reason, v_call.end_reason);
  v_effective_outcome := coalesce(v_clean_outcome, v_call.outcome);

  update public.agent_calls ac
  set
    state = p_state,
    gapi_call_id = coalesce(v_clean_gapi_id, ac.gapi_call_id),
    room = coalesce(v_clean_room, ac.room),
    end_reason = v_effective_end_reason,
    outcome = v_effective_outcome,
    error_code = coalesce(v_clean_error_code, ac.error_code),
    duration_seconds = coalesce(p_duration_seconds, ac.duration_seconds),
    charged_g = coalesce(p_charged_g, ac.charged_g),
    ended_at = coalesce(ac.ended_at, v_now),
    test_phone = case when ac.kind = 'test' then null else ac.test_phone end,
    updated_at = v_now
  where ac.id = v_call.id;

  -- Sinov qo'ng'irog'i muvaffaqiyatli tugagan bo'lsa (ended + decision bor)
  if v_call.kind = 'test' and p_state = 'ended' and v_call.decision is not null then
    update public.integrations i
    set config = coalesce(i.config, '{}'::jsonb) || jsonb_build_object(
      'last_test_ok_at',
      to_char(v_now at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
    where i.workspace_id = p_workspace_id
      and i.provider = 'gapi'
      and i.status <> 'disabled'
      and i.config ->> 'key_version' = v_call.key_version;
  end if;

  if v_call.order_id is not null then
    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      p_workspace_id,
      v_call.order_id,
      'agent_call',
      v_call.state,
      p_state,
      'agent:GAPI',
      jsonb_build_object(
        'kind', v_call.kind,
        'attempt', v_call.attempt,
        'state', p_state,
        'end_reason', v_effective_end_reason,
        'decision', v_call.decision
      )
    )
    returning id into v_evt_id;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
    values (
      p_workspace_id,
      'telegram.edit',
      v_call.order_id,
      jsonb_build_object('order_id', v_call.order_id),
      'tg:edit:agent:end:' || v_call.id::text || ':' || v_evt_id::text,
      v_now
    )
    on conflict (dedupe_key) do nothing;
  end if;

  if v_call.order_id is not null and v_call.decision = 'confirmed' then
    perform public.agent_confirm_order(p_workspace_id, v_call.order_id, v_call.id, v_call.heard_address);
  end if;

  -- Suhbat matni GAPI'da qo'ng'iroqdan bir necha soniya keyin tayyor bo'ladi
  if v_call.order_id is not null
     and coalesce(v_clean_gapi_id, v_call.gapi_call_id) is not null
     and (p_state = 'ended' or v_effective_outcome = 'agent_failed') then
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
    values (
      p_workspace_id,
      'agent.transcript',
      v_call.order_id,
      jsonb_build_object('call_id', v_call.id),
      'agent:transcript:' || v_call.id::text,
      v_now + interval '15 seconds'
    )
    on conflict (dedupe_key) do nothing;
  end if;

  -- Ikkinchi urinish (+ Tuzatish #4: decision saqlangan bo'lsa hech qachon yaratilmaydi!)
  if v_call.kind in ('abandoned', 'cod', 'form')
     and v_call.attempt = 1
     and v_call.decision is null
     and p_state in ('ended', 'failed')
     and (
       v_effective_end_reason in ('busy', 'no_answer')
       or v_effective_outcome = 'agent_failed'
     ) then
    select c.agent_opt_out
    into v_opt_out
    from public.customers c
    where c.id = v_order.customer_id
      and c.workspace_id = p_workspace_id;

    if v_order.id is not null
       and v_order.fulfillment_status = 'new'
       and v_order.payment_status <> 'paid'
       and v_order.customer_phone <> '000000000000'
       and coalesce(v_opt_out, false) = false
       and (
         (v_call.kind = 'abandoned' and v_order.stage = 'abandoned' and v_order.payment_status = 'unpaid')
         or (v_call.kind = 'cod' and v_order.stage = 'placed' and v_order.payment_method = 'cod')
       ) then
      v_delay := case
        when v_effective_end_reason in ('busy', 'no_answer') then interval '60 minutes'
        else interval '10 minutes'
      end;
      v_next_at := public.next_agent_window_start(v_now + v_delay);

      insert into public.agent_calls (
        workspace_id,
        order_id,
        kind,
        attempt,
        state,
        scheduled_at,
        created_at,
        updated_at
      )
      values (
        p_workspace_id,
        v_call.order_id,
        v_call.kind,
        2,
        'queued',
        v_next_at,
        v_now,
        v_now
      )
      on conflict do nothing
      returning id into v_retry_id;

      if v_retry_id is not null then
        insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
        values (
          p_workspace_id,
          'agent.call',
          v_call.order_id,
          jsonb_build_object('call_id', v_retry_id),
          'agent:call:' || v_retry_id::text,
          v_next_at
        )
        on conflict (dedupe_key) do nothing;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'state', p_state,
    'retry_call_id', v_retry_id
  );
end;
$$;

revoke all on function public.record_agent_call_state(uuid, uuid, text, text, text, text, text, text, numeric, numeric, boolean, int, timestamptz) from public, anon, authenticated;
grant execute on function public.record_agent_call_state(uuid, uuid, text, text, text, text, text, text, numeric, numeric, boolean, int, timestamptz) to service_role;

-- 10) save_result webhook RPC. Buyurtmaga faqat qo'ng'iroq tugagan va xaridor rozi bo'lsa tegadi (agent_confirm_order).
create or replace function public.save_agent_result(
  p_workspace_id uuid,
  p_room text,
  p_gapi_call_id text,
  p_decision text,
  p_heard_address text default null,
  p_callback_text text default null,
  p_heard_note text default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_room text := nullif(btrim(coalesce(p_room, '')), '');
  v_gapi_id text := nullif(btrim(coalesce(p_gapi_call_id, '')), '');
  v_addr text := nullif(btrim(coalesce(p_heard_address, '')), '');
  v_cb text := nullif(btrim(coalesce(p_callback_text, '')), '');
  v_note text := nullif(btrim(coalesce(p_heard_note, '')), '');
  v_target_id uuid;
  v_target_order_id uuid;
  v_order public.orders%rowtype;
  v_call public.agent_calls%rowtype;
  v_evt_id bigint;
  v_waiting record;
begin
  if p_decision is null or p_decision not in ('confirmed', 'refused', 'callback', 'do_not_call') then
    return jsonb_build_object('saved', false, 'error', 'invalid_arguments');
  end if;

  if char_length(coalesce(v_addr, '')) > 500
     or char_length(coalesce(v_cb, '')) > 500
     or char_length(coalesce(v_note, '')) > 500 then
    return jsonb_build_object('saved', false, 'error', 'invalid_arguments');
  end if;

  if v_room is not null then
    select ac.id, ac.order_id
    into v_target_id, v_target_order_id
    from public.agent_calls ac
    where ac.workspace_id = p_workspace_id
      and ac.room = v_room
    limit 1;
  end if;

  if v_target_id is null and v_gapi_id is not null then
    select ac.id, ac.order_id
    into v_target_id, v_target_order_id
    from public.agent_calls ac
    where ac.workspace_id = p_workspace_id
      and ac.gapi_call_id = v_gapi_id
    limit 1;
  end if;

  if v_target_id is null then
    return jsonb_build_object('saved', false, 'error', 'call_not_found');
  end if;

  -- Qulf tartibi: orders -> agent_calls
  if v_target_order_id is not null then
    select *
    into v_order
    from public.orders o
    where o.id = v_target_order_id
      and o.workspace_id = p_workspace_id
    for update;
  end if;

  select *
  into v_call
  from public.agent_calls ac
  where ac.id = v_target_id
    and ac.workspace_id = p_workspace_id
  for update;

  if not found then
    return jsonb_build_object('saved', false, 'error', 'call_not_found');
  end if;

  if v_call.state in ('ended', 'failed', 'skipped')
     and v_call.ended_at is not null
     and v_call.ended_at < v_now - interval '2 minutes' then
    return jsonb_build_object('saved', false, 'error', 'call_closed');
  end if;

  if v_order.id is not null and v_order.customer_phone = '000000000000' then
    v_addr := null;
    v_cb := null;
    v_note := null;
  end if;

  update public.agent_calls ac
  set
    decision = p_decision,
    heard_address = v_addr,
    callback_text = v_cb,
    heard_note = v_note,
    updated_at = v_now
  where ac.id = v_call.id;

  -- Javob kech keldi: navbatdagi ikkinchi urinish bekor. 'dialing' ga tegilmaydi, u ketib bo'lgan.
  if v_call.order_id is not null then
    for v_waiting in
      update public.agent_calls ac
      set state = 'skipped',
          ended_at = coalesce(ac.ended_at, v_now),
          updated_at = v_now
      where ac.order_id = v_call.order_id
        and ac.workspace_id = p_workspace_id
        and ac.kind = v_call.kind
        and ac.id <> v_call.id
        and ac.state = 'queued'
      returning ac.kind, ac.attempt
    loop
      insert into public.order_events (workspace_id, order_id, type, from_value, to_value, actor, data)
      values (
        p_workspace_id, v_call.order_id, 'agent_call', 'queued', 'skipped', 'agent:GAPI',
        jsonb_build_object('kind', v_waiting.kind, 'attempt', v_waiting.attempt, 'state', 'skipped',
                           'end_reason', null, 'decision', null)
      );
    end loop;
  end if;

  if p_decision = 'do_not_call' and v_order.customer_id is not null then
    update public.customers c
    set agent_opt_out = true
    where c.id = v_order.customer_id
      and c.workspace_id = p_workspace_id;
  end if;

  if v_call.kind = 'test' and v_call.state = 'ended' then
    update public.integrations i
    set config = coalesce(i.config, '{}'::jsonb) || jsonb_build_object(
      'last_test_ok_at',
      to_char(v_now at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
    where i.workspace_id = p_workspace_id
      and i.provider = 'gapi'
      and i.status <> 'disabled'
      and i.config ->> 'key_version' = v_call.key_version;
  end if;

  if v_call.order_id is not null then
    insert into public.order_events (
      workspace_id, order_id, type, from_value, to_value, actor, data
    )
    values (
      p_workspace_id,
      v_call.order_id,
      'agent_call',
      v_call.decision,
      p_decision,
      'agent:GAPI',
      jsonb_build_object(
        'kind', v_call.kind,
        'attempt', v_call.attempt,
        'state', v_call.state,
        'end_reason', v_call.end_reason,
        'decision', p_decision
      )
    )
    returning id into v_evt_id;

    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
    values (
      p_workspace_id,
      'telegram.edit',
      v_call.order_id,
      jsonb_build_object('order_id', v_call.order_id),
      'tg:edit:agent:dec:' || v_call.id::text || ':' || v_evt_id::text,
      v_now
    )
    on conflict (dedupe_key) do nothing;

    -- Qo'ng'iroq allaqachon tugagan, javob kech keldi
    if p_decision = 'confirmed' and v_call.state in ('ended', 'failed') then
      perform public.agent_confirm_order(p_workspace_id, v_call.order_id, v_call.id, v_addr);
    end if;

    if p_decision = 'callback' then
      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
      values (
        p_workspace_id,
        'telegram.reply',
        v_call.order_id,
        jsonb_build_object(
          'order_id', v_call.order_id,
          'text', '🤖 Xaridor keyinroq qo''ng''iroq qilishni so''radi. Tafsilot kartada'
        ),
        'tg:reply:agent:' || v_call.id::text,
        v_now
      )
      on conflict (dedupe_key) do nothing;
    end if;
  end if;

  return jsonb_build_object('saved', true, 'call_id', v_call.id, 'order_id', v_call.order_id);
end;
$$;

revoke all on function public.save_agent_result(uuid, text, text, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.save_agent_result(uuid, text, text, text, text, text, text, timestamptz) to service_role;

-- 11) Sinov qo'ng'irog'i (10 daqiqada ko'pi bilan 3 ta)
create or replace function public.enqueue_agent_test_call(
  p_workspace_id uuid,
  p_phone text,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_int public.integrations%rowtype;
  v_call_id uuid;
begin
  if p_phone is null or p_phone !~ '^998[0-9]{9}$' then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;

  select *
  into v_int
  from public.integrations i
  where i.workspace_id = p_workspace_id
    and i.provider = 'gapi'
  limit 1;

  if not found
     or v_int.status <> 'connected'
     or nullif(btrim(coalesce(v_int.config ->> 'line_id', '')), '') is null
     or nullif(btrim(coalesce(v_int.config ->> 'agent_id', '')), '') is null then
    raise exception 'GAPI_NOT_READY' using errcode = '22023';
  end if;

  -- Sinovda faol sahifaning haqiqiy narxi aytiladi
  if not exists (
    select 1 from public.funnels f
    where f.workspace_id = p_workspace_id and f.status = 'active'
  ) then
    raise exception 'NO_ACTIVE_FUNNEL' using errcode = '22023';
  end if;

  if not public.rate_limit_hit('agent_test:' || p_workspace_id::text, 600, 3) then
    raise exception 'RATE_LIMITED' using errcode = '22023';
  end if;

  insert into public.agent_calls (
    workspace_id,
    order_id,
    kind,
    attempt,
    state,
    test_phone,
    key_version,
    scheduled_at,
    created_at,
    updated_at
  )
  values (
    p_workspace_id,
    null,
    'test',
    1,
    'queued',
    p_phone,
    v_int.config ->> 'key_version',
    v_now,
    v_now,
    v_now
  )
  returning id into v_call_id;

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, next_attempt_at)
  values (
    p_workspace_id,
    'agent.call',
    null,
    jsonb_build_object('call_id', v_call_id),
    'agent:call:' || v_call_id::text,
    v_now
  )
  on conflict (dedupe_key) do nothing;

  return v_call_id;
end;
$$;

revoke all on function public.enqueue_agent_test_call(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.enqueue_agent_test_call(uuid, text, timestamptz) to service_role;

-- 12) agent.setup natijasini key_version bo'yicha atomik yozish (0024 uslubida)
create or replace function public.apply_agent_setup_result(
  p_workspace_id uuid,
  p_key_version text,
  p_status text,
  p_last_error text,
  p_patch jsonb default '{}'::jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated int;
begin
  if p_workspace_id is null
     or p_key_version is null
     or btrim(p_key_version) = ''
     or p_status not in ('connected', 'error')
     or (p_patch is not null and jsonb_typeof(p_patch) <> 'object') then
    raise exception 'INVALID_AGENT_SETUP_ARGS' using errcode = '22023';
  end if;

  update public.integrations i
  set
    status = p_status,
    last_error = p_last_error,
    config = coalesce(i.config, '{}'::jsonb) || coalesce(p_patch, '{}'::jsonb)
  where i.workspace_id = p_workspace_id
    and i.provider = 'gapi'
    and i.status <> 'disabled'
    and i.config ->> 'key_version' = p_key_version;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.apply_agent_setup_result(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.apply_agent_setup_result(uuid, text, text, text, jsonb) to service_role;

-- 13) GAPI integratsiyasini uzish va kutayotgan queued qo'ng'iroqlarni skipped qilish
create or replace function public.disconnect_gapi_integration(
  p_workspace_id uuid
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_skipped int := 0;
  v_row record;
begin
  update public.integrations i
  set
    status = 'disabled',
    last_error = null,
    config = coalesce(i.config, '{}'::jsonb) || jsonb_build_object(
      'auto_abandoned', false,
      'auto_cod', false,
      'auto_form', false,
      'last_test_ok_at', null
    )
  where i.workspace_id = p_workspace_id
    and i.provider = 'gapi';

  -- Qulf tartibi: orders -> agent_calls
  perform 1
  from public.orders o
  where o.workspace_id = p_workspace_id
    and o.id in (
      select ac.order_id from public.agent_calls ac
      where ac.workspace_id = p_workspace_id and ac.state = 'queued' and ac.order_id is not null
    )
  order by o.id
  for update;

  for v_row in
    update public.agent_calls ac
    set
      state = 'skipped',
      test_phone = null,
      ended_at = coalesce(ac.ended_at, now()),
      updated_at = now()
    where ac.workspace_id = p_workspace_id
      and ac.state = 'queued'
    returning ac.id, ac.order_id, ac.kind, ac.attempt
  loop
    v_skipped := v_skipped + 1;
    if v_row.order_id is not null then
      insert into public.order_events (workspace_id, order_id, type, from_value, to_value, actor, data)
      values (
        p_workspace_id, v_row.order_id, 'agent_call', 'queued', 'skipped', 'agent:GAPI',
        jsonb_build_object('kind', v_row.kind, 'attempt', v_row.attempt, 'state', 'skipped',
                           'end_reason', null, 'decision', null)
      );
      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
      values (
        p_workspace_id, 'telegram.edit', v_row.order_id,
        jsonb_build_object('order_id', v_row.order_id),
        'tg:edit:agent:disc:' || v_row.id::text
      )
      on conflict (dedupe_key) do nothing;
    end if;
  end loop;

  return v_skipped;
end;
$$;

revoke all on function public.disconnect_gapi_integration(uuid) from public, anon, authenticated;
grant execute on function public.disconnect_gapi_integration(uuid) to service_role;

-- 14) Suhbat matnini saqlash. O'chirilgan mijozga yozilmaydi.
create or replace function public.save_agent_transcript(
  p_workspace_id uuid,
  p_call_id uuid,
  p_transcript jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid;
  v_phone text;
begin
  select ac.order_id into v_order_id
  from public.agent_calls ac
  where ac.id = p_call_id and ac.workspace_id = p_workspace_id;
  if v_order_id is null then
    return false;
  end if;

  select o.customer_phone into v_phone
  from public.orders o
  where o.id = v_order_id and o.workspace_id = p_workspace_id
  for update;
  if v_phone is null or v_phone = '000000000000' or v_phone like 'erased:%' then
    return false;
  end if;

  update public.agent_calls ac
  set transcript = p_transcript, updated_at = now()
  where ac.id = p_call_id and ac.workspace_id = p_workspace_id;
  return true;
end;
$$;

revoke all on function public.save_agent_transcript(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_agent_transcript(uuid, uuid, jsonb) to service_role;

insert into public.schema_migrations (version, name)
values (30, '0030_m36_gapi_agent')
on conflict (version) do nothing;
