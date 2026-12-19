-- M6 haqiqiy Postgres SQL smoke-test (CI/migrations job da ON_ERROR_STOP=1 bilan ishlaydi).
begin;

do $$
declare
  v_t0 timestamptz := '2026-12-06T12:00:00Z'::timestamptz;
  v_ws1 uuid := gen_random_uuid();
  v_ws2 uuid := gen_random_uuid();
  v_prod uuid := gen_random_uuid();
  v_f1 uuid := gen_random_uuid();
  v_f2 uuid := gen_random_uuid();
  v_cust uuid := gen_random_uuid();

  v_o_lead_2m uuid := gen_random_uuid();
  v_o_lead_4m uuid := gen_random_uuid();
  v_o_chk_4m uuid := gen_random_uuid();
  v_o_pay_14m uuid := gen_random_uuid();
  v_o_pay_16m uuid := gen_random_uuid();
  v_o_paid uuid := gen_random_uuid();
  v_o_custom_4m uuid := gen_random_uuid();

  v_pay_id uuid := gen_random_uuid();
  v_cnt int;
  v_abandoned_ids uuid[];
  v_t_re timestamptz;
  v_re_epoch bigint;
  v_cb record;
  v_act record;
  v_conn record;
  v_shipped_blocked boolean := false;
begin
  -- 1. Seed workspaces, product, funnels (180s va 600s), customer
  insert into public.workspaces (id, name, slug, telegram_chat_id, telegram_connect_code)
  values
    (v_ws1, 'Smoke Shop 1', 'smoke-1', -100111222, null),
    (v_ws2, 'Smoke Shop 2', 'smoke-2', null, 'code_ws2_smoke');

  insert into public.products (id, workspace_id, name)
  values (v_prod, v_ws1, 'Smoke Watch');

  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, abandon_after_sec, payment_wait_sec)
  values
    (v_f1, v_ws1, v_prod, 'smoke-f1', 'active', 100000, 180, 900),
    (v_f2, v_ws1, v_prod, 'smoke-f2', 'active', 100000, 600, 900);

  insert into public.customers (id, workspace_id, phone, name)
  values (v_cust, v_ws1, '998901112233', 'Smoke Customer');

  -- 2. Seed orders
  insert into public.orders (
    id, workspace_id, public_token, idempotency_key, funnel_id, product_id, customer_id,
    stage, payment_status, subtotal_tiyin, total_tiyin, customer_name, customer_phone,
    created_at, payment_started_at
  )
  values
    (v_o_lead_2m,   v_ws1, 'tok_l2_' || v_o_lead_2m,   'ik_l2',   v_f1, v_prod, v_cust, 'lead_captured',   'unpaid', 100000, 100000, 'L2',   '998901112233', v_t0 - interval '2 minutes',  null),
    (v_o_lead_4m,   v_ws1, 'tok_l4_' || v_o_lead_4m,   'ik_l4',   v_f1, v_prod, v_cust, 'lead_captured',   'unpaid', 100000, 100000, 'L4',   '998901112233', v_t0 - interval '4 minutes',  null),
    (v_o_chk_4m,    v_ws1, 'tok_c4_' || v_o_chk_4m,    'ik_c4',   v_f1, v_prod, v_cust, 'checkout_opened', 'unpaid', 100000, 100000, 'C4',   '998901112233', v_t0 - interval '4 minutes',  null),
    (v_o_pay_14m,   v_ws1, 'tok_p14_' || v_o_pay_14m,  'ik_p14',  v_f1, v_prod, v_cust, 'payment_started', 'unpaid', 100000, 100000, 'P14',  '998901112233', v_t0 - interval '20 minutes', v_t0 - interval '14 minutes'),
    (v_o_pay_16m,   v_ws1, 'tok_p16_' || v_o_pay_16m,  'ik_p16',  v_f1, v_prod, v_cust, 'payment_started', 'unpaid', 100000, 100000, 'P16',  '998901112233', v_t0 - interval '20 minutes', v_t0 - interval '16 minutes'),
    (v_o_paid,      v_ws1, 'tok_pd_' || v_o_paid,      'ik_pd',   v_f1, v_prod, v_cust, 'checkout_opened', 'paid',   100000, 100000, 'Paid', '998901112233', v_t0 - interval '10 minutes', null),
    (v_o_custom_4m, v_ws1, 'tok_cf_' || v_o_custom_4m, 'ik_cf',   v_f2, v_prod, v_cust, 'lead_captured',   'unpaid', 100000, 100000, 'CF4',  '998901112233', v_t0 - interval '4 minutes',  null);

  -- 3. Birinchi abandon_stale_orders() -> aniq 3 ta buyurtma abandoned
  select array_agg(a.order_id)
  into v_abandoned_ids
  from public.abandon_stale_orders(100, v_t0) a;

  if coalesce(array_length(v_abandoned_ids, 1), 0) <> 3
     or not (v_o_lead_4m = any(v_abandoned_ids))
     or not (v_o_chk_4m = any(v_abandoned_ids))
     or not (v_o_pay_16m = any(v_abandoned_ids)) then
    raise exception 'Birinchi abandon natijasi kutilganiga mos emas: %', v_abandoned_ids;
  end if;

  -- 4. Ikkinchi chaqiruv -> 0 ta
  select count(*) into v_cnt from public.abandon_stale_orders(100, v_t0 + interval '10 seconds');
  if v_cnt <> 0 then
    raise exception 'Ikkinchi abandon 0 qaytarishi kerak edi, keldi: %', v_cnt;
  end if;

  -- 5. Qayta abandoned (p_now + 20 daq) -> yangi epoch dedupe
  update public.orders
  set stage = 'payment_started', payment_started_at = v_t0 + interval '1 minute'
  where id = v_o_lead_4m;

  v_t_re := v_t0 + interval '20 minutes';
  v_re_epoch := floor(extract(epoch from v_t_re))::bigint;

  select array_agg(a.order_id)
  into v_abandoned_ids
  from public.abandon_stale_orders(100, v_t_re) a;

  if not (v_o_lead_4m = any(coalesce(v_abandoned_ids, '{}'))) then
    raise exception 'Qayta abandoned bo''lishi kerak edi: %', v_o_lead_4m;
  end if;

  select count(*) into v_cnt
  from public.outbox
  where order_id = v_o_lead_4m
    and dedupe_key = 'tg:edit:abandoned:' || v_o_lead_4m::text || ':' || v_re_epoch::text;
  if v_cnt <> 1 then
    raise exception 'Yangi epoch dedupe kaliti yaratilmadi';
  end if;

  -- 6. Kech to'lov: abandoned buyurtmaga apply_payment_callback -> placed + tg:reply:latepay
  insert into public.payments (id, workspace_id, order_id, provider, kind, amount_tiyin, state, provider_txn_id)
  values (v_pay_id, v_ws1, v_o_chk_4m, 'atmos', 'full', 100000, 'pending', 'txn_smoke_1');

  select * into v_cb from public.apply_payment_callback(v_ws1, v_pay_id, 'txn_smoke_1', 100000);
  if v_cb.result <> 'paid' or not v_cb.changed then
    raise exception 'Kech to''lov callback xato: %', v_cb;
  end if;

  select count(*) into v_cnt
  from public.outbox
  where order_id = v_o_chk_4m and dedupe_key = 'tg:reply:latepay:' || v_o_chk_4m::text;
  if v_cnt <> 1 then
    raise exception 'tg:reply:latepay outbox yozuvi topilmadi';
  end if;

  -- 7. apply_telegram_action: call (telegram_action), cancel new -> cancelled, takror -> changed=false, shipped -> INVALID_TRANSITION
  select * into v_act from public.apply_telegram_action(v_ws1, v_o_lead_2m, 'call', 'telegram:Tester', 8001);
  if not v_act.changed then
    raise exception 'call changed=true bo''lishi kerak edi';
  end if;
  select count(*) into v_cnt
  from public.order_events
  where order_id = v_o_lead_2m and type = 'telegram_action' and data->>'action' = 'call';
  if v_cnt <> 1 then
    raise exception 'telegram_action event yozilmadi';
  end if;

  select * into v_act from public.apply_telegram_action(v_ws1, v_o_lead_2m, 'cancel', 'telegram:Tester', 8002, 'other');
  if not v_act.changed or v_act.to_status <> 'cancelled' then
    raise exception 'cancel new -> cancelled ishlamadi';
  end if;

  select * into v_act from public.apply_telegram_action(v_ws1, v_o_lead_2m, 'cancel', 'telegram:Tester', 8003, 'other');
  if v_act.changed or v_act.to_status <> 'cancelled' then
    raise exception 'takror cancel idempotent bo''lishi kerak edi';
  end if;

  update public.orders set fulfillment_status = 'shipped' where id = v_o_paid;
  begin
    perform * from public.apply_telegram_action(v_ws1, v_o_paid, 'cancel', 'telegram:Tester', 8004, 'other');
  exception
    when others then
      if sqlerrm like '%INVALID_TRANSITION%' then
        v_shipped_blocked := true;
      else
        raise;
      end if;
  end;
  if not v_shipped_blocked then
    raise exception 'shipped buyurtmani bekor qilish INVALID_TRANSITION berishi kerak edi';
  end if;

  -- 8. telegram_connect: band chat_id -> already_connected = true, ws2 o'zgarmaydi
  select * into v_conn from public.telegram_connect('code_ws2_smoke', -100111222, 8005);
  if not v_conn.already_connected or v_conn.changed then
    raise exception 'band chat_id already_connected=true qaytarishi kerak edi';
  end if;
  if exists (select 1 from public.workspaces where id = v_ws2 and telegram_chat_id is not null) then
    raise exception 'ws2 telegram_chat_id o''zgarmasligi kerak edi';
  end if;
end $$;

rollback;
