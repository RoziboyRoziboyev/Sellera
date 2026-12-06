-- M9 SQL smoke test: 0008_m9_outbox_ops.sql funksiyalarini tekshirish
\set ON_ERROR_STOP on

do $$
declare
  v_ws uuid;
  v_tg_dead bigint;
  v_crm_dead bigint;
  v_pending bigint;
  v_cnt int;
  v_age bigint;
begin
  insert into public.workspaces (name, slug)
  values ('M9 Smoke Shop', 'm9-smoke-shop')
  returning id into v_ws;

  -- Pending yozuv (120 soniya eski)
  insert into public.outbox (workspace_id, topic, payload, dedupe_key, status, created_at)
  values (v_ws, 'telegram.send', '{}'::jsonb, 'm9:smoke:pending', 'pending', now() - interval '120 seconds')
  returning id into v_pending;

  -- Dead telegram yozuv
  insert into public.outbox (workspace_id, topic, payload, dedupe_key, status, attempts, last_error, created_at)
  values (v_ws, 'telegram.send', '{}'::jsonb, 'm9:smoke:tg-dead', 'dead', 8, '500 Internal', now() - interval '10 minutes')
  returning id into v_tg_dead;

  -- Dead crm yozuv (crm.* himoyasini tekshirish uchun)
  insert into public.outbox (workspace_id, topic, payload, dedupe_key, status, attempts, last_error, created_at)
  values (v_ws, 'crm.upsert', '{}'::jsonb, 'm9:smoke:crm-dead', 'dead', 8, 'M8 pending', now() - interval '10 minutes')
  returning id into v_crm_dead;

  -- 1. outbox_status_summary() tekshiruvi
  select row_count, oldest_pending_age_sec
  into v_cnt, v_age
  from public.outbox_status_summary()
  where topic = 'telegram.send' and status = 'pending';

  if v_cnt < 1 or v_age is null or v_age < 100 then
    raise exception 'outbox_status_summary kutilgan natijani bermadi: cnt=%, age=%', v_cnt, v_age;
  end if;

  -- 2. Dry-run: hech narsani o'zgartirmasligi kerak
  select count(*) into v_cnt
  from public.outbox_requeue_dead(array[v_tg_dead], null, null, false, false)
  where requeued = false;

  if v_cnt <> 1 then
    raise exception 'dry-run 1 ta yozuv qaytarishi kerak edi, keldi: %', v_cnt;
  end if;

  if (select status from public.outbox where id = v_tg_dead) <> 'dead' then
    raise exception 'dry-run statusni o''zgartirib yubordi';
  end if;

  -- 3. crm.* himoyasi: p_include_crm=false da crm.upsert qaytmasligi kerak
  select count(*) into v_cnt
  from public.outbox_requeue_dead(null, 'crm.upsert', null, false, true);

  if v_cnt <> 0 then
    raise exception 'crm.* himoyasi ishlamadi: %', v_cnt;
  end if;

  if (select status from public.outbox where id = v_crm_dead) <> 'dead' then
    raise exception 'crm.upsert statusi o''zgarmasligi kerak edi';
  end if;

  -- 4. Apply: telegram.send dead -> pending, attempts=0, last_error=null
  select count(*) into v_cnt
  from public.outbox_requeue_dead(array[v_tg_dead], null, null, false, true)
  where requeued = true;

  if v_cnt <> 1 then
    raise exception 'apply 1 ta yozuvni requeue qilishi kerak edi, keldi: %', v_cnt;
  end if;

  if not exists (
    select 1 from public.outbox
    where id = v_tg_dead and status = 'pending' and attempts = 0 and last_error is null
  ) then
    raise exception 'requeue qilingan yozuv maydonlari yangilanmadi';
  end if;

  -- Tozalash
  delete from public.outbox where id in (v_pending, v_tg_dead, v_crm_dead);
  delete from public.workspaces where id = v_ws;
end $$;
