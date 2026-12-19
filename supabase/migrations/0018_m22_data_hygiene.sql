-- M22: Ma'lumot gigiyenasi — retention (orders texnik maydonlari, webhook_logs, visits),
-- baza hajmi hisoboti, xaridor ma'lumotini xavfsiz anonimlashtirish,
-- va enqueue_ops_alerts kengaytmasi (db_size_high / retention_stale).

-- 1) platform_settings ga retention ustunlari
alter table public.platform_settings
  add column if not exists retention_last_run_at timestamptz,
  add column if not exists retention_last_result jsonb;

-- 2) Gigiyena chegaralari — yagona manba
create or replace function public.m22_hygiene_limits()
returns table (
  order_tech_days int,
  order_tech_max_days int,
  webhook_telegram_days int,
  webhook_atmos_days int,
  webhook_other_days int,
  visits_days int,
  batch_size int,
  db_warn_mb int,
  retention_stale_hours int
)
language sql
immutable
set search_path = public
as $$
  select 45, 180, 30, 365, 90, 400, 5000, 400, 36;
$$;

revoke all on function public.m22_hygiene_limits() from public, anon, authenticated;
grant execute on function public.m22_hygiene_limits() to service_role;

-- 3) run_data_retention: texnik maydonlar va eski loglarni batch bilan tozalash
create or replace function public.run_data_retention(
  p_now timestamptz default now(),
  p_dry_run boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_dry_run boolean := coalesce(p_dry_run, false);
  v_order_tech_days int;
  v_order_tech_max_days int;
  v_webhook_telegram_days int;
  v_webhook_atmos_days int;
  v_webhook_other_days int;
  v_visits_days int;
  v_batch_size int;
  v_orders_scrubbed int := 0;
  v_webhook_logs_deleted int := 0;
  v_visits_deleted int := 0;
begin
  select
    l.order_tech_days,
    l.order_tech_max_days,
    l.webhook_telegram_days,
    l.webhook_atmos_days,
    l.webhook_other_days,
    l.visits_days,
    l.batch_size
  into
    v_order_tech_days,
    v_order_tech_max_days,
    v_webhook_telegram_days,
    v_webhook_atmos_days,
    v_webhook_other_days,
    v_visits_days,
    v_batch_size
  from public.m22_hygiene_limits() l;

  if v_dry_run then
    select count(*)::int
    into v_orders_scrubbed
    from (
      select o.id
      from public.orders o
      where (
          o.client_ip is not null
          or o.user_agent is not null
          or o.fbclid is not null
          or o.fbc is not null
          or o.fbp is not null
          or o.landing_url is not null
        )
        and (
          (
            o.created_at < v_now - make_interval(days => v_order_tech_days)
            and o.fulfillment_status not in ('confirmed', 'shipped')
          )
          or o.created_at < v_now - make_interval(days => v_order_tech_max_days)
        )
      order by o.created_at asc, o.id asc
      limit v_batch_size
    ) t;

    select count(*)::int
    into v_webhook_logs_deleted
    from (
      select wl.id
      from public.webhook_logs wl
      where (
          wl.provider = 'telegram'
          and wl.received_at < v_now - make_interval(days => v_webhook_telegram_days)
        )
        or (
          wl.provider = 'atmos'
          and wl.received_at < v_now - make_interval(days => v_webhook_atmos_days)
        )
        or (
          wl.provider not in ('telegram', 'atmos')
          and wl.received_at < v_now - make_interval(days => v_webhook_other_days)
        )
      order by wl.received_at asc, wl.id asc
      limit v_batch_size
    ) t;

    select count(*)::int
    into v_visits_deleted
    from (
      select v.id
      from public.visits v
      where v.created_at < v_now - make_interval(days => v_visits_days)
      order by v.created_at asc, v.id asc
      limit v_batch_size
    ) t;
  else
    -- orders: 'new' himoyalanmaydi (tashlab ketilgan lidlar abadiy 'new' qoladi); updated_at o'zgartirilmaydi
    with target as (
      select o.id
      from public.orders o
      where (
          o.client_ip is not null
          or o.user_agent is not null
          or o.fbclid is not null
          or o.fbc is not null
          or o.fbp is not null
          or o.landing_url is not null
        )
        and (
          (
            o.created_at < v_now - make_interval(days => v_order_tech_days)
            and o.fulfillment_status not in ('confirmed', 'shipped')
          )
          or o.created_at < v_now - make_interval(days => v_order_tech_max_days)
        )
      order by o.created_at asc, o.id asc
      limit v_batch_size
      for update skip locked
    )
    update public.orders o
    set
      client_ip = null,
      user_agent = null,
      fbclid = null,
      fbc = null,
      fbp = null,
      landing_url = null
    from target t
    where o.id = t.id;
    get diagnostics v_orders_scrubbed = row_count;

    with target as (
      select wl.id
      from public.webhook_logs wl
      where (
          wl.provider = 'telegram'
          and wl.received_at < v_now - make_interval(days => v_webhook_telegram_days)
        )
        or (
          wl.provider = 'atmos'
          and wl.received_at < v_now - make_interval(days => v_webhook_atmos_days)
        )
        or (
          wl.provider not in ('telegram', 'atmos')
          and wl.received_at < v_now - make_interval(days => v_webhook_other_days)
        )
      order by wl.received_at asc, wl.id asc
      limit v_batch_size
    )
    delete from public.webhook_logs wl
    using target t
    where wl.id = t.id;
    get diagnostics v_webhook_logs_deleted = row_count;

    with target as (
      select v.id
      from public.visits v
      where v.created_at < v_now - make_interval(days => v_visits_days)
      order by v.created_at asc, v.id asc
      limit v_batch_size
    )
    delete from public.visits v
    using target t
    where v.id = t.id;
    get diagnostics v_visits_deleted = row_count;

    update public.platform_settings
    set
      retention_last_run_at = v_now,
      retention_last_result = jsonb_build_object(
        'orders_scrubbed', v_orders_scrubbed,
        'webhook_logs_deleted', v_webhook_logs_deleted,
        'visits_deleted', v_visits_deleted
      ),
      updated_at = now()
    where id = 1;
  end if;

  return jsonb_build_object(
    'orders_scrubbed', v_orders_scrubbed,
    'webhook_logs_deleted', v_webhook_logs_deleted,
    'visits_deleted', v_visits_deleted,
    'dry_run', v_dry_run,
    'ran_at', v_now
  );
end;
$$;

revoke all on function public.run_data_retention(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.run_data_retention(timestamptz, boolean) to service_role;

-- 4) db_size_report: baza hajmi va eng katta 8 ta public jadval
create or replace function public.db_size_report()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object('name', t.table_name, 'bytes', t.total_bytes))
      from (
        select
          c.relname as table_name,
          pg_total_relation_size(c.oid) as total_bytes
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relkind = 'r'
        order by pg_total_relation_size(c.oid) desc, c.relname asc
        limit 8
      ) t
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.db_size_report() from public, anon, authenticated;
grant execute on function public.db_size_report() to service_role;

-- 5) erase_customer_data: telefon bo'yicha barcha do'konlarda xavfsiz anonimlashtirish
create or replace function public.erase_customer_data(
  p_phone text,
  p_actor_email text,
  p_dry_run boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dry_run boolean := coalesce(p_dry_run, true);
  v_actor text := nullif(btrim(lower(coalesce(p_actor_email, ''))), '');
  v_id uuid;
  v_order_ids uuid[] := '{}'::uuid[];
  v_customer_ids uuid[] := '{}'::uuid[];
  v_workspaces_cnt int := 0;
  v_open_orders int := 0;
  v_ws_rec record;
begin
  if p_phone is null or p_phone !~ '^998[0-9]{9}$' then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;

  if not v_dry_run and v_actor is null then
    raise exception 'INVALID_ACTOR' using errcode = '22023';
  end if;

  -- Qulflash tartibi: orders -> customers (id asc)
  for v_id in
    select o.id
    from public.orders o
    where o.customer_phone = p_phone
       or o.customer_id in (select c.id from public.customers c where c.phone = p_phone)
    order by o.id asc
    for update
  loop
    v_order_ids := array_append(v_order_ids, v_id);
  end loop;

  for v_id in
    select c.id
    from public.customers c
    where c.phone = p_phone
       or (
         coalesce(cardinality(v_order_ids), 0) > 0
         and c.id in (select o.customer_id from public.orders o where o.id = any(v_order_ids))
       )
    order by c.id asc
    for update
  loop
    v_customer_ids := array_append(v_customer_ids, v_id);
  end loop;

  select count(distinct x.workspace_id)::int
  into v_workspaces_cnt
  from (
    select o.workspace_id from public.orders o where o.id = any(v_order_ids)
    union
    select c.workspace_id from public.customers c where c.id = any(v_customer_ids)
  ) x;

  select count(*)::int
  into v_open_orders
  from public.orders o
  where o.id = any(v_order_ids)
    and o.fulfillment_status in ('confirmed', 'shipped');

  if v_open_orders > 0 then
    return jsonb_build_object(
      'blocked', true,
      'open_orders', v_open_orders,
      'customers', coalesce(cardinality(v_customer_ids), 0),
      'orders', coalesce(cardinality(v_order_ids), 0),
      'workspaces', v_workspaces_cnt,
      'dry_run', v_dry_run
    );
  end if;

  if not v_dry_run and (coalesce(cardinality(v_order_ids), 0) > 0 or coalesce(cardinality(v_customer_ids), 0) > 0) then
    -- Audit yozuvlari uchun workspace bo'yicha hisob-kitob (o'chirishdan oldin)
    for v_ws_rec in
      select
        ws.workspace_id,
        coalesce(
          (select min(c.id::text)::uuid from public.customers c where c.id = any(v_customer_ids) and c.workspace_id = ws.workspace_id),
          (select min(o.customer_id::text)::uuid from public.orders o where o.id = any(v_order_ids) and o.workspace_id = ws.workspace_id)
        ) as entity_id,
        (select count(*)::int from public.orders o where o.id = any(v_order_ids) and o.workspace_id = ws.workspace_id) as orders_count
      from (
        select o.workspace_id from public.orders o where o.id = any(v_order_ids)
        union
        select c.workspace_id from public.customers c where c.id = any(v_customer_ids)
      ) ws
      order by ws.workspace_id asc
    loop
      insert into public.admin_audit_log (
        actor_email,
        action,
        entity_type,
        entity_id,
        workspace_id,
        before,
        after
      )
      values (
        v_actor,
        'customer_erase',
        'customer',
        v_ws_rec.entity_id,
        v_ws_rec.workspace_id,
        jsonb_build_object('orders_count', v_ws_rec.orders_count),
        jsonb_build_object('orders_count', v_ws_rec.orders_count, 'erased', true)
      );
    end loop;

    update public.orders
    set
      customer_name = 'O''chirilgan mijoz',
      customer_phone = '000000000000',
      address = null,
      customer_comment = null,
      client_ip = null,
      user_agent = null,
      fbclid = null,
      fbc = null,
      fbp = null,
      landing_url = null
    where id = any(v_order_ids);

    update public.customers
    set
      name = 'O''chirilgan mijoz',
      phone = 'erased:' || id::text,
      address = null
    where id = any(v_customer_ids);

    update public.outbox
    set
      status = 'dead',
      last_error = 'erased'
    where order_id = any(v_order_ids)
      and status = 'pending'
      and topic like 'crm.%';
  end if;

  return jsonb_build_object(
    'blocked', false,
    'open_orders', 0,
    'customers', coalesce(cardinality(v_customer_ids), 0),
    'orders', coalesce(cardinality(v_order_ids), 0),
    'workspaces', v_workspaces_cnt,
    'dry_run', v_dry_run
  );
end;
$$;

revoke all on function public.erase_customer_data(text, text, boolean) from public, anon, authenticated;
grant execute on function public.erase_customer_data(text, text, boolean) to service_role;

-- 6) enqueue_ops_alerts: 0017 (M15 + M21) dan aynan ko'chirish + db_size_high / retention_stale (imzo o'zgarmaydi)
create or replace function public.enqueue_ops_alerts(
  p_limit int default 20
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ops_chat_id bigint;
  v_limit int := greatest(coalesce(p_limit, 20), 1);
  v_since timestamptz := now() - interval '24 hours';
  v_total_candidates int := 0;
  v_inserted int := 0;
  v_remaining int := 0;
  v_first_ws_id uuid;
  v_ops_ws_id uuid;
  v_summary_epoch bigint;
  v_backup_max_hours int;
  v_drill_max_hours int;
  v_m21_applied_at timestamptz;
  v_db_warn_mb int;
  v_retention_stale_hours int;
  v_retention_last_run_at timestamptz;
  v_m22_applied_at timestamptz;
  v_ret_ref timestamptz;
  v_db_bytes bigint;
  v_tashkent_date text;
begin
  select ps.ops_chat_id, ps.retention_last_run_at
  into v_ops_chat_id, v_retention_last_run_at
  from public.platform_settings ps
  where ps.id = 1;

  if v_ops_chat_id is null then
    return 0;
  end if;

  create temporary table if not exists tmp_m15_ops_candidates (
    workspace_id uuid not null,
    order_id uuid,
    dedupe_key text not null,
    payload jsonb not null,
    sort_ts timestamptz not null
  ) on commit drop;

  truncate tmp_m15_ops_candidates;

  -- A) lost_lead: pilot_metrics bilan bir xil is_order_tg_lost ta'rifi
  insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
  select
    o.workspace_id,
    o.id,
    'ops:lost:' || o.id::text,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'lost_lead',
      'order_number', o.number,
      'shop_slug', w.slug
    ),
    o.created_at
  from public.orders o
  join public.workspaces w on w.id = o.workspace_id
  left join public.outbox ob_new on ob_new.dedupe_key = 'tg:new:' || o.id::text
  where o.created_at >= v_since
    and public.is_order_tg_lost(o.telegram_message_id, o.created_at, ob_new.status)
    and not exists (
      select 1 from public.outbox ex where ex.dedupe_key = 'ops:lost:' || o.id::text
    );

  -- B) outbox_dead: ops_alert dan tashqari dead yozuvlar
  insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
  select
    ob.workspace_id,
    ob.order_id,
    'ops:dead:' || ob.id::text,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'outbox_dead',
      'topic', ob.topic,
      'attempts', ob.attempts,
      'shop_slug', w.slug,
      'order_number', o.number
    ),
    ob.created_at
  from public.outbox ob
  join public.workspaces w on w.id = ob.workspace_id
  left join public.orders o on o.id = ob.order_id
  where ob.created_at >= v_since
    and ob.status = 'dead'
    and coalesce(ob.payload ->> 'kind', '') <> 'ops_alert'
    and not exists (
      select 1 from public.outbox ex where ex.dedupe_key = 'ops:dead:' || ob.id::text
    );

  -- C) abandon_slow: lead guruhida kechikish > 240 s
  insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
  select
    o.workspace_id,
    o.id,
    'ops:abslow:' || o.id::text,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'abandon_slow',
      'order_number', o.number,
      'shop_slug', w.slug,
      'delay_sec', round(extract(epoch from (ab.min_done_at - o.created_at)))::int
    ),
    o.created_at
  from public.orders o
  join public.workspaces w on w.id = o.workspace_id
  cross join lateral (
    select oe.from_value
    from public.order_events oe
    where oe.order_id = o.id
      and oe.type = 'stage'
      and oe.to_value = 'abandoned'
    order by oe.id asc
    limit 1
  ) first_ev
  cross join lateral (
    select min(ob_ab.done_at) as min_done_at
    from public.outbox ob_ab
    where ob_ab.order_id = o.id
      and ob_ab.topic = 'telegram.edit'
      and ob_ab.payload ->> 'stage' = 'abandoned'
  ) ab
  where o.created_at >= v_since
    and o.abandoned_at is not null
    and first_ev.from_value in ('lead_captured', 'checkout_opened')
    and ab.min_done_at is not null
    and extract(epoch from (ab.min_done_at - o.created_at)) > 240
    and not exists (
      select 1 from public.outbox ex where ex.dedupe_key = 'ops:abslow:' || o.id::text
    );

  -- D/E) backup_stale / drill_stale (M21) va F/G) db_size_high / retention_stale (M22)
  select w.id
  into v_ops_ws_id
  from public.workspaces w
  order by w.created_at asc, w.id asc
  limit 1;

  if v_ops_ws_id is not null then
    select l.backup_max_hours, l.drill_max_hours
    into v_backup_max_hours, v_drill_max_hours
    from public.m21_heartbeat_limits() l;

    select sm.applied_at
    into v_m21_applied_at
    from public.schema_migrations sm
    where sm.version = 17;

    v_m21_applied_at := coalesce(v_m21_applied_at, now());
    v_tashkent_date := to_char(now() at time zone 'Asia/Tashkent', 'YYYY-MM-DD');

    insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
    select
      v_ops_ws_id,
      null,
      'ops:' || j.alert_name || ':' || v_tashkent_date,
      jsonb_build_object(
        'kind', 'ops_alert',
        'alert', j.alert_name,
        'job', j.job,
        'last_success_at', h.last_success_at,
        'hours_since', greatest(floor(extract(epoch from (now() - coalesce(h.last_success_at, v_m21_applied_at))) / 3600)::int, 0)
      ),
      now()
    from (
      values
        ('db_backup', 'backup_stale', v_backup_max_hours),
        ('db_restore_drill', 'drill_stale', v_drill_max_hours)
    ) as j(job, alert_name, max_hours)
    left join public.ops_heartbeats h on h.job = j.job
    where coalesce(h.last_success_at, v_m21_applied_at) < now() - make_interval(hours => j.max_hours)
      and not exists (
        select 1 from public.outbox ex
        where ex.dedupe_key = 'ops:' || j.alert_name || ':' || v_tashkent_date
      );

    -- M22 chegaralari
    select l.db_warn_mb, l.retention_stale_hours
    into v_db_warn_mb, v_retention_stale_hours
    from public.m22_hygiene_limits() l;

    -- F) db_size_high: baza hajmi >= db_warn_mb (kuniga ko'pi bilan bitta)
    v_db_bytes := pg_database_size(current_database());
    if v_db_bytes >= (v_db_warn_mb::bigint * 1024 * 1024)
       and not exists (
         select 1 from public.outbox ex
         where ex.dedupe_key = 'ops:db_size_high:' || v_tashkent_date
       ) then
      insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
      values (
        v_ops_ws_id,
        null,
        'ops:db_size_high:' || v_tashkent_date,
        jsonb_build_object(
          'kind', 'ops_alert',
          'alert', 'db_size_high',
          'size_mb', round(v_db_bytes::numeric / (1024 * 1024))::int,
          'warn_mb', v_db_warn_mb
        ),
        now()
      );
    end if;

    -- G) retention_stale: tozalash > retention_stale_hours ishlamadi (kuniga ko'pi bilan bitta)
    select sm.applied_at
    into v_m22_applied_at
    from public.schema_migrations sm
    where sm.version = 18;

    v_ret_ref := coalesce(v_retention_last_run_at, v_m22_applied_at, now());
    if v_ret_ref < now() - make_interval(hours => v_retention_stale_hours)
       and not exists (
         select 1 from public.outbox ex
         where ex.dedupe_key = 'ops:retention_stale:' || v_tashkent_date
       ) then
      insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
      values (
        v_ops_ws_id,
        null,
        'ops:retention_stale:' || v_tashkent_date,
        jsonb_build_object(
          'kind', 'ops_alert',
          'alert', 'retention_stale',
          'hours_since', greatest(floor(extract(epoch from (now() - v_ret_ref)) / 3600)::int, 0)
        ),
        now()
      );
    end if;
  end if;

  select count(*)::int into v_total_candidates from tmp_m15_ops_candidates;
  if v_total_candidates = 0 then
    return 0;
  end if;

  with picked as (
    select workspace_id, order_id, dedupe_key, payload
    from tmp_m15_ops_candidates
    order by sort_ts desc, dedupe_key asc
    limit v_limit
  ),
  ins as (
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    select workspace_id, 'telegram.send', order_id, payload, dedupe_key
    from picked
    on conflict (dedupe_key) do nothing
    returning 1
  )
  select count(*)::int into v_inserted from ins;

  v_remaining := v_total_candidates - v_limit;
  if v_remaining > 0 then
    select workspace_id into v_first_ws_id
    from tmp_m15_ops_candidates
    order by sort_ts desc
    limit 1;

    v_summary_epoch := floor(extract(epoch from now()) / 300)::bigint;
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      v_first_ws_id,
      'telegram.send',
      null,
      jsonb_build_object(
        'kind', 'ops_alert',
        'alert', 'summary',
        'remaining', v_remaining
      ),
      'ops:summary:' || v_summary_epoch::text
    )
    on conflict (dedupe_key) do nothing;
  end if;

  return v_inserted;
end;
$$;

revoke all on function public.enqueue_ops_alerts(int) from public, anon, authenticated;
grant execute on function public.enqueue_ops_alerts(int) to service_role;

insert into public.schema_migrations (version, name) values (18, '0018_m22_data_hygiene') on conflict (version) do nothing;
