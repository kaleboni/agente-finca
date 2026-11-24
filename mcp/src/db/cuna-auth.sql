-- Cuña de pruebas: imita lo que Supabase ya trae (esquema auth, auth.uid() y los roles).
-- Las migraciones de supabase/migrations NO crean nada de esto.
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end $$;

-- Igual que Supabase: un valor vacío (tras terminar un set_config local) cuenta como nulo.
create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub', '')::uuid
$$;

grant usage on schema auth, public to authenticated, anon, service_role;
grant execute on function auth.uid() to authenticated, anon, service_role;
