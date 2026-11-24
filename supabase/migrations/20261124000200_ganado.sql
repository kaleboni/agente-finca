-- Ganado: zonas, compras, animales, movimientos, pesas y muertes.

-- Sella las columnas comunes: al crear, quién, cuándo y por qué canal los pone la base (no el cliente);
-- al editar, id, empresa, quién, cuándo y canal no cambian. Sin usuario (tareas del sistema, migración) respeta lo que venga.
create function sellar() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.creado_por := auth.uid();
      new.creado_en := clock_timestamp();
      new.canal := coalesce(nullif(current_setting('app.canal', true), ''), 'sistema');
    end if;
  else
    new.id := old.id;
    new.empresa_id := old.empresa_id;
    new.creado_por := old.creado_por;
    new.creado_en := old.creado_en;
    new.canal := old.canal;
  end if;
  return new;
end $$;

-- Ayudantes para las tablas de negocio (los usan también las migraciones siguientes).
-- RLS, permisos explícitos, sello de columnas comunes y el disparador de auditoría.
create function preparar_tabla(t text) returns void
language plpgsql as $$
begin
  execute format('alter table %I enable row level security', t);
  execute format('revoke all on %I from anon, authenticated', t);
  execute format('grant select, insert, update, delete on %I to authenticated', t);
  execute format('create trigger %I before insert or update on %I for each row execute function sellar()',
    t || '_sellar', t);
  execute format('create trigger %I after insert or update or delete on %I for each row execute function auditar()',
    t || '_auditar', t);
end $$;

-- Políticas por puesto: `ver` decide quién lee; `escribir` quién agrega, edita y borra;
-- `editar` y `agregar` (opcionales) reemplazan a `escribir` solo para editar o solo para agregar.
create function politicas(t text, ver text, escribir text, editar text default null, agregar text default null) returns void
language plpgsql as $$
begin
  execute format('create policy %I on %I for select to authenticated using (%s(empresa_id))', t || '_ver', t, ver);
  execute format('create policy %I on %I for insert to authenticated with check (%s(empresa_id))',
    t || '_agregar', t, coalesce(agregar, escribir));
  execute format('create policy %I on %I for update to authenticated using (%s(empresa_id)) with check (%s(empresa_id))',
    t || '_editar', t, coalesce(editar, escribir), coalesce(editar, escribir));
  execute format('create policy %I on %I for delete to authenticated using (%s(empresa_id))', t || '_borrar', t, escribir);
end $$;

revoke all on function preparar_tabla(text), politicas(text, text, text, text, text) from public, anon, authenticated;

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

-- El peón puede editar un animal (para marcar una muerte), pero solo `estado` (a 'muerto') y `obs`.
-- El resto (arete, pesos, fechas, compra...) solo el dueño o el administrador.
-- Corre después de `animales_sellar` (los disparadores van en orden alfabético).
create function animales_solo_admin() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null and not administra(new.empresa_id) then
    if (to_jsonb(new) - array['estado', 'obs']) is distinct from (to_jsonb(old) - array['estado', 'obs'])
       or (new.estado is distinct from old.estado and new.estado <> 'muerto') then
      raise exception 'Solo el dueño o el administrador pueden cambiar ese dato del animal.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create trigger animales_solo_admin before update on animales
  for each row execute function animales_solo_admin();
select politicas('compra_lineas', 've_dinero', 'administra');
-- El peón agrega movimientos, pesas y muertes; corregir o borrar es del dueño o el administrador.
select politicas('movimientos', 'es_miembro', 'administra', agregar => 'opera');
select politicas('pesajes', 'es_miembro', 'administra', agregar => 'opera');
select politicas('pesaje_lineas', 'es_miembro', 'administra', agregar => 'opera');
select politicas('defunciones', 'es_miembro', 'administra', agregar => 'opera');
