-- M21: Zaxira nazorati — ops_heartbeats, m21_heartbeat_limits, record_ops_heartbeat,
-- va enqueue_ops_alerts kengaytmasi (backup_stale / drill_stale).

-- 1) ops_heartbeats jadvali (faqat service_role o'qiydi/yozadi)
create table if not exists public.ops_heartbeats (
  job text primary key check (job in ('db_backup', 'db_restore_drill')),
  last_status text not null check (last_status in ('success', 'failure')),
  last_run_id bigint not null check (last_run_id > 0),
  last_reported_at timestamptz not null,
  last_success_at timestamptz,
  last_failure_at timestamptz
);

alter table public.ops_heartbeats enable row level security;
revoke all on table public.ops_heartbeats from public, anon, authenticated;
grant select, insert, update, delete on table public.ops_heartbeats to service_role;

-- 2) Heartbeat eskirish chegaralari — yagona manba
create or replace function public.m21_heartbeat_limits()
returns table (backup_max_hours int, drill_max_hours int)
language sql
immutable
set search_path = public
as $$
  select 30, 192;
$$;

revoke all on function public.m21_heartbeat_limits() from public, anon, authenticated;
grant execute on function public.m21_heartbeat_limits() to service_role;

-- 3) record_ops_heartbeat: heartbeat'ni idempotent yozish va failure bo'lsa ops alert navbatga qo'yish
create or replace function public.record_ops_heartbeat(
  p_job text,
  p_status text,
  p_run_id bigint,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_last_success_at timestamptz;
  v_ops_chat_id bigint;
  v_ops_ws_id uuid;
begin
  if p_job is null
     or p_job not in ('db_backup', 'db_restore_drill')
     or p_status is null
     or p_status not in ('success', 'failure')
     or p_run_id is null
     or p_run_id <= 0 then
    raise exception 'INVALID_HEARTBEAT' using errcode = '22023';
  end if;

  insert into public.ops_heartbeats (
    job,
    last_status,
    last_run_id,
    last_reported_at,
    last_success_at,
    last_failure_at
  )
  values (
    p_job,
    p_status,
    p_run_id,
    v_now,
    case when p_status = 'success' then v_now else null end,
    case when p_status = 'failure' then v_now else null end
  )
  on conflict (job) do update set
    last_status = excluded.last_status,
    last_run_id = excluded.last_run_id,
    last_reported_at = excluded.last_reported_at,
    last_success_at = case
      when excluded.last_status = 'success' then excluded.last_reported_at
      else public.ops_heartbeats.last_success_at
    end,
    last_failure_at = case
      when excluded.last_status = 'failure' then excluded.last_reported_at
      else public.ops_heartbeats.last_failure_at
    end
  where public.ops_heartbeats.last_run_id is distinct from excluded.last_run_id
     or public.ops_heartbeats.last_status is distinct from excluded.last_status
  returning last_success_at into v_last_success_at;

  if not found then
    return false;
  end if;

  if p_status = 'failure' then
    select ps.ops_chat_id
    into v_ops_chat_id
    from public.platform_settings ps
    where ps.id = 1;

    select w.id
    into v_ops_ws_id
    from public.workspaces w
    order by w.created_at asc, w.id asc
    limit 1;

    if v_ops_chat_id is not null and v_ops_ws_id is not null then
      insert into public.outbox (
        workspace_id,
        topic,
        order_id,
        payload,
        dedupe_key
      )
      values (
        v_ops_ws_id,
        'telegram.send',
        null,
        jsonb_build_object(
          'kind', 'ops_alert',
          'alert', 'job_failed',
          'job', p_job,
          'run_id', p_run_id,
          'last_success_at', v_last_success_at,
          'hours_since', case
            when v_last_success_at is not null
              then greatest(floor(extract(epoch from (v_now - v_last_success_at)) / 3600)::int, 0)
            else null
          end
        ),
        'ops:job_failed:' || p_job || ':' || p_run_id::text
      )
      on conflict (dedupe_key) do nothing;
    end if;
  end if;

  return true;
end;
$$;

revoke all on function public.record_ops_heartbeat(text, text, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.record_ops_heartbeat(text, text, bigint, timestamptz) to service_role;

-- 4) enqueue_ops_alerts: 0013 dan aynan ko'chirish + backup_stale / drill_stale nomzodlari (imzo o'zgarmaydi)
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
  v_tashkent_date text;
begin
  select ps.ops_chat_id
  into v_ops_chat_id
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

  -- D/E) backup_stale / drill_stale: kuniga ko'pi bilan bittadan (Asia/Tashkent sanasi)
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

insert into public.schema_migrations (version, name) values (17, '0017_m21_ops_heartbeats') on conflict (version) do nothing;
