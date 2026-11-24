-- Ajustes de la revisión del plan 1.

-- 1. Un día anulado a propósito ("ese día no se dio") queda marcado para que ni aplicar ni recalcular lo rehagan.
--    Los días revisados sin animales quedan con 0 cabezas y anulada = false.
alter table mezclas add column anulada boolean not null default false;
update mezclas set anulada = true where cabezas = 0;

-- 2. El tope de IA (dólares) solo lo ve el dueño: nadie lee esa columna directo; el dueño la pide con tope_ia().
revoke select on empresas from authenticated;
grant select (id, nombre, region, canton, lat, lon, perfil, creado_en) on empresas to authenticated;

create function tope_ia(e uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when es_dueno(e) then (select tope_ia_usd from empresas where id = e) end
$$;
revoke all on function tope_ia(uuid) from public, anon;
grant execute on function tope_ia(uuid) to authenticated;

-- 3. Políticas que se evalúan una vez por consulta y no fila por fila: "empresa_id in (select ids_<puesto>())".
create function ids_es_miembro() returns setof uuid
language sql stable security definer set search_path = public as $$
  select empresa_id from miembros where usuario_id = auth.uid()
$$;
create function ids_ve_dinero() returns setof uuid
language sql stable security definer set search_path = public as $$
  select empresa_id from miembros where usuario_id = auth.uid() and rol in ('dueno', 'administrador', 'contador')
$$;
create function ids_administra() returns setof uuid
language sql stable security definer set search_path = public as $$
  select empresa_id from miembros where usuario_id = auth.uid() and rol in ('dueno', 'administrador')
$$;
create function ids_opera() returns setof uuid
language sql stable security definer set search_path = public as $$
  select empresa_id from miembros where usuario_id = auth.uid() and rol in ('dueno', 'administrador', 'peon')
$$;
create function ids_dueno() returns setof uuid
language sql stable security definer set search_path = public as $$
  select empresa_id from miembros where usuario_id = auth.uid() and rol = 'dueno'
$$;
revoke all on function ids_es_miembro(), ids_ve_dinero(), ids_administra(), ids_opera(), ids_dueno() from public, anon;
grant execute on function ids_es_miembro(), ids_ve_dinero(), ids_administra(), ids_opera(), ids_dueno() to authenticated;

create or replace function politicas(t text, ver text, escribir text, editar text default null, agregar text default null) returns void
language plpgsql as $$
begin
  execute format('drop policy if exists %I on %I', t || '_ver', t);
  execute format('drop policy if exists %I on %I', t || '_agregar', t);
  execute format('drop policy if exists %I on %I', t || '_editar', t);
  execute format('drop policy if exists %I on %I', t || '_borrar', t);
  execute format('create policy %I on %I for select to authenticated using (empresa_id in (select ids_%s()))', t || '_ver', t, ver);
  execute format('create policy %I on %I for insert to authenticated with check (empresa_id in (select ids_%s()))',
    t || '_agregar', t, coalesce(agregar, escribir));
  execute format('create policy %I on %I for update to authenticated using (empresa_id in (select ids_%s())) with check (empresa_id in (select ids_%s()))',
    t || '_editar', t, coalesce(editar, escribir), coalesce(editar, escribir));
  execute format('create policy %I on %I for delete to authenticated using (empresa_id in (select ids_%s()))', t || '_borrar', t, escribir);
end $$;

select politicas('zonas', 'es_miembro', 'administra');
select politicas('compras', 'es_miembro', 'administra');
select politicas('animales', 'es_miembro', 'administra', editar => 'opera');
select politicas('compra_lineas', 've_dinero', 'administra');
select politicas(t, 'es_miembro', 'administra', agregar => 'opera') from unnest(array['movimientos', 'pesajes', 'pesaje_lineas', 'defunciones']) as t;
select politicas(t, 'es_miembro', 'administra') from unnest(array['insumos', 'recetas', 'receta_lineas', 'mezclas', 'insumo_movimientos']) as t;
select politicas(t, 've_dinero', 'administra') from unnest(array[
  'insumo_compras', 'gastos', 'costos_animal', 'precios_mercado', 'referencias_precio', 'ventas_lotes', 'ventas']) as t;

drop policy insumo_movimientos_agregar on insumo_movimientos;
create policy insumo_movimientos_agregar on insumo_movimientos for insert to authenticated
  with check (empresa_id in (select ids_administra())
    or (empresa_id in (select ids_opera()) and tipo in ('salida', 'ajuste') and mezcla_id is null));

drop policy auditoria_ver on auditoria;
create policy auditoria_ver on auditoria for select to authenticated using (empresa_id in (select ids_dueno()));

-- 4. El costo diario por animal es un dato derivado (se rehace solo): no se audita fila por fila.
drop trigger costos_animal_auditar on costos_animal;
