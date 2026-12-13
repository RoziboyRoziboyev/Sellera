-- M12 SQL smoke test: workspace_members tuzilmasi, RLS va grant cheklovlari
\set ON_ERROR_STOP on

do $$
declare
  v_table text;
  v_policy_count int;
  v_is_member_count int;
  v_idx_count int;
  v_col_count int;
begin
  -- 1) workspace_members ustunlari va user_id unikal indeksi
  select count(*) into v_col_count
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'workspace_members'
    and column_name in ('email', 'must_change_password', 'created_by_email');
  if v_col_count <> 3 then
    raise exception 'SMOKE_M12_FAIL: workspace_members ustunlari to''liq emas (% / 3)', v_col_count;
  end if;

  select count(*) into v_idx_count
  from pg_indexes
  where schemaname = 'public'
    and tablename = 'workspace_members'
    and indexname = 'workspace_members_user_id_uniq';
  if v_idx_count <> 1 then
    raise exception 'SMOKE_M12_FAIL: workspace_members_user_id_uniq indeksi topilmadi';
  end if;

  -- 2) public sxemada qolgan RLS siyosatlari yo'q
  select count(*) into v_policy_count
  from pg_policies
  where schemaname = 'public';
  if v_policy_count <> 0 then
    raise exception 'SMOKE_M12_FAIL: public sxemada % ta RLS siyosati qolgan', v_policy_count;
  end if;

  -- 3) is_member funksiyasi o'chirilgan
  select count(*) into v_is_member_count
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'is_member';
  if v_is_member_count <> 0 then
    raise exception 'SMOKE_M12_FAIL: public.is_member funksiyasi hali mavjud';
  end if;

  -- 4) Barcha public jadvallarda anon va authenticated uchun SELECT yo'q
  foreach v_table in array array[
    'workspaces',
    'workspace_members',
    'products',
    'funnels',
    'funnel_offers',
    'customers',
    'orders',
    'order_events',
    'payments',
    'integrations',
    'webhook_logs',
    'outbox',
    'capi_events',
    'visits',
    'rate_limits',
    'telegram_updates',
    'admin_audit_log'
  ]
  loop
    if has_table_privilege('anon', format('public.%I', v_table), 'SELECT') then
      raise exception 'SMOKE_M12_FAIL: anon % jadvalini SELECT qila oladi', v_table;
    end if;
    if has_table_privilege('authenticated', format('public.%I', v_table), 'SELECT') then
      raise exception 'SMOKE_M12_FAIL: authenticated % jadvalini SELECT qila oladi', v_table;
    end if;
  end loop;

  -- 5) Sequence'larda anon va authenticated uchun USAGE yo'q
  if has_sequence_privilege('anon', 'public.order_number_seq', 'usage') then
    raise exception 'SMOKE_M12_FAIL: anon public.order_number_seq dan foydalana oladi';
  end if;
  if has_sequence_privilege('authenticated', 'public.order_number_seq', 'usage') then
    raise exception 'SMOKE_M12_FAIL: authenticated public.order_number_seq dan foydalana oladi';
  end if;
end $$;
