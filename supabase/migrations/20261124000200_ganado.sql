-- Ganado: zonas, compras, animales, movimientos, pesas y muertes.

-- Ayudantes para las tablas de negocio (los usan también las migraciones siguientes).
-- RLS, permisos explícitos y el disparador de auditoría.
create function preparar_tabla(t text) returns void
language plpgsql as $$
begin
  execute format('alter table %I enable row level security', t);
  execute format('revoke all on %I from anon, authenticated', t);
  execute format('grant select, insert, update, delete on %I to authenticated', t);
  execute format('create trigger %I after insert or update or delete on %I for each row execute function auditar()',
    t || '_auditar', t);
end $$;

-- Políticas por puesto: `ver` decide quién lee; `escribir` quién agrega, edita y borra;
-- `editar` (opcional) reemplaza a `escribir` solo para editar.
create function politicas(t text, ver text, escribir text, editar text default null) returns void
language plpgsql as $$
begin
  execute format('create policy %I on %I for select to authenticated using (%s(empresa_id))', t || '_ver', t, ver);
  execute format('create policy %I on %I for insert to authenticated with check (%s(empresa_id))', t || '_agregar', t, escribir);
  execute format('create policy %I on %I for update to authenticated using (%s(empresa_id)) with check (%s(empresa_id))',
    t || '_editar', t, coalesce(editar, escribir), coalesce(editar, escribir));
  execute format('create policy %I on %I for delete to authenticated using (%s(empresa_id))', t || '_borrar', t, escribir);
end $$;

revoke all on function preparar_tabla(text), politicas(text, text, text, text) from public, anon, authenticated;

-- Columnas comunes de toda tabla de negocio:
--   id, empresa_id, creado_por, creado_en (clock_timestamp para ordenar lo hecho en una misma transacción),
--   canal, y unique (empresa_id, id) para que las llaves foráneas no crucen de una finca a otra.

create table zonas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  nombre text not null,
  tipo text not null check (tipo in ('potrero', 'corral', 'estabulado', 'otro')),
  hectareas numeric(8, 2),
  pasto text,
  descanso_lluviosa_dias int not null default 30,
  descanso_seca_dias int not null default 45,
  ocupacion_max_dias int,
  geometria jsonb,
  activa boolean not null default true,
  unique (empresa_id, id),
  unique (empresa_id, nombre)
);

create table compras (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  subasta text,
  numero_factura text,
  camionero text,
  documento_id uuid,
  obs text,
  unique (empresa_id, id)
);

create table animales (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  arete text not null default '',
  tipo text not null,
  sexo text,
  raza text,
  color text,
  compra_id uuid,
  fecha_ingreso date not null,
  peso_ingreso_kg numeric(8, 2) not null,
  subasta_origen text,
  cd boolean,
  iv boolean,
  estado text not null default 'en_finca' check (estado in ('en_finca', 'vendido', 'muerto')),
  obs text,
  unique (empresa_id, id),
  foreign key (empresa_id, compra_id) references compras (empresa_id, id) on delete set null (compra_id)
);
create unique index animales_arete_en_finca on animales (empresa_id, arete) where estado = 'en_finca' and arete <> '';

-- Dinero: lo que costó cada animal.
create table compra_lineas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  animal_id uuid not null unique,
  precio_kg numeric(12, 2) not null,
  monto numeric(14, 2) not null,
  flete numeric(14, 2) not null default 0,
  total_compra numeric(14, 2) not null,
  unique (empresa_id, id),
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade
);

create table movimientos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  animal_id uuid not null,
  fecha date not null,
  zona_origen_id uuid,
  zona_destino_id uuid,
  motivo text not null check (motivo in ('ingreso', 'traslado', 'venta', 'muerte')),
  unique (empresa_id, id),
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade,
  foreign key (empresa_id, zona_origen_id) references zonas (empresa_id, id),
  foreign key (empresa_id, zona_destino_id) references zonas (empresa_id, id)
);
create index movimientos_animal_fecha on movimientos (empresa_id, animal_id, fecha);

create table pesajes (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  zona_id uuid,
  nota text,
  unique (empresa_id, id),
  foreign key (empresa_id, zona_id) references zonas (empresa_id, id)
);

create table pesaje_lineas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  pesaje_id uuid not null,
  animal_id uuid not null,
  peso_kg numeric(8, 2) not null check (peso_kg > 0),
  unique (empresa_id, id),
  unique (pesaje_id, animal_id),
  foreign key (empresa_id, pesaje_id) references pesajes (empresa_id, id) on delete cascade,
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade
);
create index pesaje_lineas_animal on pesaje_lineas (empresa_id, animal_id);

create table defunciones (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  animal_id uuid not null unique,
  fecha date not null,
  lugar text,
  motivo text,
  obs text,
  unique (empresa_id, id),
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade
);

select preparar_tabla(t) from unnest(array[
  'zonas', 'compras', 'animales', 'compra_lineas', 'movimientos', 'pesajes', 'pesaje_lineas', 'defunciones']) as t;

select politicas('zonas', 'es_miembro', 'administra');
select politicas('compras', 'es_miembro', 'administra');
select politicas('animales', 'es_miembro', 'administra', editar => 'opera');
select politicas('compra_lineas', 've_dinero', 'administra');
select politicas('movimientos', 'es_miembro', 'opera');
select politicas('pesajes', 'es_miembro', 'opera');
select politicas('pesaje_lineas', 'es_miembro', 'opera');
select politicas('defunciones', 'es_miembro', 'opera');
