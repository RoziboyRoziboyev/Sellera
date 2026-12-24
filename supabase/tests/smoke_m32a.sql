-- M32 PR-A SQL smoke: ro'yxatdan o'tish, sinov muddati, tarif chegarasi, eslatmalar
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ws uuid := gen_random_uuid();
  v_prod uuid := gen_random_uuid();
  v_f1 uuid := gen_random_uuid();
  v_f2 uuid := gen_random_uuid();
  v_off uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_user2 uuid := gen_random_uuid();
  v_lead record;
  v_res record;
  v_txt text;
  v_cnt int;
  v_failed boolean;
  v_new_ws uuid;
  v_w public.workspaces%rowtype;
  v_ord public.orders%rowtype;
  v_fn text;
begin
  if public.schema_version() < 26 then
    raise exception 'SMOKE_M32A_FAIL: schema_version() >= 26 kutilgan';
  end if;

  -- 0) Huquqlar
  if has_table_privilege('anon', 'public.signup_requests', 'SELECT')
     or has_table_privilege('authenticated', 'public.signup_requests', 'SELECT')
     or has_table_privilege('anon', 'public.plan_limits', 'SELECT')
     or has_table_privilege('authenticated', 'public.plan_limits', 'SELECT') then
    raise exception 'SMOKE_M32A_FAIL: jadvallar ochiq';
  end if;
  foreach v_fn in array array[
    'public.workspace_can_sell(uuid,timestamptz)',
    'public.guard_orders_workspace_access()',
    'public.guard_funnels_plan_limit()',
    'public.bind_signup_telegram(text,bigint,bigint)',
    'public.verify_signup_contact(bigint,text,bigint)',
    'public.complete_seller_signup(text,uuid,text,text,text)',
    'public.set_workspace_plan(uuid,text,timestamptz,text)',
    'public.set_workspace_blocked(uuid,boolean,text)',
    'public.enqueue_access_reminders(timestamptz)',
    'public.signup_requests_cleanup()',
    'public.rate_limits_cleanup()'
  ] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE')
       or has_function_privilege('authenticated', v_fn, 'EXECUTE') then
      raise exception 'SMOKE_M32A_FAIL: % ochiq', v_fn;
    end if;
  end loop;
  if exists (select 1 from public.workspace_members where role = 'viewer') then
    raise exception 'SMOKE_M32A_FAIL: viewer a''zo qolgan';
  end if;
  if (select signup_enabled from public.platform_settings where id = 1) then
    raise exception 'SMOKE_M32A_FAIL: signup boshida yopiq bo''lishi kerak';
  end if;

  insert into auth.users (id) values (v_user), (v_user2);

  -- 1) Eski do'kon (plan null, access_until null) sotadi va cheklanmaydi
  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values (v_ws, 'M32', 'm32-' || substr(v_ws::text, 1, 8), -10032001);
  insert into public.products (id, workspace_id, name) values (v_prod, v_ws, 'P');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_f1, v_ws, v_prod, 'm32a-' || substr(v_f1::text, 1, 8), 'active', 20000000, 3000000),
         (v_f2, v_ws, v_prod, 'm32b-' || substr(v_f2::text, 1, 8), 'active', 20000000, 3000000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off, v_ws, v_f1, '1 dona', 1, 20000000, true, 0);
  select * into v_lead from public.create_lead_order(v_ws, v_f1, v_off, 'm32i1' || v_ws::text, 'm32t1' || v_ws::text, 'Ali', '998901320001');
  if not v_lead.is_new then raise exception 'SMOKE_M32A_FAIL: eski do''konda lid ochilmadi'; end if;

  -- 2) Tarif: 'start' ga o'tsa ikkala faol sahifa qoladi, tahrir mumkin, qayta yoqish yo'q
  perform public.set_workspace_plan(v_ws, 'start', now() + interval '30 days', 'smoke@sellera.test');
  update public.funnels set price_tiyin = 21000000, status = 'active' where id = v_f2;
  update public.funnels set status = 'paused' where id = v_f2;
  v_failed := false;
  begin
    update public.funnels set status = 'active' where id = v_f2;
  exception when others then
    v_failed := sqlerrm = 'PLAN_LIMIT_FUNNELS';
  end;
  if not v_failed then raise exception 'SMOKE_M32A_FAIL: start tarifida 2-sahifa yoqildi'; end if;
  perform public.set_workspace_plan(v_ws, 'pro', now() + interval '30 days', 'smoke@sellera.test');
  update public.funnels set status = 'active' where id = v_f2;

  v_failed := false;
  begin
    perform public.set_workspace_plan(v_ws, 'start', null, 'smoke@sellera.test');
  exception when others then v_failed := sqlerrm = 'INVALID_PLAN';
  end;
  if not v_failed then raise exception 'SMOKE_M32A_FAIL: muddatsiz tarif qabul qilindi'; end if;

  -- 3) Muddat tugadi: yangi lid yo'q, ochiq buyurtma oxirigacha ishlaydi
  perform public.set_workspace_plan(v_ws, 'pro', now() - interval '1 second', 'smoke@sellera.test');
  v_failed := false;
  begin
    perform public.create_lead_order(v_ws, v_f1, v_off, 'm32i2' || v_ws::text, 'm32t2' || v_ws::text, 'Vali', '998901320002');
  exception when others then v_failed := sqlerrm = 'SUBSCRIPTION_INACTIVE';
  end;
  if not v_failed then raise exception 'SMOKE_M32A_FAIL: muddat tugaganda lid ochildi'; end if;

  perform public.place_cod_order(v_ws, v_lead.order_id, 'Toshkent shahri', 'Chilonzor tumani', null, null, 0, 3000000, 23000000);
  perform public.apply_telegram_action(v_ws, v_lead.order_id, 'confirm', 'telegram:Op', 932001, null);
  perform public.apply_fulfillment_action(v_ws, v_lead.order_id, 'ship', 'admin:smoke', null, null);
  perform public.apply_fulfillment_action(v_ws, v_lead.order_id, 'deliver', 'admin:smoke', null, null);
  select * into v_ord from public.orders where id = v_lead.order_id;
  if v_ord.fulfillment_status <> 'delivered' or v_ord.payment_status <> 'paid' then
    raise exception 'SMOKE_M32A_FAIL: muddat tugaganda ochiq buyurtma to''xtadi: %, %', v_ord.fulfillment_status, v_ord.payment_status;
  end if;

  update public.funnels set status = 'paused' where id = v_f2;
  v_failed := false;
  begin
    update public.funnels set status = 'active' where id = v_f2;
  exception when others then v_failed := sqlerrm = 'SUBSCRIPTION_INACTIVE';
  end;
  if not v_failed then raise exception 'SMOKE_M32A_FAIL: muddat tugaganda sahifa yoqildi'; end if;

  -- 4) Chegara: aynan tugash lahzasida sotolmaydi, undan oldin sotadi
  if public.workspace_can_sell(v_ws, (select access_until from public.workspaces where id = v_ws))
     or not public.workspace_can_sell(v_ws, (select access_until - interval '1 microsecond' from public.workspaces where id = v_ws)) then
    raise exception 'SMOKE_M32A_FAIL: muddat chegarasi';
  end if;

  -- 5) Bloklash va blokdan chiqarish
  perform public.set_workspace_plan(v_ws, null, null, 'smoke@sellera.test');
  perform public.set_workspace_blocked(v_ws, true, 'smoke@sellera.test');
  perform public.set_workspace_blocked(v_ws, true, 'smoke@sellera.test');
  if public.workspace_can_sell(v_ws) then raise exception 'SMOKE_M32A_FAIL: bloklangan do''kon sotmoqda'; end if;
  perform public.set_workspace_blocked(v_ws, false, 'smoke@sellera.test');
  if not public.workspace_can_sell(v_ws) then raise exception 'SMOKE_M32A_FAIL: blokdan chiqmadi'; end if;
  select count(*) into v_cnt from public.admin_audit_log
  where workspace_id = v_ws and action in ('seller.blocked', 'seller.unblocked');
  if v_cnt <> 2 then raise exception 'SMOKE_M32A_FAIL: blok auditi %', v_cnt; end if;

  -- 6) Ro'yxatdan o'tish
  insert into public.signup_requests (browser_token_hash, telegram_token_hash, full_name, shop_name, email)
  values ('m32-b1', 'm32-t1', 'Dilshod', 'Dilshod Shop', 'd@example.com'),
         ('m32-b2', 'm32-t2', 'Dilshod', 'Ikkinchi', 'd2@example.com'),
         ('m32-b3', 'm32-t3', 'Eskirgan', 'Eski', 'e@example.com');
  update public.signup_requests set expires_at = now() - interval '1 second' where browser_token_hash = 'm32-b3';

  select result into v_txt from public.complete_seller_signup('m32-b1', v_user, 'd@example.com', 'm32-shop', 'm32code1');
  if v_txt <> 'invalid' then raise exception 'SMOKE_M32A_FAIL: tasdiqsiz yakunlandi (%)', v_txt; end if;
  if public.verify_signup_contact(777001, '998901329999', 932100) <> 'invalid' then
    raise exception 'SMOKE_M32A_FAIL: bog''lanmagan kontakt qabul qilindi';
  end if;
  select result into v_txt from public.bind_signup_telegram('m32-t3', 777001, 932101);
  if v_txt <> 'invalid' then raise exception 'SMOKE_M32A_FAIL: eskirgan token (%)', v_txt; end if;
  select result into v_txt from public.bind_signup_telegram('m32-t1', 777001, 932102);
  if v_txt <> 'ok' then raise exception 'SMOKE_M32A_FAIL: bind (%)', v_txt; end if;
  select result into v_txt from public.bind_signup_telegram('m32-t1', 777001, 932102);
  if v_txt <> 'duplicate' then raise exception 'SMOKE_M32A_FAIL: update dedupe (%)', v_txt; end if;
  select result into v_txt from public.bind_signup_telegram('m32-t1', 777002, 932103);
  if v_txt <> 'invalid' then raise exception 'SMOKE_M32A_FAIL: begona Telegram so''rovni egalladi (%)', v_txt; end if;
  if public.verify_signup_contact(777001, '998901329999', 932104) <> 'ok' then
    raise exception 'SMOKE_M32A_FAIL: kontakt tasdiqlanmadi';
  end if;

  select * into v_res from public.complete_seller_signup('m32-b1', v_user, 'd@example.com', 'm32-shop', 'm32code1');
  if v_res.result <> 'ok' then raise exception 'SMOKE_M32A_FAIL: yakunlash (%)', v_res.result; end if;
  v_new_ws := v_res.workspace_id;
  select * into v_w from public.workspaces where id = v_new_ws;
  if v_w.plan <> 'pro' or not v_w.is_trial or v_w.owner_phone <> '998901329999'
     or v_w.owner_telegram_id <> 777001 or v_w.name <> 'Dilshod Shop'
     or v_w.access_until not between now() + interval '13 days 23 hours' and now() + interval '14 days 1 hour' then
    raise exception 'SMOKE_M32A_FAIL: do''kon maydonlari';
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id = v_new_ws and user_id = v_user
                 and role = 'owner' and not must_change_password) then
    raise exception 'SMOKE_M32A_FAIL: ega yozilmadi';
  end if;
  if exists (select 1 from public.signup_requests where browser_token_hash = 'm32-b1'
             and (phone is not null or email is not null or full_name is not null)) then
    raise exception 'SMOKE_M32A_FAIL: so''rovda shaxsiy ma''lumot qoldi';
  end if;
  select * into v_res from public.complete_seller_signup('m32-b1', v_user, 'd@example.com', 'm32-shop', 'm32code1');
  if v_res.result <> 'already' or v_res.workspace_id <> v_new_ws then
    raise exception 'SMOKE_M32A_FAIL: takroriy yakunlash (%)', v_res.result;
  end if;

  -- bitta raqamga ikkinchi sinov yo'q
  perform public.bind_signup_telegram('m32-t2', 777001, 932105);
  if public.verify_signup_contact(777001, '998901329999', 932106) <> 'phone_taken' then
    raise exception 'SMOKE_M32A_FAIL: ikkinchi sinov ochilyapti';
  end if;
  -- band slug va a'zoligi bor foydalanuvchi
  perform public.verify_signup_contact(777001, '998901328888', 932107);
  select result into v_txt from public.complete_seller_signup('m32-b2', v_user, 'd2@example.com', 'm32-shop2', 'm32code2');
  if v_txt <> 'user_taken' then raise exception 'SMOKE_M32A_FAIL: user_taken (%)', v_txt; end if;
  select result into v_txt from public.complete_seller_signup('m32-b2', v_user2, 'd2@example.com', 'm32-shop', 'm32code2');
  if v_txt <> 'slug_taken' then raise exception 'SMOKE_M32A_FAIL: slug_taken (%)', v_txt; end if;

  -- 7) Eslatmalar: 3 kun, 1 kun, tugadi; har biri bir marta; uzaytirilsa yangi davr
  delete from public.outbox where workspace_id = v_new_ws;
  perform public.enqueue_access_reminders(v_w.access_until - interval '5 days');
  perform public.enqueue_access_reminders(v_w.access_until - interval '60 hours');
  perform public.enqueue_access_reminders(v_w.access_until - interval '36 hours');
  perform public.enqueue_access_reminders(v_w.access_until - interval '12 hours');
  perform public.enqueue_access_reminders(v_w.access_until + interval '12 hours');
  perform public.enqueue_access_reminders(v_w.access_until + interval '36 hours');
  select string_agg(payload ->> 'days', ',' order by id) into v_txt
  from public.outbox where workspace_id = v_new_ws and payload ->> 'kind' = 'access_reminder';
  if v_txt is distinct from '3,1,0' then raise exception 'SMOKE_M32A_FAIL: eslatmalar %', v_txt; end if;
  if exists (select 1 from public.outbox where workspace_id = v_new_ws and payload::text like '%777001%') then
    raise exception 'SMOKE_M32A_FAIL: payload''da chat ID';
  end if;
  perform public.set_workspace_plan(v_new_ws, 'pro', v_w.access_until + interval '30 days', 'smoke@sellera.test');
  perform public.enqueue_access_reminders(v_w.access_until + interval '30 days' - interval '60 hours');
  select count(*) into v_cnt from public.outbox where workspace_id = v_new_ws and payload ->> 'kind' = 'access_reminder';
  if v_cnt <> 4 then raise exception 'SMOKE_M32A_FAIL: yangi davr eslatmasi %', v_cnt; end if;
  select count(*) into v_cnt from public.outbox where workspace_id = v_ws and payload ->> 'kind' = 'access_reminder';
  if v_cnt <> 0 then raise exception 'SMOKE_M32A_FAIL: muddatsiz do''konga eslatma'; end if;

  -- 8) Tozalash
  update public.signup_requests set created_at = now() - interval '25 hours' where browser_token_hash = 'm32-b2';
  update public.signup_requests set created_at = now() - interval '31 days' where browser_token_hash = 'm32-b3';
  perform public.rate_limits_cleanup();
  if exists (select 1 from public.signup_requests where browser_token_hash = 'm32-b3')
     or exists (select 1 from public.signup_requests where browser_token_hash = 'm32-b2'
                and (phone is not null or email is not null or telegram_user_id is not null)) then
    raise exception 'SMOKE_M32A_FAIL: tozalash';
  end if;

  raise notice 'SMOKE_M32A_OK';
end $$;

rollback;

-- Parallel poygalar: haqiqiy ikki ulanish (seed commit -> dblink -> tozalash)
create extension if not exists dblink;

begin;
insert into auth.users (id) values
  ('a3200000-0000-4000-8000-000000000001'), ('a3200000-0000-4000-8000-000000000002');
insert into public.signup_requests (browser_token_hash, telegram_token_hash, shop_name, email, phone, status, telegram_user_id)
values ('m32-r1', 'm32-rt1', 'Poyga 1', 'r1@example.com', '998901327001', 'verified', 777101),
       ('m32-r2', 'm32-rt2', 'Poyga 2', 'r2@example.com', '998901327001', 'verified', 777102);
insert into public.workspaces (id, name, slug, plan, access_until)
values ('a3200000-0000-4000-8000-0000000000f0', 'M32 Poyga', 'm32-poyga', 'start', now() + interval '10 days');
insert into public.products (id, workspace_id, name)
values ('a3200000-0000-4000-8000-0000000000f1', 'a3200000-0000-4000-8000-0000000000f0', 'P');
insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin) values
  ('a3200000-0000-4000-8000-0000000000f2', 'a3200000-0000-4000-8000-0000000000f0', 'a3200000-0000-4000-8000-0000000000f1', 'm32-poyga-1', 'draft', 100),
  ('a3200000-0000-4000-8000-0000000000f3', 'a3200000-0000-4000-8000-0000000000f0', 'a3200000-0000-4000-8000-0000000000f1', 'm32-poyga-2', 'draft', 100);
commit;

do $$
declare
  v_a text;
  v_b text;
  v_cnt int;
  v_failed boolean := false;
begin
  perform public.dblink_connect('c1', 'dbname=postgres user=postgres');
  perform public.dblink_connect('c2', 'dbname=postgres user=postgres');

  -- A) bitta so'rovni ikki oyna yakunlaydi -> bitta do'kon
  perform public.dblink_exec('c1', 'begin');
  select r into v_a from public.dblink('c1', $q$select result from public.complete_seller_signup('m32-r1', 'a3200000-0000-4000-8000-000000000001', 'r1@example.com', 'm32-race-1', 'm32rc1')$q$) as t(r text);
  perform public.dblink_send_query('c2', $q$select result from public.complete_seller_signup('m32-r1', 'a3200000-0000-4000-8000-000000000001', 'r1@example.com', 'm32-race-1b', 'm32rc1b')$q$);
  perform pg_sleep(0.3);
  if public.dblink_is_busy('c2') <> 1 then raise exception 'SMOKE_M32A_FAIL: 2-oyna kutmadi'; end if;
  perform public.dblink_exec('c1', 'commit');
  select r into v_b from public.dblink_get_result('c2') as t(r text);
  perform * from public.dblink_get_result('c2') as t(r text);
  if v_a <> 'ok' or v_b <> 'already' then raise exception 'SMOKE_M32A_FAIL: parallel yakunlash %, %', v_a, v_b; end if;

  -- B) bitta raqam, ikki so'rov -> ikkinchi sinov yo'q
  select r into v_a from public.dblink('c2', $q$select result from public.complete_seller_signup('m32-r2', 'a3200000-0000-4000-8000-000000000002', 'r2@example.com', 'm32-race-2', 'm32rc2')$q$) as t(r text);
  if v_a <> 'phone_taken' then raise exception 'SMOKE_M32A_FAIL: bitta raqamga 2 sinov (%)', v_a; end if;
  select count(*) into v_cnt from public.workspaces where owner_phone = '998901327001';
  if v_cnt <> 1 then raise exception 'SMOKE_M32A_FAIL: do''konlar soni %', v_cnt; end if;

  -- C) Start tarifida ikki sahifani parallel yoqish -> bittasi
  perform public.dblink_exec('c1', 'begin');
  perform public.dblink_exec('c1', $q$update public.funnels set status = 'active' where slug = 'm32-poyga-1'$q$);
  perform public.dblink_send_query('c2', $q$update public.funnels set status = 'active' where slug = 'm32-poyga-2'$q$);
  perform pg_sleep(0.3);
  perform public.dblink_exec('c1', 'commit');
  begin
    perform * from public.dblink_get_result('c2') as t(r text);
  exception when others then
    v_failed := sqlerrm like '%PLAN_LIMIT_FUNNELS%';
  end;
  select count(*) into v_cnt from public.funnels where workspace_id = 'a3200000-0000-4000-8000-0000000000f0' and status = 'active';
  if not v_failed or v_cnt <> 1 then raise exception 'SMOKE_M32A_FAIL: parallel yoqish, faol %', v_cnt; end if;

  perform public.dblink_disconnect('c1');
  perform public.dblink_disconnect('c2');
  raise notice 'SMOKE_M32A_DBLINK_OK';
end $$;

delete from public.signup_requests where browser_token_hash like 'm32-r%';
delete from public.admin_audit_log where workspace_id in (select id from public.workspaces where slug like 'm32-race-%');
delete from public.workspaces where slug like 'm32-race-%';
delete from public.funnels where slug like 'm32-poyga-%';
delete from public.products where workspace_id = 'a3200000-0000-4000-8000-0000000000f0';
delete from public.workspaces where slug = 'm32-poyga';
delete from auth.users where id::text like 'a3200000-%';
