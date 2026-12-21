-- Smoke test for M24 (0019_m24_operator_context.sql)

do $$
declare
  v_ws1 uuid := gen_random_uuid();
  v_prod1 uuid := gen_random_uuid();
  v_fun1 uuid := gen_random_uuid();
  v_off1 uuid := gen_random_uuid();
  v_lead record;
  v_o_new uuid;
  v_o_ship uuid;
  v_res record;
  v_cnt int;
  v_reason text;
  v_ev_reason text;
  v_caught boolean;
begin
  -- 1) Schema version va schema_migrations
  if public.schema_version() < 19 then
    raise exception 'SMOKE_M24_FAIL: schema_version() = %, kutilgan >= 19', public.schema_version();
  end if;
  select count(*) into v_cnt from public.schema_migrations where version = 19;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M24_FAIL: schema_migrations da version=19 yo''q';
  end if;

  -- 2) Eski 5-parametrli imzo yo'q; yangi 6-parametrli faqat service_role da
  if to_regprocedure('public.apply_telegram_action(uuid,uuid,text,text,bigint)') is not null then
    raise exception 'SMOKE_M24_FAIL: eski 5-parametrli apply_telegram_action hali mavjud';
  end if;
  if has_function_privilege('anon', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') then
    raise exception 'SMOKE_M24_FAIL: anon apply_telegram_action EXECUTE huquqiga ega';
  end if;
  if has_function_privilege('authenticated', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') then
    raise exception 'SMOKE_M24_FAIL: authenticated apply_telegram_action EXECUTE huquqiga ega';
  end if;
  if not has_function_privilege('service_role', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') then
    raise exception 'SMOKE_M24_FAIL: service_role apply_telegram_action EXECUTE huquqiga ega emas';
  end if;

  -- Tayyorlov ma'lumotlari
  insert into public.workspaces (id, name, slug) values (v_ws1, 'M24 Shop', 'm24-' || substr(v_ws1::text, 1, 8));
  insert into public.products (id, workspace_id, name) values (v_prod1, v_ws1, 'M24 Watch');
  insert into public.funnels (id, workspace_id, product_id, slug, price_tiyin, status)
  values (v_fun1, v_ws1, v_prod1, 'm24-f-' || substr(v_fun1::text, 1, 8), 10000000, 'active');
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off1, v_ws1, v_fun1, '1 dona', 1, 10000000, true, 1);

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm24_k1_' || v_ws1::text, 'tok_m24_1_' || v_ws1::text, 'Ali', '998901234501');
  v_o_new := v_lead.order_id;

  -- 3) orders_cancel_reason_only_when_cancelled check cheklovi
  v_caught := false;
  begin
    update public.orders set cancel_reason = 'no_answer' where id = v_o_new;
  exception when sqlstate '23514' then
    v_caught := true;
  end;
  if not v_caught then
    raise exception 'SMOKE_M24_FAIL: new buyurtmaga cancel_reason yozilishi bloklanmadi';
  end if;

  -- 4) cancel_ask -> cancel_back -> cancel_ask ketma-ketligi: holat o'zgarmaydi, 3 ta alohida telegram.edit
  select * into v_res from public.apply_telegram_action(v_ws1, v_o_new, 'cancel_ask', 'telegram:Op', 924001);
  if not v_res.changed or v_res.to_status <> 'new' then
    raise exception 'SMOKE_M24_FAIL: cancel_ask xato';
  end if;
  select * into v_res from public.apply_telegram_action(v_ws1, v_o_new, 'cancel_back', 'telegram:Op', 924002);
  if not v_res.changed or v_res.to_status <> 'new' then
    raise exception 'SMOKE_M24_FAIL: cancel_back xato';
  end if;
  select * into v_res from public.apply_telegram_action(v_ws1, v_o_new, 'cancel_ask', 'telegram:Op', 924003);
  if not v_res.changed or v_res.to_status <> 'new' then
    raise exception 'SMOKE_M24_FAIL: ikkinchi cancel_ask xato';
  end if;

  select count(*) into v_cnt
  from public.outbox
  where order_id = v_o_new
    and topic = 'telegram.edit'
    and (dedupe_key like 'tg:edit:cancel_ask:%' or dedupe_key like 'tg:edit:cancel_back:%');
  if v_cnt <> 3 then
    raise exception 'SMOKE_M24_FAIL: ask->back->ask uchun 3 ta telegram.edit kutilgan, chiqdi: %', v_cnt;
  end if;

  -- 5) cancel: null sabab -> 22023 INVALID_CANCEL_REASON
  v_caught := false;
  begin
    perform 1 from public.apply_telegram_action(v_ws1, v_o_new, 'cancel', 'telegram:Op', 924004, null);
  exception when sqlstate '22023' then
    if sqlerrm like '%INVALID_CANCEL_REASON%' then
      v_caught := true;
    else
      raise;
    end if;
  end;
  if not v_caught then
    raise exception 'SMOKE_M24_FAIL: null sabab INVALID_CANCEL_REASON ko''tarmadi';
  end if;

  -- 6) cancel: noto'g'ri sabab -> 22023 INVALID_CANCEL_REASON
  v_caught := false;
  begin
    perform 1 from public.apply_telegram_action(v_ws1, v_o_new, 'cancel', 'telegram:Op', 924005, 'bogus');
  exception when sqlstate '22023' then
    if sqlerrm like '%INVALID_CANCEL_REASON%' then
      v_caught := true;
    else
      raise;
    end if;
  end;
  if not v_caught then
    raise exception 'SMOKE_M24_FAIL: noto''g''ri sabab INVALID_CANCEL_REASON ko''tarmadi';
  end if;

  -- 7) cancel: to'g'ri sabab -> cancelled + orders.cancel_reason + order_events.data.reason
  select * into v_res from public.apply_telegram_action(v_ws1, v_o_new, 'cancel', 'telegram:Op', 924006, 'no_answer');
  if not v_res.changed or v_res.to_status <> 'cancelled' then
    raise exception 'SMOKE_M24_FAIL: cancel no_answer ishlamadi';
  end if;
  select cancel_reason into v_reason from public.orders where id = v_o_new;
  if v_reason <> 'no_answer' then
    raise exception 'SMOKE_M24_FAIL: orders.cancel_reason = %, kutilgan no_answer', v_reason;
  end if;
  select data->>'reason' into v_ev_reason
  from public.order_events
  where order_id = v_o_new and type = 'fulfillment' and to_value = 'cancelled'
  order by id desc limit 1;
  if v_ev_reason <> 'no_answer' then
    raise exception 'SMOKE_M24_FAIL: order_events.data.reason = %, kutilgan no_answer', v_ev_reason;
  end if;

  -- 8) Takroriy update_id -> duplicate = true
  select * into v_res from public.apply_telegram_action(v_ws1, v_o_new, 'cancel', 'telegram:Op', 924006, 'other');
  if not v_res.duplicate or v_res.changed then
    raise exception 'SMOKE_M24_FAIL: takroriy update_id duplicate=true qaytarishi kerak edi';
  end if;

  -- 9) shipped buyurtmada cancel -> INVALID_TRANSITION, cancel_ask -> changed=false
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm24_k2_' || v_ws1::text, 'tok_m24_2_' || v_ws1::text, 'Vali', '998901234502');
  v_o_ship := v_lead.order_id;
  update public.orders set stage = 'placed', payment_method = 'cod', fulfillment_status = 'shipped', placed_at = now(), shipped_at = now() where id = v_o_ship;

  select * into v_res from public.apply_telegram_action(v_ws1, v_o_ship, 'cancel_ask', 'telegram:Op', 924007);
  if v_res.changed then
    raise exception 'SMOKE_M24_FAIL: shipped da cancel_ask changed=false bo''lishi kerak';
  end if;

  v_caught := false;
  begin
    perform 1 from public.apply_telegram_action(v_ws1, v_o_ship, 'cancel', 'telegram:Op', 924008, 'other');
  exception when sqlstate '22023' then
    if sqlerrm like '%INVALID_TRANSITION%' then
      v_caught := true;
    else
      raise;
    end if;
  end;
  if not v_caught then
    raise exception 'SMOKE_M24_FAIL: shipped da cancel INVALID_TRANSITION ko''tarishi kerak';
  end if;

  raise exception 'SMOKE_M24_ROLLBACK_OK';
exception when others then
  if sqlerrm <> 'SMOKE_M24_ROLLBACK_OK' then
    raise;
  end if;
  -- Barcha test o'zgarishlari rollback qilindi (exception bloki).
end $$;
