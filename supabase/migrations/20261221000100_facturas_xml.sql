-- Facturas electrónicas de Hacienda en XML (Fase 5, 20-dic-2026).
-- La factura entra con sus datos exactos (sin leer una foto): el MCP lee el XML (versiones 4.4 y 4.3) y la registra
-- en una sola tarjeta. Tres tablas:
--
-- 1. facturas_electronicas: cada factura, tiquete o nota de crédito/débito que se registró en la finca.
--    La clave de 50 dígitos no se repite en una finca: la misma factura no se registra dos veces.
--    Los montos van en la moneda de la factura; tipo_cambio los pasa a colones (1 si ya viene en colones).
--    lineas: las líneas tal como las leyó el MCP (código CABYS, descripción, cantidad, unidad, precio, descuento, impuesto).
--    referencia_clave: en una nota de crédito o débito, la factura que corrige.
--    estado_hacienda: lo que contestó Hacienda (su mensaje de respuesta), si la finca lo tiene.
create table facturas_electronicas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  clave text not null check (clave ~ '^[0-9]{50}$'),
  tipo text not null check (tipo in ('factura', 'tiquete', 'nota_credito', 'nota_debito')),
  version text not null check (version in ('4.3', '4.4')),
  consecutivo text not null check (length(consecutivo) between 1 and 20),
  fecha_emision timestamptz not null,
  emisor_nombre text not null check (length(emisor_nombre) between 1 and 200),
  emisor_cedula text not null check (length(emisor_cedula) between 1 and 20),
  moneda text not null check (moneda ~ '^[A-Z]{3}$'),
  tipo_cambio numeric(18, 5) not null check (tipo_cambio > 0),
  total numeric(18, 5) not null check (total >= 0),
  total_impuesto numeric(18, 5) not null default 0,
  lineas jsonb not null,
  referencia_clave text check (length(referencia_clave) between 1 and 50),
  documento_id uuid not null,
  estado_hacienda text check (estado_hacienda in ('aceptado', 'rechazado')),
  detalle_hacienda text check (length(detalle_hacienda) <= 2000),
  respuesta_documento_id uuid,
  unique (empresa_id, id),
  unique (empresa_id, clave)
);
create index facturas_electronicas_fecha on facturas_electronicas (empresa_id, fecha_emision);
create index facturas_electronicas_referencia on facturas_electronicas (empresa_id, referencia_clave);

-- 2. facturas_lineas: a qué registro fue cada línea (monto en colones). Una línea puede quedar omitida (no era de la finca).
--    En una nota de crédito o débito, destino 'ajuste': el registro original que se corrigió y cuánto (negativo si restó).
create table facturas_lineas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  factura_id uuid not null,
  linea int not null check (linea >= 1),
  destino text not null check (destino in ('insumo', 'gasto', 'compra', 'omitida', 'ajuste')),
  registro_tabla text check (registro_tabla in ('gastos', 'insumo_movimientos', 'compras')),
  registro_id uuid,
  monto numeric(16, 2) not null,
  check ((destino = 'omitida') = (registro_id is null)),
  check ((registro_tabla is null) = (registro_id is null)),
  unique (empresa_id, id),
  foreign key (empresa_id, factura_id) references facturas_electronicas (empresa_id, id) on delete cascade
);
create index facturas_lineas_factura on facturas_lineas (empresa_id, factura_id);
create index facturas_lineas_registro on facturas_lineas (empresa_id, registro_id);

-- 3. clasificacion_proveedor: lo que la finca ya decidió para un producto de un proveedor, para que la segunda factura
--    llegue clasificada. codigo: el CABYS de la línea o, si no trae, 'detalle:' y la descripción sin tildes ni mayúsculas.
create table clasificacion_proveedor (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  emisor_cedula text not null check (length(emisor_cedula) between 1 and 20),
  codigo text not null check (length(codigo) between 1 and 120),
  destino text not null check (destino in ('insumo', 'gasto')),
  insumo_id uuid,
  categoria text check (categoria in ('paca', 'alimento', 'empleado', 'veterinario', 'combustible', 'mantenimiento', 'otro')),
  check ((destino = 'insumo') = (insumo_id is not null)),
  check ((destino = 'gasto') = (categoria is not null)),
  unique (empresa_id, id),
  unique (empresa_id, emisor_cedula, codigo),
  foreign key (empresa_id, insumo_id) references insumos (empresa_id, id) on delete cascade
);

select preparar_tabla(t) from unnest(array['facturas_electronicas', 'facturas_lineas', 'clasificacion_proveedor']) as t;
-- Son de plata: las ven el dueño, el administrador y el contador (el peón no). Registran el dueño y el administrador.
select politicas(t, 've_dinero', 'administra') from unnest(array['facturas_electronicas', 'facturas_lineas', 'clasificacion_proveedor']) as t;
