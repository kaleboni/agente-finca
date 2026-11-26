-- Decisión de Kalid (2026-11-26): el peón solo mira. Anotar en la finca (pesas, movimientos, muertes, salidas y
-- conteos de insumos) queda para el dueño y el administrador, también en la base (no solo en el agente).
create or replace function opera(e uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol(e) in ('dueno', 'administrador'), false)
$$;

create or replace function ids_opera() returns setof uuid
language sql stable security definer set search_path = public as $$
  select empresa_id from miembros where usuario_id = auth.uid() and rol in ('dueno', 'administrador')
$$;
