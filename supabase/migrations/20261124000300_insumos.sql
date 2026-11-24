-- Insumos (pacas, coquito, concentrado, miel...), receta del mixer y mezclas diarias del estabulado.

create table insumos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  nombre text not null,
  unidad text not null check (unidad in ('paca', 'kg', 'saco', 'litro', 'unidad')),
  aviso_dias int not null default 7,
  unique (empresa_id, id),
  unique (empresa_id, nombre)
);

create table recetas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  vigente_desde date not null,
  nota text,
  unique (empresa_id, id),
  unique (empresa_id, vigente_desde)
);

create table receta_lineas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  receta_id uuid not null,
  insumo_id uuid not null,
  cantidad_diaria numeric(12, 2) not null check (cantidad_diaria > 0),
  unique (empresa_id, id),
  foreign key (empresa_id, receta_id) references recetas (empresa_id, id) on delete cascade,
  foreign key (empresa_id, insumo_id) references insumos (empresa_id, id)
);

-- Una mezcla por día. `sin_costo`: nombres de los insumos que no tenían costo al aplicarla
-- (el costo de ese día quedó incompleto). No lleva montos: lo puede leer el peón.
create table mezclas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  receta_id uuid,
  cabezas int not null,
  sin_costo text[] not null default '{}',
  unique (empresa_id, id),
  unique (empresa_id, fecha),
  foreign key (empresa_id, receta_id) references recetas (empresa_id, id)
);

create table insumo_movimientos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  insumo_id uuid not null,
  fecha date not null,
  tipo text not null check (tipo in ('entrada', 'salida', 'ajuste')),
  cantidad numeric(12, 2) not null,
  zona_id uuid,
  mezcla_id uuid,
  nota text,
  check (tipo = 'ajuste' or cantidad > 0),
  unique (empresa_id, id),
  foreign key (empresa_id, insumo_id) references insumos (empresa_id, id) on delete cascade,
  foreign key (empresa_id, zona_id) references zonas (empresa_id, id),
  foreign key (empresa_id, mezcla_id) references mezclas (empresa_id, id) on delete cascade
);
create index insumo_movimientos_insumo_fecha on insumo_movimientos (empresa_id, insumo_id, fecha);

-- Dinero: lo que costó cada entrada.
create table insumo_compras (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  movimiento_id uuid not null unique,
  costo_unitario numeric(12, 2) not null,
  proveedor text,
  numero_factura text,
  unique (empresa_id, id),
  foreign key (empresa_id, movimiento_id) references insumo_movimientos (empresa_id, id) on delete cascade
);

select preparar_tabla(t) from unnest(array[
  'insumos', 'recetas', 'receta_lineas', 'mezclas', 'insumo_movimientos', 'insumo_compras']) as t;

select politicas('insumos', 'es_miembro', 'administra');
select politicas('recetas', 'es_miembro', 'administra');
select politicas('receta_lineas', 'es_miembro', 'administra');
select politicas('mezclas', 'es_miembro', 'administra');
-- El peón agrega salidas sueltas y conteos (ajustes). Entradas, salidas de una mezcla, correcciones y borrados
-- son del dueño o el administrador: una entrada lleva su costo y borrarla borraría la compra.
select politicas('insumo_movimientos', 'es_miembro', 'administra');
drop policy insumo_movimientos_agregar on insumo_movimientos;
create policy insumo_movimientos_agregar on insumo_movimientos for insert to authenticated
  with check (administra(empresa_id) or (opera(empresa_id) and tipo in ('salida', 'ajuste') and mezcla_id is null));
select politicas('insumo_compras', 've_dinero', 'administra');
