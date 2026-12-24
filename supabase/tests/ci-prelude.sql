-- Faqat CI va lokal sinov uchun: oddiy Postgres'da Supabase'ga xos obyektlarni yaratadi.
-- Haqiqiy Supabase loyihasida bu fayl ISHLATILMAYDI (u yerda hammasi bor).

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists auth;
create table if not exists auth.users (id uuid primary key default gen_random_uuid());
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create schema if not exists vault;
create table if not exists vault.secrets (
  id uuid primary key default gen_random_uuid(),
  name text,
  secret text not null
);
create or replace view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
create or replace function vault.create_secret(new_secret text, new_name text default null)
returns uuid language sql as $$
  insert into vault.secrets (secret, name) values (new_secret, new_name) returning id
$$;
create or replace function vault.update_secret(secret_id uuid, new_secret text)
returns void language sql as $$
  update vault.secrets set secret = new_secret where id = secret_id
$$;

-- Supabase yangi obyektlarga anon/authenticated huquqini o'zi beradi. Buni takrorlamasak,
-- "revoke ... from public" ning yetmasligini CI ko'rmaydi (0008 da shunday bo'lgan, M35).
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
