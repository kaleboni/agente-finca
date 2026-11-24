-- Dinero: gastos, costos por animal, precios de mercado, referencias de precio y ventas.
-- Todas: las leen dueño, administrador y contador (ve_dinero); escriben dueño y administrador (administra).

create table gastos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  categoria text not null check (categoria in ('paca', 'alimento', 'empleado', 'veterinario', 'combustible', 'mantenimiento', 'otro')),
  descripcion text,
  monto numeric(14, 2) not null check (monto > 0),
  asignacion text not null check (asignacion in ('general', 'zona', 'animales')),
  zona_id uuid,
  documento_id uuid,
  unique (empresa_id, id),
  foreign key (empresa_id, zona_id) references zonas (empresa_id, id)
);
create index gastos_fecha on gastos (empresa_id, fecha);

-- Lo que le toca a cada animal: su parte de un gasto o del alimento del estabulado.
create table costos_animal (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  animal_id uuid not null,
  fecha date not null,
  concepto text not null check (concepto in ('gasto', 'alimento_estabulado')),
  monto numeric(14, 2) not null,
  gasto_id uuid,
  mezcla_id uuid,
  unique (empresa_id, id),
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade,
  foreign key (empresa_id, gasto_id) references gastos (empresa_id, id) on delete cascade,
  foreign key (empresa_id, mezcla_id) references mezclas (empresa_id, id) on delete cascade
);
create index costos_animal_animal on costos_animal (empresa_id, animal_id);

create table precios_mercado (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  alcance text not null check (alcance in ('animal', 'tipo', 'global')),
  animal_id uuid,
  tipo text,
  precio_kg numeric(12, 2) not null check (precio_kg > 0),
  check (alcance <> 'animal' or animal_id is not null),
  check (alcance <> 'tipo' or tipo is not null),
  unique (empresa_id, id),
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade
);

create table referencias_precio (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  fuente text not null check (fuente in ('subasta', 'planta')),
  lugar text,
  tipo text,
  base text not null check (base in ('en_pie', 'canal')),
  precio_kg numeric(12, 2) not null check (precio_kg > 0),
  unique (empresa_id, id)
);

create table ventas_lotes (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  subasta text,
  comision_pct numeric(5, 2),
  adelanto numeric(14, 2) not null default 0,
  n_liquidacion text,
  camionero text,
  estado text not null default 'en_subasta' check (estado in ('en_subasta', 'liquidado')),
  unique (empresa_id, id)
);

create table ventas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  lote_id uuid not null,
  animal_id uuid not null unique,
  id_venta text,
  peso_venta_kg numeric(8, 2),
  precio_kg numeric(12, 2),
  flete numeric(14, 2) not null default 0,
  obs text,
  unique (empresa_id, id),
  foreign key (empresa_id, lote_id) references ventas_lotes (empresa_id, id) on delete cascade,
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade
);

select preparar_tabla(t) from unnest(array[
  'gastos', 'costos_animal', 'precios_mercado', 'referencias_precio', 'ventas_lotes', 'ventas']) as t;

select politicas(t, 've_dinero', 'administra') from unnest(array[
  'gastos', 'costos_animal', 'precios_mercado', 'referencias_precio', 'ventas_lotes', 'ventas']) as t;
