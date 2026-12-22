-- M28.1 SQL smoke test: bekor qilingan buyurtma xaridor qaytsa ochiladi (COD va onlayn to'lov)
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ws uuid := gen_random_uuid();
  v_prod uuid := gen_random_uuid();
  v_fun uuid := gen_random_uuid();
  v_off uuid := gen_random_uuid();
  v_lead record;
  v_o uuid;
  v_o_pay uuid;
  v_o_keep uuid;
  v_pay uuid := gen_random_uuid();
  v_ord public.orders%rowtype;
  v_res record;
  v_cnt int;
begin
  if public.schema_version() < 22 then
    raise exception 'SMOKE_M28_1_FAIL: schema_version() >= 22 kutilgan';
  end if;
  if has_function_privilege('anon', 'public.revive_cancelled_order_before()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.revive_cancelled_order_after()', 'EXECUTE') then
    raise exception 'SMOKE_M28_1_FAIL: trigger funksiyalari anon/authenticated uchun ochiq';
  end if;

  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values (v_ws, 'M28.1', 'm281-' || substr(v_ws::text, 1, 8), -10028101);
  insert into public.products (id, workspace_id, name) values (v_prod, v_ws, 'P');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_fun, v_ws, v_prod, 'm281-' || substr(v_fun::text, 1, 8), 'active', 20000000, 3000000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off, v_ws, v_fun, '1 dona', 1, 20000000, true, 0);

  -- 1) lid -> operator bekor -> xaridor COD -> yana ochiq
  select * into v_lead from public.create_lead_order(v_ws, v_fun, v_off, 'm281a' || v_ws::text, 'm281ta' || v_ws::text, 'Ali', '998901281001');
  v_o := v_lead.order_id;
  perform public.apply_telegram_action(v_ws, v_o, 'cancel', 'telegram:Op', 928101, 'no_answer');
  perform public.place_cod_order(v_ws, v_o, 'Toshkent shahri', 'Chilonzor tumani', null, null, 0, 3000000, 23000000);
  select * into v_ord from public.orders where id = v_o;
  if v_ord.stage <> 'placed' or v_ord.fulfillment_status <> 'new' or v_ord.cancel_reason is not null then
    raise exception 'SMOKE_M28_1_FAIL: COD qaytishi: %, %, %', v_ord.stage, v_ord.fulfillment_status, v_ord.cancel_reason;
  end if;
  select count(*) into v_cnt from public.outbox
  where order_id = v_o and topic = 'telegram.reply' and payload ->> 'kind' = 'revived';
  if v_cnt <> 1 then raise exception 'SMOKE_M28_1_FAIL: revived reply soni %', v_cnt; end if;
  select count(*) into v_cnt from public.order_events
  where order_id = v_o and type = 'fulfillment' and from_value = 'cancelled' and to_value = 'new'
    and data ->> 'previous_cancel_reason' = 'no_answer';
  if v_cnt <> 1 then raise exception 'SMOKE_M28_1_FAIL: hodisa soni %', v_cnt; end if;

  -- 2) takroriy COD hech narsa qo'shmaydi; yana bekor qilish kartani yana yangilaydi
  perform public.place_cod_order(v_ws, v_o, 'Toshkent shahri', 'Chilonzor tumani', null, null, 0, 3000000, 23000000);
  select * into v_res from public.apply_telegram_action(v_ws, v_o, 'cancel', 'telegram:Op', 928102, 'refused');
  if not v_res.changed then raise exception 'SMOKE_M28_1_FAIL: qayta bekor ishlamadi'; end if;
  select count(*) into v_cnt from public.outbox
  where order_id = v_o and topic = 'telegram.edit' and payload ->> 'fulfillment_status' = 'cancelled';
  if v_cnt <> 2 then raise exception 'SMOKE_M28_1_FAIL: bekor edit soni %', v_cnt; end if;

  -- 3) placed+cancelled holatda takroriy COD so'rovi buyurtmani qayta ochmaydi
  perform public.place_cod_order(v_ws, v_o, 'Toshkent shahri', 'Chilonzor tumani', null, null, 0, 3000000, 23000000);
  select * into v_ord from public.orders where id = v_o;
  if v_ord.fulfillment_status <> 'cancelled' then
    raise exception 'SMOKE_M28_1_FAIL: takroriy COD bekor qilinganni ochib yubordi';
  end if;

  -- 4) bekor qilingandan keyin onlayn to'lov kelsa -> ochiladi -> tasdiqlash va jo'natish ishlaydi
  select * into v_lead from public.create_lead_order(v_ws, v_fun, v_off, 'm281b' || v_ws::text, 'm281tb' || v_ws::text, 'Vali', '998901281002');
  v_o_pay := v_lead.order_id;
  perform public.apply_telegram_action(v_ws, v_o_pay, 'cancel', 'telegram:Op', 928103, 'expensive');
  update public.orders set payment_method = 'atmos_full', delivery_fee_tiyin = 3000000, total_tiyin = 23000000 where id = v_o_pay;
  insert into public.payments (id, workspace_id, order_id, provider, kind, state, amount_tiyin, provider_txn_id)
  values (v_pay, v_ws, v_o_pay, 'atmos', 'full', 'pending', 23000000, 'txn-m281');
  select * into v_res from public.apply_payment_callback(v_ws, v_pay, 'txn-m281', 23000000);
  select * into v_ord from public.orders where id = v_o_pay;
  if v_res.result <> 'paid' or v_ord.payment_status <> 'paid' or v_ord.fulfillment_status <> 'new' then
    raise exception 'SMOKE_M28_1_FAIL: to''lov qaytishi: %, %, %', v_res.result, v_ord.payment_status, v_ord.fulfillment_status;
  end if;
  select * into v_res from public.apply_telegram_action(v_ws, v_o_pay, 'confirm', 'telegram:Op', 928104);
  if not v_res.changed then raise exception 'SMOKE_M28_1_FAIL: tasdiqlash ishlamadi'; end if;
  perform public.apply_fulfillment_action(v_ws, v_o_pay, 'ship', 'admin:t');

  -- 5) boshqa o'zgarishlar bekor qilinganni ochmaydi
  select * into v_lead from public.create_lead_order(v_ws, v_fun, v_off, 'm281c' || v_ws::text, 'm281tc' || v_ws::text, 'Gani', '998901281003');
  v_o_keep := v_lead.order_id;
  perform public.apply_telegram_action(v_ws, v_o_keep, 'cancel', 'telegram:Op', 928105, 'duplicate');
  update public.orders set stage = 'checkout_opened' where id = v_o_keep;
  update public.orders set stage = 'abandoned', abandoned_at = now() where id = v_o_keep;
  select * into v_ord from public.orders where id = v_o_keep;
  if v_ord.fulfillment_status <> 'cancelled' or v_ord.cancel_reason <> 'duplicate' then
    raise exception 'SMOKE_M28_1_FAIL: abandoned bekor qilinganni ochib yubordi';
  end if;

  raise notice 'SMOKE_M28_1_OK';
end $$;

rollback;
