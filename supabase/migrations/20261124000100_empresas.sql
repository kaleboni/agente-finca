-- Empresas (fincas), sus miembros con puesto, funciones de puesto y auditoría.

create table empresas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  region text not null check (region in ('pacifico_norte', 'pacifico_central', 'pacifico_sur', 'valle_central', 'zona_norte', 'caribe')),
  canton text,
  lat numeric,
  lon numeric,
  perfil text not null default '',
  tope_ia_usd numeric(10, 2),
  creado_en timestamptz not null default now()
);

create table miembros (
  empresa_id uuid not null references empresas on delete cascade,
  usuario_id uuid not null,
  rol text not null check (rol in ('dueno', 'administrador', 'contador', 'peon')),
  telefono text,
  creado_en timestamptz not null default now(),
  primary key (empresa_id, usuario_id)
);
create index miembros_usuario on miembros (usuario_id);

-- Funciones de puesto: leen miembros sin pasar por RLS (security definer).
create function mi_rol(e uuid) returns text
language sql stable security definer set search_path = public as $$
  select rol from miembros where empresa_id = e and usuario_id = auth.uid()
$$;

create function es_miembro(e uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select mi_rol(e) is not null
$$;

create function ve_dinero(e uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol(e) in ('dueno', 'administrador', 'contador'), false)
$$;

create function administra(e uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol(e) in ('dueno', 'administrador'), false)
$$;

create function opera(e uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol(e) in ('dueno', 'administrador', 'peon'), false)
$$;

create function es_dueno(e uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol(e) = 'dueno', false)
$$;

alter table empresas enable row level security;
alter table miembros enable row level security;

create policy empresas_ver on empresas for select to authenticated using (es_miembro(id));
create policy empresas_editar on empresas for update to authenticated using (es_dueno(id)) with check (es_dueno(id));
-- Sin política de insert ni delete: las empresas se dan de alta con service_role.

create policy miembros_ver on miembros for select to authenticated using (es_miembro(empresa_id));
create policy miembros_agregar on miembros for insert to authenticated with check (es_dueno(empresa_id));
create policy miembros_editar on miembros for update to authenticated using (es_dueno(empresa_id)) with check (es_dueno(empresa_id));
create policy miembros_quitar on miembros for delete to authenticated using (es_dueno(empresa_id));

revoke all on empresas, miembros from anon, authenticated;
grant select on empresas to authenticated;
-- El dueño edita los datos de su finca; el tope de IA lo fija la plataforma (service_role).
grant update (nombre, region, canton, lat, lon, perfil) on empresas to authenticated;
grant select, insert, update, delete on miembros to authenticated;

-- Auditoría: quién cambió qué, cuándo y por qué canal. Solo la lee el dueño; nadie la escribe a mano.
create table auditoria (
  id bigserial primary key,
  empresa_id uuid references empresas on delete cascade,
  tabla text not null,
  registro_id uuid,
  accion text not null,
  antes jsonb,
  despues jsonb,
  usuario_id uuid,
  canal text,
  en timestamptz not null default now()
);
create index auditoria_empresa_en on auditoria (empresa_id, en desc);

alter table auditoria enable row level security;
create policy auditoria_ver on auditoria for select to authenticated using (es_dueno(empresa_id));
revoke all on auditoria from anon, authenticated;
grant select on auditoria to authenticated;

create function auditar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  fila jsonb := to_jsonb(coalesce(new, old));
begin
  insert into auditoria (empresa_id, tabla, registro_id, accion, antes, despues, usuario_id, canal)
  values (
    (fila ->> 'empresa_id')::uuid,
    tg_table_name,
    (fila ->> 'id')::uuid,
    tg_op,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    auth.uid(),
    coalesce(nullif(current_setting('app.canal', true), ''), 'sistema')
  );
  return coalesce(new, old);
end $$;
