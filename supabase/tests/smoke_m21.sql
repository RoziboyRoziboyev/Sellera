-- M21 SQL smoke test: ops_heartbeats, m21_heartbeat_limits, record_ops_heartbeat,
-- va enqueue_ops_alerts (backup_stale / drill_stale).
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_orig_applied_at timestamptz;
  v_orig_ops_chat_id bigint;
  v_ws1 uuid := gen_random_uuid();
  v_ops_chat bigint := -10021999;
  v_backup_max int;
  v_drill_max int;
  v_changed boolean;
  v_reported_at timestamptz;
  v_reported_at_2 timestamptz;
  v_success_at timestamptz;
  v_success_at_2 timestamptz;
  v_failure_at timestamptz;
  v_cnt int;
  v_payload jsonb;
  v_today text := to_char(now() at time zone 'Asia/Tashkent', 'YYYY-MM-DD');
begin
  -- Asl holatni saqlab qo'yamiz
  select sm.applied_at into v_orig_applied_at
  from public.schema_migrations sm
  where sm.version = 17;

  select ps.ops_chat_id into v_orig_ops_chat_id
  from public.platform_settings ps
  where ps.id = 1;

  -- 1) schema_version() >= 17 va schema_migrations da 17
  if public.schema_version() < 17 then
    raise exception 'SMOKE_M21_FAIL: schema_version() >= 17 kutilgan, keldi %', public.schema_version();
  end if;
  if v_orig_applied_at is null then
    raise exception 'SMOKE_M21_FAIL: schema_migrations da version=17 topilmadi';
  end if;

  -- 2) anon/authenticated huquqlari = false
  if has_table_privilege('anon', 'public.ops_heartbeats', 'SELECT')
     or has_table_privilege('anon', 'public.ops_heartbeats', 'INSERT')
     or has_table_privilege('anon', 'public.ops_heartbeats', 'UPDATE')
     or has_table_privilege('anon', 'public.ops_heartbeats', 'DELETE')
     or has_table_privilege('authenticated', 'public.ops_heartbeats', 'SELECT')
     or has_table_privilege('authenticated', 'public.ops_heartbeats', 'INSERT')
     or has_table_privilege('authenticated', 'public.ops_heartbeats', 'UPDATE')
     or has_table_privilege('authenticated', 'public.ops_heartbeats', 'DELETE') then
    raise exception 'SMOKE_M21_FAIL: anon/authenticated ops_heartbeats jadvaliga huquqqa ega';
  end if;

  if has_function_privilege('anon', 'public.m21_heartbeat_limits()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.m21_heartbeat_limits()', 'EXECUTE') then
    raise exception 'SMOKE_M21_FAIL: anon/authenticated m21_heartbeat_limits() ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.record_ops_heartbeat(text,text,bigint,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.record_ops_heartbeat(text,text,bigint,timestamptz)', 'EXECUTE') then
    raise exception 'SMOKE_M21_FAIL: anon/authenticated record_ops_heartbeat ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.enqueue_ops_alerts(int)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_ops_alerts(int)', 'EXECUTE') then
    raise exception 'SMOKE_M21_FAIL: anon/authenticated enqueue_ops_alerts ni chaqira oladi';
  end if;

  -- 3) m21_heartbeat_limits() = (30, 192)
  select l.backup_max_hours, l.drill_max_hours
  into v_backup_max, v_drill_max
  from public.m21_heartbeat_limits() l;

  if v_backup_max <> 30 or v_drill_max <> 192 then
    raise exception 'SMOKE_M21_FAIL: kutilgan limitlar (30, 192), keldi (%, %)', v_backup_max, v_drill_max;
  end if;

  -- 4) Noto'g'ri qiymatlar -> SQLSTATE 22023 (INVALID_HEARTBEAT)
  begin
    perform public.record_ops_heartbeat('other', 'success', 1);
    raise exception 'SMOKE_M21_FAIL: noto''g''ri job rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.record_ops_heartbeat(null, 'success', 1);
    raise exception 'SMOKE_M21_FAIL: null job rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.record_ops_heartbeat('db_backup', 'ok', 1);
    raise exception 'SMOKE_M21_FAIL: noto''g''ri status rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.record_ops_heartbeat('db_backup', null, 1);
    raise exception 'SMOKE_M21_FAIL: null status rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.record_ops_heartbeat('db_backup', 'success', 0);
    raise exception 'SMOKE_M21_FAIL: run_id=0 rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.record_ops_heartbeat('db_backup', 'success', -5);
    raise exception 'SMOKE_M21_FAIL: run_id=-5 rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.record_ops_heartbeat('db_backup', 'success', null);
    raise exception 'SMOKE_M21_FAIL: null run_id rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;

  -- 5) Workspace umuman bo'lmagan holat (tranzaksiya oxirida rollback bo'ladi)
  delete from public.payments;
  delete from public.capi_events;
  delete from public.order_events;
  delete from public.outbox;
  delete from public.orders;
  delete from public.funnel_offers;
  delete from public.funnels;
  delete from public.products;
  delete from public.customers;
  delete from public.integrations;
  delete from public.workspace_members;
  delete from public.workspaces;
  delete from public.ops_heartbeats;

  update public.platform_settings set ops_chat_id = v_ops_chat where id = 1;

  select public.record_ops_heartbeat('db_backup', 'failure', 90001) into v_changed;
  if not v_changed then
    raise exception 'SMOKE_M21_FAIL: workspace yo''q paytda failure true qaytarishi kerak';
  end if;
  if not exists (select 1 from public.ops_heartbeats where job = 'db_backup' and last_status = 'failure' and last_run_id = 90001) then
    raise exception 'SMOKE_M21_FAIL: workspace yo''q paytda ops_heartbeats yozilmadi';
  end if;
  if exists (select 1 from public.outbox where dedupe_key = 'ops:job_failed:db_backup:90001') then
    raise exception 'SMOKE_M21_FAIL: workspace yo''q paytda outbox ga yozilmasligi kerak';
  end if;

  delete from public.ops_heartbeats;

  -- 6) Haqiqiy test workspace
  insert into public.workspaces (id, name, slug)
  values (v_ws1, 'M21 Shop', 'm21-shop-' || substr(v_ws1::text, 1, 8));

  -- 6a) ops_chat_id null -> failure ops_heartbeats ga yoziladi, outbox ga qo'yilmaydi
  update public.platform_settings set ops_chat_id = null where id = 1;
  select public.record_ops_heartbeat('db_backup', 'failure', 90002) into v_changed;
  if not v_changed then
    raise exception 'SMOKE_M21_FAIL: ops_chat_id null paytda ham true qaytishi kerak';
  end if;
  if exists (select 1 from public.outbox where dedupe_key = 'ops:job_failed:db_backup:90002') then
    raise exception 'SMOKE_M21_FAIL: ops_chat_id null paytda outbox ga yozilmasligi kerak';
  end if;

  -- 6b) success, idempotent takror, failure (last_success_at saqlanadi)
  update public.platform_settings set ops_chat_id = v_ops_chat where id = 1;

  select public.record_ops_heartbeat('db_backup', 'success', 90010, now() - interval '2 hours') into v_changed;
  if not v_changed then
    raise exception 'SMOKE_M21_FAIL: birinchi success true qaytarishi kerak';
  end if;
  select last_reported_at, last_success_at into v_reported_at, v_success_at
  from public.ops_heartbeats where job = 'db_backup';

  select public.record_ops_heartbeat('db_backup', 'success', 90010, now()) into v_changed;
  if v_changed then
    raise exception 'SMOKE_M21_FAIL: takroriy (job, run_id, status) false qaytarishi kerak';
  end if;
  select last_reported_at into v_reported_at_2
  from public.ops_heartbeats where job = 'db_backup';
  if v_reported_at_2 <> v_reported_at then
    raise exception 'SMOKE_M21_FAIL: takroriy chaqiruv last_reported_at ni o''zgartirmasligi kerak';
  end if;

  select public.record_ops_heartbeat('db_backup', 'failure', 90011, now()) into v_changed;
  if not v_changed then
    raise exception 'SMOKE_M21_FAIL: yangi failure true qaytarishi kerak';
  end if;
  select last_success_at, last_failure_at into v_success_at_2, v_failure_at
  from public.ops_heartbeats where job = 'db_backup';
  if v_success_at_2 <> v_success_at or v_failure_at is null then
    raise exception 'SMOKE_M21_FAIL: failure last_success_at ni saqlab last_failure_at ni yozishi kerak';
  end if;

  select count(*) into v_cnt from public.outbox where dedupe_key = 'ops:job_failed:db_backup:90011';
  if v_cnt <> 1 then
    raise exception 'SMOKE_M21_FAIL: job_failed outbox soni 1 bo''lishi kerak, keldi %', v_cnt;
  end if;

  select payload into v_payload from public.outbox where dedupe_key = 'ops:job_failed:db_backup:90011';
  if v_payload ->> 'kind' <> 'ops_alert'
     or v_payload ->> 'alert' <> 'job_failed'
     or v_payload ->> 'job' <> 'db_backup'
     or (v_payload ->> 'run_id')::bigint <> 90011
     or (v_payload ->> 'hours_since')::int < 1
     or v_payload ? 'customer_name'
     or v_payload ? 'customer_phone' then
    raise exception 'SMOKE_M21_FAIL: job_failed payload noto''g''ri: %', v_payload;
  end if;

  -- Takroriy failure -> false, outbox soni 1 qoladi
  select public.record_ops_heartbeat('db_backup', 'failure', 90011, now()) into v_changed;
  if v_changed then
    raise exception 'SMOKE_M21_FAIL: takroriy failure false qaytarishi kerak';
  end if;
  select count(*) into v_cnt from public.outbox where dedupe_key = 'ops:job_failed:db_backup:90011';
  if v_cnt <> 1 then
    raise exception 'SMOKE_M21_FAIL: takroriy failure dublikat outbox yaratmasligi kerak';
  end if;

  -- 7) Stale chegaralari: backup 29h/31h, drill 191h/193h (enqueue_ops_alerts p_now siz)
  delete from public.outbox where dedupe_key like 'ops:backup_stale:%' or dedupe_key like 'ops:drill_stale:%';

  perform public.record_ops_heartbeat('db_backup', 'success', 90020, now() - interval '29 hours');
  perform public.record_ops_heartbeat('db_restore_drill', 'success', 90021, now() - interval '191 hours');
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 0 then
    raise exception 'SMOKE_M21_FAIL: 29h/191h stale bermasligi kerak, keldi %', v_cnt;
  end if;

  perform public.record_ops_heartbeat('db_backup', 'success', 90022, now() - interval '31 hours');
  perform public.record_ops_heartbeat('db_restore_drill', 'success', 90023, now() - interval '193 hours');
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 2 then
    raise exception 'SMOKE_M21_FAIL: 31h/193h 2 ta stale alert berishi kerak, keldi %', v_cnt;
  end if;

  select payload into v_payload from public.outbox where dedupe_key = 'ops:backup_stale:' || v_today;
  if v_payload ->> 'alert' <> 'backup_stale'
     or v_payload ->> 'job' <> 'db_backup'
     or (v_payload ? 'run_id')
     or (v_payload ->> 'hours_since')::int < 31 then
    raise exception 'SMOKE_M21_FAIL: backup_stale payload noto''g''ri: %', v_payload;
  end if;

  select payload into v_payload from public.outbox where dedupe_key = 'ops:drill_stale:' || v_today;
  if v_payload ->> 'alert' <> 'drill_stale'
     or v_payload ->> 'job' <> 'db_restore_drill'
     or (v_payload ? 'run_id')
     or (v_payload ->> 'hours_since')::int < 193 then
    raise exception 'SMOKE_M21_FAIL: drill_stale payload noto''g''ri: %', v_payload;
  end if;

  -- Dedupe: ikkinchi chaqiruv 0
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 0 then
    raise exception 'SMOKE_M21_FAIL: stale dedupe ishlamadi, keldi %', v_cnt;
  end if;

  -- 8) Qator yo'q holatida schema_migrations.applied_at (version = 17) boshlang'ich nuqta
  delete from public.outbox where dedupe_key like 'ops:backup_stale:%' or dedupe_key like 'ops:drill_stale:%';
  delete from public.ops_heartbeats;

  update public.schema_migrations set applied_at = now() - interval '29 hours' where version = 17;
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 0 then
    raise exception 'SMOKE_M21_FAIL: qator yo''q + applied_at 29h -> 0 bo''lishi kerak, keldi %', v_cnt;
  end if;

  update public.schema_migrations set applied_at = now() - interval '31 hours' where version = 17;
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M21_FAIL: qator yo''q + applied_at 31h -> faqat backup_stale (1), keldi %', v_cnt;
  end if;
  select payload into v_payload from public.outbox where dedupe_key = 'ops:backup_stale:' || v_today;
  if v_payload ->> 'last_success_at' is not null or (v_payload ->> 'hours_since')::int < 31 then
    raise exception 'SMOKE_M21_FAIL: applied_at backup_stale payload noto''g''ri: %', v_payload;
  end if;

  update public.schema_migrations set applied_at = now() - interval '193 hours' where version = 17;
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M21_FAIL: qator yo''q + applied_at 193h -> faqat drill_stale (1), keldi %', v_cnt;
  end if;
  select payload into v_payload from public.outbox where dedupe_key = 'ops:drill_stale:' || v_today;
  if v_payload ->> 'last_success_at' is not null or (v_payload ->> 'hours_since')::int < 193 then
    raise exception 'SMOKE_M21_FAIL: applied_at drill_stale payload noto''g''ri: %', v_payload;
  end if;

  -- 9) Hammasini asl holatiga qaytarish (rollback dan tashqari ham toza)
  update public.schema_migrations set applied_at = v_orig_applied_at where version = 17;
  delete from public.ops_heartbeats;
  delete from public.outbox where dedupe_key like 'ops:job_failed:%' or dedupe_key like 'ops:backup_stale:%' or dedupe_key like 'ops:drill_stale:%';
  update public.platform_settings set ops_chat_id = v_orig_ops_chat_id where id = 1;
end $$;

rollback;
