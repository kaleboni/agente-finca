-- Precios de subasta automáticos (Fase 6, 21-dic-2026).
-- Una tarea semanal (sin IA) trae los precios que publican las subastas y los guarda en referencias_precio, la misma tabla
-- de registrar_referencia_precio. Las referencias anotadas a mano siguen igual (origen 'manual'); las que trae la tarea
-- llevan origen 'automatico' y además:
--   categoria:      sexo y tipo racial como los publica la subasta (macho_cebu, hembra_lechera…);
--   peso_min_kg / peso_max_kg: el rango de peso (0–100, 101–200…);
--   precio_min_kg / precio_max_kg: el más barato y el más caro de ese rango ese día (precio_kg es el promedio).
-- tipo queda vacío en las automáticas: la subasta no habla de "novillo" o "vaca", sino de sexo, raza y kilos.
alter table referencias_precio
  add column origen text not null default 'manual' check (origen in ('manual', 'automatico')),
  add column categoria text check (categoria in (
    'macho_cebu', 'hembra_cebu', 'macho_lechero', 'hembra_lechera', 'macho_europeo', 'hembra_europea', 'macho_bufalo', 'hembra_bufala')),
  add column peso_min_kg integer check (peso_min_kg >= 0),
  add column peso_max_kg integer,
  add column precio_min_kg numeric(12, 2) check (precio_min_kg > 0),
  add column precio_max_kg numeric(12, 2) check (precio_max_kg > 0),
  add constraint referencias_precio_rango check (peso_min_kg is null or peso_max_kg is null or peso_max_kg >= peso_min_kg),
  add constraint referencias_precio_minimo_maximo check (
    (precio_min_kg is null or precio_min_kg <= precio_kg) and (precio_max_kg is null or precio_kg <= precio_max_kg)),
  -- Una automática trae todo lo de la subasta; una manual no trae nada de eso.
  add constraint referencias_precio_automatica check (
    (origen = 'manual' and categoria is null and peso_min_kg is null and peso_max_kg is null and precio_min_kg is null and precio_max_kg is null)
    or (origen = 'automatico' and fuente = 'subasta' and base = 'en_pie' and lugar is not null and categoria is not null
        and peso_min_kg is not null and peso_max_kg is not null and precio_min_kg is not null and precio_max_kg is not null));

-- La misma subasta, día, categoría y rango no se guardan dos veces: correr la tarea de nuevo solo actualiza.
create unique index referencias_precio_subasta on referencias_precio (empresa_id, fecha, lugar, categoria, peso_min_kg, peso_max_kg)
  where origen = 'automatico';
create index referencias_precio_categoria on referencias_precio (empresa_id, categoria, fecha) where origen = 'automatico';

-- Solo la tarea del sistema guarda precios automáticos: una persona (aunque escriba directo en la base con su token)
-- no puede hacer pasar un precio suyo por uno de subasta, ni cambiar el origen de uno que ya está.
create function referencias_precio_origen() returns trigger
language plpgsql as $$
begin
  if current_user = 'authenticated'
     and (new.origen = 'automatico' or (tg_op = 'UPDATE' and old.origen is distinct from new.origen)) then
    raise exception 'Los precios de subasta automáticos los guarda solo la tarea semanal.';
  end if;
  return new;
end $$;

create trigger referencias_precio_origen before insert or update on referencias_precio
  for each row execute function referencias_precio_origen();

-- Los precios automáticos son copia de datos públicos y llegan por cientos cada semana: no van a la auditoría (si no,
-- taparían en historial_cambios lo que anotó la gente). Lo anotado a mano se sigue auditando, y todo borrado también.
-- Una persona no puede guardar ni cambiar uno automático (trigger de arriba), así que no se pierde nada suyo.
drop trigger referencias_precio_auditar on referencias_precio;
create trigger referencias_precio_auditar after insert or update on referencias_precio
  for each row when (new.origen = 'manual') execute function auditar();
create trigger referencias_precio_auditar_borrar after delete on referencias_precio
  for each row execute function auditar();
