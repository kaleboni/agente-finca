-- Tiempo de retiro: lo que encontró la revisión de QA (19-dic-2026).
-- Antes, la base solo frenaba quién ponía el motivo de un lote forzado. Ahora también frena, aunque alguien escriba directo
-- en la base (con su propio token) o use editar_registro / eliminar_registro:
--   1. Vender (insertar en ventas) un animal en retiro, salvo en un lote del dueño con motivo.
--   2. Correr la fecha de un lote para que la venta caiga dentro del retiro.
--   3. Cambiarle el arete o borrar un animal que está en retiro (así no se esquiva intercambiando aretes ni recomprándolo).
--   4. Borrar un producto del catálogo de medicamentos (borrarlo y crearlo con menos días era bajar los días).
--   5. Quitar o cambiar el motivo del dueño en un lote forzado.
-- Como en 20261218000000_retiro.sql, las tareas del sistema (sin rol de usuario) no pasan por aquí, y el dueño sí puede.

-- ¿Algo detiene la venta de este animal el día `dia`? Mismo criterio que el MCP (calculos/retiro.ts): cuentan todos los
-- tratamientos anotados, aunque sean de después de ese día; sin dato de retiro, detiene durante un año. Una venta con
-- fecha lejana se revisa a lo sumo a 7 días de hoy (hoy es el de la finca: app.hoy, o el de Costa Rica).
create function animal_en_retiro(animal uuid, dia date) returns boolean
language sql stable security definer set search_path = public as $$
  with d as (
    select least(dia, coalesce(nullif(current_setting('app.hoy', true), '')::date,
                               (now() at time zone 'America/Costa_Rica')::date) + 7) as dia
  )
  select exists (
    select 1 from tratamientos t, d
     where t.animal_id = animal
       and ((t.retiro_dias is not null and t.fecha + t.retiro_dias > d.dia)
         or (t.retiro_dias is null and t.fecha > d.dia - 365))
  )
$$;

-- 1. Vender un animal en retiro: solo en un lote del dueño que lleve su motivo.
create function ventas_retiro() returns trigger
language plpgsql as $$
declare
  l record;
  arete text;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  select fecha, retiro_forzado into l from ventas_lotes where id = new.lote_id;
  if not found or not animal_en_retiro(new.animal_id, l.fecha) then
    return new;
  end if;
  if es_dueno(new.empresa_id) and l.retiro_forzado is not null then
    return new;
  end if;
  select a.arete into arete from animales a where a.id = new.animal_id;
  raise exception 'El animal % está en tiempo de retiro el %: solo el dueño puede venderlo, con un motivo.',
    coalesce(nullif(arete, ''), 'sin arete'), to_char(least(l.fecha, coalesce(nullif(current_setting('app.hoy', true), '')::date,
      (now() at time zone 'America/Costa_Rica')::date) + 7), 'DD/MM/YYYY');
end $$;

create trigger ventas_retiro before insert or update of animal_id, lote_id on ventas
  for each row execute function ventas_retiro();

-- 2 y 5. El lote: el motivo solo lo pone, cambia o quita el dueño; y su fecha no se corre para caer dentro del retiro.
create or replace function ventas_lotes_retiro() returns trigger
language plpgsql as $$
declare
  en_retiro text;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if (tg_op = 'INSERT' and new.retiro_forzado is not null)
     or (tg_op = 'UPDATE' and new.retiro_forzado is distinct from old.retiro_forzado) then
    if not es_dueno(new.empresa_id) then
      raise exception 'Solo el dueño puede vender animales en retiro (poner o quitar ese motivo).';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.fecha is distinct from old.fecha
     and not (es_dueno(new.empresa_id) and new.retiro_forzado is not null) then
    select string_agg(coalesce(nullif(a.arete, ''), 'sin arete'), ', ' order by a.arete) into en_retiro
      from ventas v join animales a on a.id = v.animal_id
     where v.lote_id = new.id and animal_en_retiro(v.animal_id, new.fecha);
    if en_retiro is not null then
      raise exception 'Con la fecha % el lote tendría animales en tiempo de retiro (%). Solo el dueño puede venderlos en retiro, con un motivo.',
        to_char(new.fecha, 'DD/MM/YYYY'), en_retiro;
    end if;
  end if;
  return new;
end $$;

-- 3. Un animal en retiro no cambia de arete ni se borra (salvo el dueño).
create function animales_retiro() returns trigger
language plpgsql as $$
begin
  if current_user <> 'authenticated' or es_dueno(old.empresa_id) then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.arete is not distinct from old.arete then
    return new;
  end if;
  if animal_en_retiro(old.id, coalesce(nullif(current_setting('app.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date)) then
    if tg_op = 'DELETE' then
      raise exception 'El animal % está en tiempo de retiro: solo el dueño lo puede borrar.', coalesce(nullif(old.arete, ''), 'sin arete');
    end if;
    raise exception 'El animal % está en tiempo de retiro: solo el dueño le puede cambiar el arete.', coalesce(nullif(old.arete, ''), 'sin arete');
  end if;
  return coalesce(new, old);
end $$;

create trigger animales_retiro before update of arete or delete on animales
  for each row execute function animales_retiro();

-- 4. Borrar un producto del catálogo: solo el dueño (borrarlo y volverlo a crear con menos días era bajarle los días).
create function medicamentos_borrar() returns trigger
language plpgsql as $$
begin
  if current_user = 'authenticated' and not es_dueno(old.empresa_id) then
    raise exception 'Solo el dueño puede borrar un producto del catálogo de medicamentos.';
  end if;
  return old;
end $$;

create trigger medicamentos_borrar before delete on medicamentos
  for each row execute function medicamentos_borrar();
