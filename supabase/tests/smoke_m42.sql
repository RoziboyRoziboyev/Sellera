-- M42: parolni Telegram orqali tiklash
\set ON_ERROR_STOP on
begin;
do $$
declare
  v_ws uuid := gen_random_uuid();
  v_old uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_oper uuid := gen_random_uuid();
  v_legacy uuid := gen_random_uuid();
  v_fn text;
  v_row record;
  i int;
begin
  foreach v_fn in array array[
    'public.create_password_reset(text,text,text)',
    'public.bind_password_reset(text,bigint,text,bigint)',
    'public.consume_password_reset(text,text)',
    'public.rate_limits_cleanup()'
  ] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE') or has_function_privilege('authenticated', v_fn, 'EXECUTE') then
      raise exception 'M42: % ochiq', v_fn;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.password_reset_requests', 'SELECT') then
    raise exception 'M42: jadval ochiq';
  end if;

  insert into auth.users (id) values (v_owner), (v_oper), (v_legacy);
  insert into public.workspaces (id, name, slug, owner_telegram_id)
  values (v_ws, 'M42', 'm42-' || substr(v_ws::text, 1, 8), 777),
         (v_old, 'M42 eski', 'm42b-' || substr(v_old::text, 1, 8), null);
  insert into public.workspace_members (workspace_id, user_id, role, email)
  values (v_ws, v_owner, 'owner', 'Egasi@m42.uz'),
         (v_ws, v_oper, 'operator', 'oper@m42.uz'),
         (v_old, v_legacy, 'owner', 'eski@m42.uz');

  -- 1) To'g'ri yo'l, email katta-kichik harfga qaramaydi
  perform public.create_password_reset('b1', 't1', ' egasi@M42.uz ');
  if public.bind_password_reset('t1', 777, '123456', 900042001) <> 'ok' then
    raise exception 'M42: egasiga kod berilmadi';
  end if;
  if public.bind_password_reset('t1', 777, '123456', 900042001) <> 'duplicate' then
    raise exception 'M42: takror update qayta ishlandi';
  end if;
  if exists (select 1 from public.password_reset_requests where code_hash = '123456') then
    raise exception 'M42: kod ochiq saqlandi';
  end if;
  select * into v_row from public.consume_password_reset('b1', '000000');
  if v_row.result <> 'wrong' or v_row.user_id is not null then raise exception 'M42: noto''g''ri kod o''tdi'; end if;
  select * into v_row from public.consume_password_reset('b1', '123456');
  if v_row.result <> 'ok' or v_row.user_id <> v_owner then raise exception 'M42: to''g''ri kod o''tmadi'; end if;
  select * into v_row from public.consume_password_reset('b1', '123456');
  if v_row.result <> 'expired' or v_row.user_id is not null then raise exception 'M42: kod ikki marta ishladi'; end if;

  -- 2) Begona Telegram, operator, eski do'kon va yo'q email: kod berilmaydi
  perform public.create_password_reset('b2', 't2', 'egasi@m42.uz');
  if public.bind_password_reset('t2', 778, '123456', 900042002) <> 'not_owner' then
    raise exception 'M42: begonaga kod berildi';
  end if;
  perform public.create_password_reset('b3', 't3', 'oper@m42.uz');
  perform public.create_password_reset('b4', 't4', 'eski@m42.uz');
  perform public.create_password_reset('b5', 't5', 'yoq@m42.uz');
  for i in 3..5 loop
    if public.bind_password_reset('t' || i, 777, '123456', 900042000 + i) <> 'not_owner' then
      raise exception 'M42: % ga kod berildi', i;
    end if;
    select * into v_row from public.consume_password_reset('b' || i, '123456');
    if v_row.result <> 'wrong' then raise exception 'M42: kodsiz so''rov o''tdi'; end if;
  end loop;

  -- 3) 5 urinishdan keyin qulf, yangi kod ham ochmaydi
  perform public.create_password_reset('b6', 't6', 'egasi@m42.uz');
  perform public.bind_password_reset('t6', 777, '111111', 900042010);
  for i in 1..5 loop perform public.consume_password_reset('b6', '222222'); end loop;
  perform public.bind_password_reset('t6', 777, '333333', 900042011);
  select * into v_row from public.consume_password_reset('b6', '333333');
  if v_row.result <> 'locked' then raise exception 'M42: qulf ishlamadi (%)', v_row.result; end if;

  -- 4) Muddat
  perform public.create_password_reset('b7', 't7', 'egasi@m42.uz');
  perform public.bind_password_reset('t7', 777, '444444', 900042012);
  update public.password_reset_requests set expires_at = now() - interval '1 second' where browser_token_hash = 'b7';
  select * into v_row from public.consume_password_reset('b7', '444444');
  if v_row.result <> 'expired' then raise exception 'M42: muddati o''tgan kod ishladi'; end if;
  if public.bind_password_reset('t7', 777, '444444', 900042013) <> 'expired' then
    raise exception 'M42: muddati o''tgan so''rovga kod berildi';
  end if;

  -- 5) Tozalash
  update public.password_reset_requests set created_at = now() - interval '2 days';
  perform public.rate_limits_cleanup();
  if exists (select 1 from public.password_reset_requests) then raise exception 'M42: eski so''rovlar qoldi'; end if;
end;
$$;
rollback;
