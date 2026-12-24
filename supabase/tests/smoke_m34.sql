-- M34 SQL smoke: forma lidi → buyurtma, takror, xatolar, abandon, CAPI Lead, o'chirish.
\set ON_ERROR_STOP on
begin;
do $$
declare
  v_ws uuid := gen_random_uuid();
  v_prod uuid := gen_random_uuid();
  v_fun uuid := gen_random_uuid();
  v_draft uuid := gen_random_uuid();
  v_r record;
  v_first uuid;
  v_site uuid;
  v_ord public.orders%rowtype;
  v_cnt int;
  v_fn text;
begin
  if public.schema_version() < 28 then raise exception 'SMOKE_M34_FAIL: schema'; end if;
  foreach v_fn in array array[
    'public.ingest_form_lead(uuid,uuid,text,text,text,text,text,boolean,text,text,text,text,text,text)',
    'public.clear_form_leads_on_erase()', 'public.abandon_stale_orders(int,timestamptz)',
    'public.rate_limits_cleanup()'] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE') or has_function_privilege('authenticated', v_fn, 'EXECUTE') then
      raise exception 'SMOKE_M34_FAIL: % ochiq', v_fn;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.form_leads', 'SELECT')
     or has_table_privilege('authenticated', 'public.form_leads', 'SELECT') then
    raise exception 'SMOKE_M34_FAIL: form_leads ochiq';
  end if;

  insert into public.workspaces (id, name, slug) values (v_ws, 'M34', 'm34-' || substr(v_ws::text, 1, 8));
  insert into public.integrations (workspace_id, provider) values (v_ws, 'lead_form');
  insert into public.products (id, workspace_id, name) values (v_prod, v_ws, 'P');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_fun, v_ws, v_prod, 'm34-a-' || substr(v_fun::text, 1, 8), 'active', 20000000, 3000000),
         (v_draft, v_ws, v_prod, 'm34-d-' || substr(v_draft::text, 1, 8), 'draft', 20000000, 0);
  insert into public.funnel_offers (workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_ws, v_fun, '2 dona', 2, 35000000, false, 0), (v_ws, v_fun, '1 dona', 1, 20000000, true, 1);

  -- 1) Yangi lid: asosiy paket narxi, manba 'form', Telegram bor, CAPI Lead yo'q
  select * into v_r from public.ingest_form_lead(v_ws, v_fun, 'L1', 'm34t1' || v_ws, 'Ali', '998903400001', '+998903400001', false, 'forma', 'Kampaniya');
  v_first := v_r.order_id;
  select * into v_ord from public.orders where id = v_first;
  if v_r.status <> 'created' or v_r.repeated or v_ord.source <> 'form' or v_ord.stage <> 'lead_captured'
     or v_ord.subtotal_tiyin <> 20000000 or v_ord.lead_delivery_fee_tiyin <> 3000000 or v_ord.utm_campaign <> 'Kampaniya' then
    raise exception 'SMOKE_M34_FAIL: yangi lid %', v_r;
  end if;
  select count(*) into v_cnt from public.outbox where dedupe_key = 'tg:new:' || v_first;
  if v_cnt <> 1 then raise exception 'SMOKE_M34_FAIL: Telegram xabari yo''q'; end if;
  select count(*) into v_cnt from public.outbox where order_id = v_first and topic = 'capi.send';
  if v_cnt <> 0 then raise exception 'SMOKE_M34_FAIL: CAPI Lead ikki marta sanaladi'; end if;

  -- 2) Takror so'rov: yangi buyurtma yo'q
  select * into v_r from public.ingest_form_lead(v_ws, v_fun, 'L1', 'x' || v_ws, 'Ali', '998903400001', '', false);
  if not v_r.repeated or v_r.order_id <> v_first then raise exception 'SMOKE_M34_FAIL: takror'; end if;
  -- Shu odam 30 daqiqada yana formani to'ldirsa: o'sha buyurtma
  select * into v_r from public.ingest_form_lead(v_ws, v_fun, 'L2', 'y' || v_ws, 'Ali', '998903400001', '', false);
  if v_r.status <> 'duplicate' or v_r.order_id <> v_first then raise exception 'SMOKE_M34_FAIL: dublikat %', v_r; end if;

  -- 3) Ochilmagan lidlar yo'qolmaydi
  select * into v_r from public.ingest_form_lead(v_ws, v_fun, 'L3', 'z' || v_ws, 'Vali', null, '12345', false);
  if v_r.status <> 'failed' or v_r.error_code <> 'bad_phone' then raise exception 'SMOKE_M34_FAIL: bad_phone'; end if;
  select * into v_r from public.ingest_form_lead(v_ws, v_draft, 'L4', 'q' || v_ws, 'Guli', '998903400001', '', false);
  if v_r.error_code <> 'funnel_inactive' then raise exception 'SMOKE_M34_FAIL: funnel_inactive %', v_r; end if;
  select count(*) into v_cnt from public.form_leads
  where workspace_id = v_ws and status = 'failed' and customer_name is not null and phone is not null;
  if v_cnt <> 2 then raise exception 'SMOKE_M34_FAIL: 2 ta ochilmagan lid kutilgan, %', v_cnt; end if;
  select * into v_r from public.ingest_form_lead(v_ws, v_fun, 'L5', 'w' || v_ws, '<test lead>', null, '', true);
  if v_r.status <> 'test' or v_r.order_id is not null then raise exception 'SMOKE_M34_FAIL: sinov lidi'; end if;

  -- 4) Muddati tugagan do'kon
  update public.workspaces set access_until = now() - interval '1 day' where id = v_ws;
  select * into v_r from public.ingest_form_lead(v_ws, v_fun, 'L6', 'e' || v_ws, 'Olim', '998903400006', '', false);
  if v_r.error_code <> 'subscription_inactive' then raise exception 'SMOKE_M34_FAIL: muddat %', v_r; end if;
  update public.workspaces set access_until = null where id = v_ws;

  -- 5) Forma lidi "tashlab ketilgan" bo'lmaydi, sayt lidi bo'ladi
  select c.order_id into v_site from public.create_lead_order(v_ws, v_fun,
    (select id from public.funnel_offers where funnel_id = v_fun and is_default), 'm34s' || v_ws, 'm34ts' || v_ws, 'Sayt', '998903400009') c;
  update public.orders set created_at = now() - interval '1 hour' where workspace_id = v_ws;
  perform public.abandon_stale_orders(500);
  if (select stage from public.orders where id = v_first) <> 'lead_captured'
     or (select stage from public.orders where id = v_site) <> 'abandoned' then
    raise exception 'SMOKE_M34_FAIL: abandon';
  end if;

  -- 6) Operator tasdiqlaydi: COD, narx qotirilgan
  perform public.apply_telegram_action(v_ws, v_first, 'confirm', 'seller:x', null, null);
  select * into v_ord from public.orders where id = v_first;
  if v_ord.stage <> 'placed' or v_ord.fulfillment_status <> 'confirmed' or v_ord.total_tiyin <> 23000000 then
    raise exception 'SMOKE_M34_FAIL: tasdiq';
  end if;
  perform public.apply_telegram_action(v_ws, v_first, 'cancel', 'seller:x', null, 'other');

  -- 7) Mijoz o'chirilsa, shu raqamli ochilmagan lid ham o'chadi; 30 kunlik tozalash
  perform public.erase_customer_data('998903400001', 'admin@sellera.uz', false);
  if exists (select 1 from public.form_leads where workspace_id = v_ws and external_id = 'L4') then
    raise exception 'SMOKE_M34_FAIL: o''chirish';
  end if;
  update public.form_leads set created_at = now() - interval '31 days' where workspace_id = v_ws;
  perform public.rate_limits_cleanup();
  if exists (select 1 from public.form_leads where workspace_id = v_ws) then
    raise exception 'SMOKE_M34_FAIL: 30 kun';
  end if;
  raise notice 'smoke_m34 OK';
end $$;
rollback;
