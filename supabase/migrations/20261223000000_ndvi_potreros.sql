-- Mapa de potreros con índice verde (Fase 7, 21-dic-2026).
--
-- 1. El dibujo de cada zona va en la columna que ya tenía: zonas.geometria (GeoJSON, longitud y latitud WGS84).
--    No se activa PostGIS: con PostGIS cada base de prueba tarda 4 veces más (13,5 s contra 3,6 s) y una finca tiene
--    unas decenas de potreros, así que el código valida el dibujo (que no se cruce, que cierre, que no sea enorme) y
--    calcula el área. Aquí solo se asegura la forma: un polígono de una sola orilla y de tamaño razonable.
--    Si algún día hace falta, PostGIS se puede activar y leer esta misma columna.
alter table zonas add constraint zonas_geometria check (
  geometria is null or (
    jsonb_typeof(geometria) = 'object'
    and geometria ->> 'type' = 'Polygon'
    and jsonb_typeof(geometria -> 'coordinates') = 'array'
    and jsonb_array_length(geometria -> 'coordinates') = 1
    and jsonb_typeof(geometria -> 'coordinates' -> 0) = 'array'
    and jsonb_array_length(geometria -> 'coordinates' -> 0) between 4 and 1001
    and octet_length(geometria::text) <= 60000));

-- 2. El índice verde (NDVI) de cada zona en cada imagen de satélite (Sentinel-2) que la cubrió.
--    Lo escribe solo la tarea programada (sin IA); las personas de la finca lo leen.
--    estado 'ok': se vio al menos la mitad del potrero y ndvi es el promedio de lo que se vio.
--    estado 'sin_dato': nubes o sombras taparon el potrero; NO quiere decir pasto malo, y ndvi va vacío.
--    pct_valido: qué parte del potrero se vio limpia; pixeles: cuántos cuadros de 10 m caen dentro del dibujo.
create table ndvi_zonas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  zona_id uuid not null,
  fecha date not null,
  escena text not null check (length(escena) between 1 and 120),
  ndvi numeric(4, 3) check (ndvi between -1 and 1),
  pct_valido numeric(4, 1) not null check (pct_valido between 0 and 100),
  pixeles integer not null check (pixeles > 0),
  estado text not null check (estado in ('ok', 'sin_dato')),
  constraint ndvi_zonas_valor check ((estado = 'ok') = (ndvi is not null)),
  foreign key (empresa_id, zona_id) references zonas (empresa_id, id) on delete cascade,
  unique (empresa_id, id),
  unique (zona_id, escena)
);
create index ndvi_zonas_zona_fecha on ndvi_zonas (empresa_id, zona_id, fecha desc);

-- Todos los de la finca leen; nadie escribe desde la app ni desde el agente (no hay permiso de insertar, editar ni borrar).
alter table ndvi_zonas enable row level security;
revoke all on ndvi_zonas from anon, authenticated;
grant select on ndvi_zonas to authenticated;
create policy ndvi_zonas_ver on ndvi_zonas for select to authenticated using (empresa_id in (select ids_es_miembro()));

-- Auditoría: como los precios de subasta, las lecturas que escribe la tarea no van a la huella (serían decenas por
-- semana y taparían el historial de cambios de las personas). Lo que se borre sí queda.
create trigger ndvi_zonas_auditar_borrar after delete on ndvi_zonas for each row execute function auditar();

-- 3. Si cambia el dibujo de una zona (o se borra), sus lecturas eran de la forma vieja y ensuciarían su promedio: la
--    base las borra (quedan en la auditoría, a nombre de quien cambió el dibujo) y la próxima corrida vuelve a leer las
--    imágenes de los últimos 45 días con la forma nueva. Lo hace la base para que nadie necesite permiso de borrar
--    lecturas y ningún camino que cambie el dibujo se lo salte. Guardar el mismo dibujo no borra nada.
create function borrar_ndvi_al_redibujar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from ndvi_zonas where empresa_id = new.empresa_id and zona_id = new.id;
  return null;
end $$;
revoke all on function borrar_ndvi_al_redibujar() from public, anon, authenticated;
create trigger zonas_redibujo after update of geometria on zonas for each row
  when (old.geometria is distinct from new.geometria) execute function borrar_ndvi_al_redibujar();
