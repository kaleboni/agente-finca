-- Planilla y liquidación. Ven y escriben: dueño y contador; el administrador solo si el dueño le activa ve_planilla.
-- Las tasas legales viven en tablas globales con vigencia (nunca en el código); solo el proveedor las cambia.

alter table miembros add column ve_planilla boolean not null default false;
alter table empresas add column ins_tasa numeric(6, 4) check (ins_tasa >= 0 and ins_tasa < 1);
-- Los miembros leen la tasa de la póliza (la usa el cálculo de planilla); solo el dueño la cambia (política empresas_editar).
grant select (ins_tasa) on empresas to authenticated;
grant update (ins_tasa) on empresas to authenticated;

create or replace function ids_ve_laboral() returns setof uuid
language sql stable security definer set search_path = public as $$
  select empresa_id from miembros
   where usuario_id = auth.uid() and (rol in ('dueno', 'contador') or (rol = 'administrador' and ve_planilla))
$$;

create table empleados (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  nombre text not null check (length(nombre) between 1 and 120),
  cedula text,
  puesto text not null,
  salario numeric(12, 2) not null check (salario > 0),
  tipo_salario text not null check (tipo_salario in ('diario', 'mensual')),
  frecuencia text not null check (frecuencia in ('semanal', 'quincenal', 'mensual')),
  ingreso date not null,
  salida date,
  ccss boolean not null default true,
  ins boolean not null default true,
  activo boolean not null default true,
  unique (empresa_id, id)
);

create table planillas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  desde date not null,
  hasta date not null check (hasta >= desde),
  estado text not null default 'borrador' check (estado in ('borrador', 'aprobada', 'anulada')),
  aprobada_por uuid,
  aprobada_en timestamptz,
  totales jsonb not null default '{}',
  unique (empresa_id, id)
);

create table planilla_lineas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  planilla_id uuid not null,
  empleado_id uuid not null,
  dias numeric(6, 2) not null default 0 check (dias >= 0),
  horas_extra numeric(6, 2) not null default 0 check (horas_extra >= 0),
  feriados numeric(6, 2) not null default 0 check (feriados >= 0),
  otros_ingresos numeric(12, 2) not null default 0,
  rebajos numeric(12, 2) not null default 0,
  bruto numeric(12, 2) not null,
  rebajo_ccss numeric(12, 2) not null,
  neto numeric(12, 2) not null,
  patronal_ccss numeric(12, 2) not null,
  ins numeric(12, 2) not null,
  unique (empresa_id, id),
  unique (planilla_id, empleado_id),
  foreign key (empresa_id, planilla_id) references planillas (empresa_id, id) on delete cascade,
  foreign key (empresa_id, empleado_id) references empleados (empresa_id, id)
);

create table vacaciones_tomadas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  empleado_id uuid not null,
  desde date not null,
  dias numeric(6, 2) not null check (dias > 0),
  unique (empresa_id, id),
  foreign key (empresa_id, empleado_id) references empleados (empresa_id, id) on delete cascade
);

create table liquidaciones (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  empleado_id uuid not null,
  fecha_salida date not null,
  motivo text not null check (motivo in ('despido_responsabilidad', 'despido_justificado', 'renuncia')),
  desglose jsonb not null,
  total numeric(12, 2) not null,
  documento_id uuid,
  unique (empresa_id, id),
  foreign key (empresa_id, empleado_id) references empleados (empresa_id, id),
  foreign key (empresa_id, documento_id) references documentos (empresa_id, id) on delete set null (documento_id)
);

select preparar_tabla(t) from unnest(array['empleados', 'planillas', 'planilla_lineas', 'vacaciones_tomadas', 'liquidaciones']) as t;

do $$
declare t text;
begin
  foreach t in array array['empleados', 'planillas', 'planilla_lineas', 'vacaciones_tomadas', 'liquidaciones'] loop
    execute format('create policy %I on %I for select to authenticated using (empresa_id in (select ids_ve_laboral()))', t || '_ver', t);
    execute format('create policy %I on %I for insert to authenticated with check (empresa_id in (select ids_ve_laboral()))', t || '_agregar', t);
    execute format('create policy %I on %I for update to authenticated using (empresa_id in (select ids_ve_laboral())) with check (empresa_id in (select ids_ve_laboral()))', t || '_editar', t);
    execute format('create policy %I on %I for delete to authenticated using (empresa_id in (select ids_ve_laboral()))', t || '_borrar', t);
  end loop;
end $$;

-- Una planilla aprobada no se toca: solo se puede anular (y hacer otra). Así el historial salarial no cambia.
create function planilla_cerrada() returns trigger
language plpgsql as $$
declare estado_actual text;
begin
  if tg_table_name = 'planillas' then
    if tg_op = 'DELETE' then
      if old.estado <> 'borrador' then
        raise exception 'La planilla está aprobada (o anulada): no se borra; anúlela.';
      end if;
      return old;
    end if;
    if old.estado = 'aprobada' and not (new.estado = 'anulada' and new.desde = old.desde and new.hasta = old.hasta and new.totales = old.totales) then
      raise exception 'La planilla está aprobada: anúlela y haga otra.';
    end if;
    if old.estado = 'anulada' then
      raise exception 'La planilla está anulada.';
    end if;
    return new;
  end if;
  -- Se revisa la planilla de antes y la de después (mover una línea a una aprobada tampoco vale).
  -- Si la planilla ya no existe es el borrado en cascada de un borrador: se deja pasar.
  if tg_op in ('UPDATE', 'DELETE') then
    select estado into estado_actual from planillas where id = old.planilla_id;
    if estado_actual in ('aprobada', 'anulada') then
      raise exception 'La planilla está aprobada (o anulada): sus líneas no se cambian.';
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select estado into estado_actual from planillas where id = new.planilla_id;
    if estado_actual is distinct from 'borrador' then
      raise exception 'La planilla está aprobada (o anulada): sus líneas no se cambian.';
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger planillas_cerrada before update or delete on planillas for each row execute function planilla_cerrada();
create trigger planilla_lineas_cerrada before insert or update or delete on planilla_lineas for each row execute function planilla_cerrada();

-- Tablas legales globales (Costa Rica). Valores iniciales: verificar con el contador, la CCSS y el MTSS.
create table tasas_ccss (
  vigente_desde date primary key,
  patronal numeric(6, 4) not null,
  obrero numeric(6, 4) not null
);
create table salarios_minimos (
  categoria text not null,
  vigente_desde date not null,
  mensual numeric(12, 2) not null,
  primary key (categoria, vigente_desde)
);
create table tabla_cesantia (
  vigente_desde date not null,
  anios numeric(4, 1) not null,
  dias numeric(6, 2) not null,
  primary key (vigente_desde, anios)
);
create table tabla_preaviso (
  vigente_desde date not null,
  desde_meses int not null,
  dias int not null,
  primary key (vigente_desde, desde_meses)
);

insert into tasas_ccss values ('2026-01-01', 0.2683, 0.1083);
-- Decreto 45303-MTSS (2026) y aumento de 1,70 % para 2027 (MTSS, oct. 2026).
insert into salarios_minimos values ('no_calificado', '2026-01-01', 373092.30), ('no_calificado', '2027-01-01', 379434.87);
-- Código de Trabajo art. 28 (preaviso): de 3 a 6 meses 1 semana, de 6 meses a 1 año 15 días, más de 1 año 1 mes.
insert into tabla_preaviso values ('2000-01-01', 3, 7), ('2000-01-01', 6, 15), ('2000-01-01', 12, 30);
-- Art. 29 (cesantía): 0 = de 3 a 6 meses, 0.5 = de 6 meses a 1 año; después, días por año según la antigüedad; tope de 8 años.
insert into tabla_cesantia values ('2000-01-01', 0, 7), ('2000-01-01', 0.5, 14), ('2000-01-01', 1, 19.5), ('2000-01-01', 2, 20),
  ('2000-01-01', 3, 20.5), ('2000-01-01', 4, 21), ('2000-01-01', 5, 21.24), ('2000-01-01', 6, 21.5), ('2000-01-01', 7, 22), ('2000-01-01', 8, 22);

alter table tasas_ccss enable row level security;
alter table salarios_minimos enable row level security;
alter table tabla_cesantia enable row level security;
alter table tabla_preaviso enable row level security;
revoke all on tasas_ccss, salarios_minimos, tabla_cesantia, tabla_preaviso from anon, authenticated;
grant select on tasas_ccss, salarios_minimos, tabla_cesantia, tabla_preaviso to authenticated;
create policy tasas_ccss_ver on tasas_ccss for select to authenticated using (true);
create policy salarios_minimos_ver on salarios_minimos for select to authenticated using (true);
create policy tabla_cesantia_ver on tabla_cesantia for select to authenticated using (true);
create policy tabla_preaviso_ver on tabla_preaviso for select to authenticated using (true);

-- Art. 29: los días por año siguen según la antigüedad hasta 13 años o más (el tope de 8 años es sobre cuántos años se pagan).
insert into tabla_cesantia values ('2000-01-01', 9, 22), ('2000-01-01', 10, 21.5), ('2000-01-01', 11, 21), ('2000-01-01', 12, 20.5), ('2000-01-01', 13, 20);

-- Un documento generado (planilla, liquidación, reportes) no cambia de tipo: así nadie vuelve "otro" un PDF de planilla
-- para mandárselo al peón. Igual que los vinculados.
create or replace function documentos_clasificar() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if old.vinculado or old.origen = 'generado' then
      new.tipo := old.tipo;
      new.vinculado := old.vinculado or new.vinculado;
    end if;
    if old.tipo = 'reporte' or new.tipo = 'reporte' then
      new.tipo := old.tipo;
      new.dinero := old.dinero;
      new.laboral := old.laboral;
      return new;
    end if;
  else
    new.ruta := new.empresa_id || '/' || new.id;
    if new.ruta_miniatura is not null then
      new.ruta_miniatura := new.empresa_id || '/' || new.id || '-mini';
    end if;
    if new.tipo = 'reporte' then
      new.laboral := false;
      return new;
    end if;
  end if;
  new.dinero := new.tipo in ('factura_compra', 'factura_insumo', 'factura_gasto', 'liquidacion_venta', 'planilla', 'liquidacion_laboral');
  new.laboral := new.tipo in ('planilla', 'liquidacion_laboral');
  return new;
end $$;
