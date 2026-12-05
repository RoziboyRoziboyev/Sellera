-- M0: Vault yordamchi funksiyalari. Faqat service_role chaqira oladi.
-- Sir qiymatlari jadvallarda saqlanmaydi, faqat vault.secrets(id) — integrations.secret_id.

create or replace function public.app_create_secret(p_secret text, p_name text default null)
returns uuid
language plpgsql
security definer
set search_path = public, vault
as $$
begin
  return vault.create_secret(p_secret, p_name);
end;
$$;

create or replace function public.app_read_secret(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public, vault
as $$
  select decrypted_secret from vault.decrypted_secrets where id = p_id;
$$;

create or replace function public.app_update_secret(p_id uuid, p_secret text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
begin
  perform vault.update_secret(p_id, p_secret);
end;
$$;

revoke all on function public.app_create_secret(text, text) from public, anon, authenticated;
revoke all on function public.app_read_secret(uuid) from public, anon, authenticated;
revoke all on function public.app_update_secret(uuid, text) from public, anon, authenticated;

grant execute on function public.app_create_secret(text, text) to service_role;
grant execute on function public.app_read_secret(uuid) to service_role;
grant execute on function public.app_update_secret(uuid, text) to service_role;
