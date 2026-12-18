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

-- Bajar los días de retiro (de un producto o de un tratamiento) adelanta el día en que se puede vender:
-- como vender en retiro, solo lo hace el dueño. Llenar un dato que faltaba o subir los días sí lo hace el administrador.
create function retiro_baja_solo_dueno() returns trigger
language plpgsql as $$
begin
  if new.retiro_dias < old.retiro_dias and current_user = 'authenticated' and not es_dueno(new.empresa_id) then
    raise exception 'Solo el dueño puede bajar los días de retiro.';
  end if;
  return new;
end $$;

create trigger medicamentos_retiro_baja before update of retiro_dias on medicamentos
  for each row execute function retiro_baja_solo_dueno();
create trigger tratamientos_retiro_baja before update of retiro_dias on tratamientos
  for each row execute function retiro_baja_solo_dueno();
