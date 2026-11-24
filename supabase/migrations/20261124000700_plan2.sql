-- Plan 2: notificaciones (recordatorios), consumo de IA y la conversación en la huella.

-- 1. La huella guarda también de qué conversación salió cada cambio.
alter table auditoria add column conversacion text;

create or replace function auditar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  fila jsonb := to_jsonb(coalesce(new, old));
begin
  insert into auditoria (empresa_id, tabla, registro_id, accion, antes, despues, usuario_id, canal, conversacion)
  values (
    (fila ->> 'empresa_id')::uuid,
    tg_table_name,
    (fila ->> 'id')::uuid,
    tg_op,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    auth.uid(),
    coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
    nullif(current_setting('app.conversacion', true), '')
  );
  return coalesce(new, old);
end $$;

-- 2. Notificaciones: recordatorios y avisos para cada persona. Las escribe el sistema (tareas programadas);
--    cada quien lee las suyas y solo puede marcarlas como leídas. `clave` evita repetir el mismo aviso.
create table notificaciones (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  usuario_id uuid not null,
  tipo text not null,
  clave text not null,
  texto text not null,
  dinero boolean not null default false,
  creado_en timestamptz not null default now(),
  leida_en timestamptz,
  unique (usuario_id, clave)
);
create index notificaciones_usuario on notificaciones (usuario_id, empresa_id, creado_en desc);

alter table notificaciones enable row level security;
create policy notificaciones_ver on notificaciones for select to authenticated
  using (usuario_id = auth.uid() and empresa_id in (select ids_es_miembro()));
create policy notificaciones_leer on notificaciones for update to authenticated
  using (usuario_id = auth.uid() and empresa_id in (select ids_es_miembro()))
  with check (usuario_id = auth.uid() and empresa_id in (select ids_es_miembro()));
revoke all on notificaciones from anon, authenticated;
grant select on notificaciones to authenticated;
grant update (leida_en) on notificaciones to authenticated;

-- 3. Consumo de IA por finca (base del medidor, el tope y el cobro futuro). Lo escribe el sistema; lo lee el dueño.
create table consumo_ia (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  usuario_id uuid,
  sesion_id text,
  modelo text not null,
  tokens_entrada int not null default 0,
  tokens_salida int not null default 0,
  tokens_cache_lectura int not null default 0,
  tokens_cache_escritura int not null default 0,
  costo_usd numeric(12, 6) not null,
  clave text not null unique,
  creado_en timestamptz not null default now()
);
create index consumo_ia_empresa on consumo_ia (empresa_id, creado_en);

alter table consumo_ia enable row level security;
create policy consumo_ia_ver on consumo_ia for select to authenticated using (empresa_id in (select ids_dueno()));
revoke all on consumo_ia from anon, authenticated;
grant select on consumo_ia to authenticated;
