-- Tiempo de retiro (Fase 1, 18-dic-2026).
-- Algunos medicamentos (ivermectina, antibióticos, algunos baños) traen en la etiqueta cuántos días hay que esperar antes
-- de vender el animal para carne. La finca nunca debe vender un animal que todavía está en esos días.
--   medicamentos: los días de retiro de cada producto, como los dijo la finca (se preguntan una vez y quedan).
--   tratamientos.retiro_dias: los días de ese producto al anotarlo; libre_desde = fecha + retiro_dias (sin dato: null).
--   ventas_lotes.retiro_forzado: el motivo con que el dueño vendió animales en retiro (solo él; queda en la auditoría).

create table medicamentos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  nombre text not null check (length(nombre) between 1 and 80),
  -- El nombre sin tildes, en minúsculas y con espacios simples: "Ivermectina" e "ivermectina " son el mismo producto.
  clave text not null check (length(clave) between 1 and 80),
  retiro_dias int not null check (retiro_dias between 0 and 365),
  unique (empresa_id, id),
  unique (empresa_id, clave)
);

select preparar_tabla('medicamentos');
-- Los días de retiro no son plata: los ven todos. Los anotan el dueño y el administrador.
select politicas('medicamentos', 'es_miembro', 'administra');

alter table tratamientos add column retiro_dias int check (retiro_dias between 0 and 365);
-- Desde este día el animal ya se puede vender (ese mismo día cuenta como libre).
alter table tratamientos add column libre_desde date generated always as (fecha + retiro_dias) stored;
create index tratamientos_libre on tratamientos (empresa_id, animal_id, libre_desde);

alter table ventas_lotes add column retiro_forzado text check (length(retiro_forzado) between 5 and 300);

-- Solo el dueño vende animales en retiro: aunque alguien escriba directo en la base, el motivo solo lo pone él.
-- Las tareas del sistema (sin rol de usuario) no pasan por aquí: no ponen ni cambian ese motivo.
create function ventas_lotes_retiro() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.retiro_forzado is not distinct from old.retiro_forzado then
    return new;
  end if;
  if new.retiro_forzado is not null and current_user = 'authenticated' and not es_dueno(new.empresa_id) then
    raise exception 'Solo el dueño puede vender animales en retiro.';
  end if;
  return new;
end $$;

create trigger ventas_lotes_retiro before insert or update on ventas_lotes
  for each row execute function ventas_lotes_retiro();

-- Adelantar el día en que un animal sale de retiro es como venderlo en retiro: solo lo hace el dueño.
-- Llenar un dato que faltaba o subir los días sí lo hace el administrador. Las tareas del sistema no pasan por aquí.

-- Bajar los días de un producto (retiro_dias nunca es null en medicamentos).
create function medicamentos_retiro_baja() returns trigger
language plpgsql as $$
begin
  if new.retiro_dias < old.retiro_dias and current_user = 'authenticated' and not es_dueno(new.empresa_id) then
    raise exception 'Solo el dueño puede bajar los días de retiro.';
  end if;
  return new;
end $$;

create trigger medicamentos_retiro_baja before update of retiro_dias on medicamentos
  for each row execute function medicamentos_retiro_baja();

-- ¿Este tratamiento todavía detiene la venta? Con días: hasta fecha + días. Sin dato: durante un año.
-- «Hoy» es el de la finca (app.hoy, lo pone el MCP en cada herramienta); si no está, el de Costa Rica.
create function tratamiento_retiene(fecha date, retiro_dias int) returns boolean
language sql stable as $$
  select coalesce(fecha + retiro_dias, fecha + 365)
    > coalesce(nullif(current_setting('app.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date)
$$;

-- En un tratamiento que todavía detiene la venta: no se borra, no se pasa a otro animal, no pierde el dato de retiro (null)
-- y su día libre no se adelanta (por días, por fecha o por cambiarle el producto). Lo que ya salió de retiro es historia y se corrige libre.
create function tratamientos_retiro_dueno() returns trigger
language plpgsql as $$
begin
  if current_user <> 'authenticated' or es_dueno(old.empresa_id) or not tratamiento_retiene(old.fecha, old.retiro_dias) then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Solo el dueño puede borrar un tratamiento que tiene al animal en retiro.';
  end if;
  if new.animal_id is distinct from old.animal_id or new.empresa_id is distinct from old.empresa_id
     or (old.retiro_dias is not null and (new.retiro_dias is null or new.fecha + new.retiro_dias < old.fecha + old.retiro_dias))
     or (old.retiro_dias is null and new.fecha < old.fecha) then
    raise exception 'Solo el dueño puede adelantar el día en que un animal sale de retiro.';
  end if;
  return new;
end $$;

create trigger tratamientos_retiro_dueno before update or delete on tratamientos
  for each row execute function tratamientos_retiro_dueno();
