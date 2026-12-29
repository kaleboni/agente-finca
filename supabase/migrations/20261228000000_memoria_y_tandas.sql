-- La memoria de las conversaciones, las tandas del mixer y las versiones de la dieta.
--
-- 1. El 26-dic-2026 una conversación se cayó (la cuenta de IA se quedó sin saldo) y su texto se perdió: el servidor de
--    eve borra una conversación privada apenas termina. Ahora cada mensaje queda aquí, en la base de la finca.
-- 2. La mezcla se prepara por tanda (de una vez para 2 o 3 días), no cada mañana: la tanda descuenta de bodega ese día.
-- 3. Cambiar la dieta el mismo día borraba la anterior: ahora queda en `versiones`.

alter table sesiones_agente
  add column titulo text check (length(titulo) <= 200),
  add column actualizada_en timestamptz not null default now(),
  -- La conversación que esta siguió (porque la otra se cerró).
  add column continua_de text references sesiones_agente (sesion_id) on delete set null check (continua_de <> sesion_id),
  -- Si al hablar podía ver plata o planilla: a quien después le cambian el puesto ya no se le muestra esa conversación.
  add column vio_dinero boolean not null default false,
  add column vio_planilla boolean not null default false;
update sesiones_agente set actualizada_en = creado_en;
create index sesiones_agente_de_quien on sesiones_agente (usuario_id, empresa_id, actualizada_en desc);

-- persona: lo que escribió; agente: lo que contestó; registro: lo que de verdad se guardó en la finca (lo dice la herramienta).
create table conversacion_mensajes (
  id bigint generated always as identity primary key,
  sesion_id text not null references sesiones_agente (sesion_id) on delete cascade,
  clave text not null check (length(clave) between 1 and 300),
  rol text not null check (rol in ('persona', 'agente', 'registro')),
  texto text not null check (length(texto) between 1 and 20000),
  creado_en timestamptz not null default clock_timestamp(),
  unique (sesion_id, clave)
);

-- Igual que sesiones_agente: solo el servidor la lee y la escribe, y siempre filtrando por la persona y la finca.
alter table conversacion_mensajes enable row level security;
revoke all on conversacion_mensajes from anon, authenticated;

create table tandas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  -- Para cuántos días alcanza, contando el día en que se hizo.
  dias int not null check (dias between 1 and 31),
  cabezas int check (cabezas > 0),
  -- Mezcla ya hecha que había sobrado y se usó en esos días.
  sobrante_kg numeric(12, 2) check (sobrante_kg >= 0),
  nota text check (length(nota) <= 500),
  unique (empresa_id, id)
);
create index tandas_fecha on tandas (empresa_id, fecha);
select preparar_tabla('tandas');
select politicas('tandas', 'es_miembro', 'administra');

alter table insumo_movimientos
  add column tanda_id uuid,
  add constraint insumo_movimientos_tanda foreign key (empresa_id, tanda_id) references tandas (empresa_id, id) on delete cascade,
  add constraint insumo_movimientos_un_origen check (mezcla_id is null or tanda_id is null);
create index insumo_movimientos_tanda_id on insumo_movimientos (tanda_id) where tanda_id is not null;

alter table recetas add column versiones jsonb not null default '[]';
