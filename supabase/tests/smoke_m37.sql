-- M37: operator roli va tarif chegarasi
\set ON_ERROR_STOP on
begin;
do $$
declare
  v_ws uuid := gen_random_uuid();
  v_u uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  i int;
  v_failed boolean := false;
begin
  if has_function_privilege('anon', 'public.guard_members_operator_limit()', 'EXECUTE') then
    raise exception 'M37: trigger funksiyasi ochiq';
  end if;
  for i in 1..5 loop insert into auth.users (id) values (v_u[i]); end loop;
  insert into public.workspaces (id, name, slug, plan) values (v_ws, 'M37', 'm37-' || substr(v_ws::text, 1, 8), 'start');

  -- Egasi operator hisoblanmaydi; Start da 1 ta operator
  insert into public.workspace_members (workspace_id, user_id, role) values (v_ws, v_u[1], 'owner'), (v_ws, v_u[2], 'operator');
  begin
    insert into public.workspace_members (workspace_id, user_id, role) values (v_ws, v_u[3], 'operator');
  exception when others then
    if sqlerrm <> 'PLAN_LIMIT_OPERATORS' then raise; end if;
    v_failed := true;
  end;
  if not v_failed then raise exception 'M37: Start da ikkinchi operator qo''shildi'; end if;

  -- Limitdagi operatorni tahrirlash (parol belgisi) to'silmaydi
  update public.workspace_members set must_change_password = false where user_id = v_u[2];

  -- Pro da 3 ta
  update public.workspaces set plan = 'pro' where id = v_ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (v_ws, v_u[3], 'operator'), (v_ws, v_u[4], 'operator');
  -- Egasini operatorga aylantirish ham chegaradan o'tmaydi
  v_failed := false;
  begin
    update public.workspace_members set role = 'operator' where user_id = v_u[1];
  exception when others then v_failed := sqlerrm = 'PLAN_LIMIT_OPERATORS';
  end;
  if not v_failed then raise exception 'M37: Pro da to''rtinchi operator'; end if;

  -- Tarifsiz do'kon cheklovsiz
  update public.workspaces set plan = null where id = v_ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (v_ws, v_u[5], 'operator');
  raise notice 'SMOKE_M37_OK';
end $$;
rollback;
