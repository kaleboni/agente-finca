-- Documentos: facturas, guías, fotos y reportes generados. Los bytes viven en el almacén (disco o Supabase Storage)
-- y solo los sirve el MCP después de leer esta fila como el usuario (RLS).
--
-- Quién ve un documento (conversaciones privadas, spec 11):
--   - el que lo subió o lo generó, siempre;
--   - si está vinculado a un registro o se lo mandaron: quien tenga permiso para su tipo
--     (con plata: dueño, administrador y contador; laboral: dueño y contador).

create function ids_ve_laboral() returns setof uuid
language sql stable security definer set search_path = public as $$
  select empresa_id from miembros where usuario_id = auth.uid() and rol in ('dueno', 'contador')
$$;
revoke all on function ids_ve_laboral() from public, anon;
grant execute on function ids_ve_laboral() to authenticated;

create table documentos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  origen text not null check (origen in ('subido', 'generado')),
  tipo text not null check (tipo in ('factura_compra', 'factura_insumo', 'factura_gasto', 'liquidacion_venta', 'guia',
    'planilla', 'liquidacion_laboral', 'reporte', 'foto', 'otro')),
  nombre text not null check (length(nombre) between 1 and 200),
  mime text not null,
  tamano integer not null check (tamano >= 0),
  ruta text not null,
  ruta_miniatura text,
  dinero boolean not null default false,
  laboral boolean not null default false,
  vinculado boolean not null default false,
  conversacion text check (length(conversacion) <= 200),
  nota text check (length(nota) <= 500),
  unique (empresa_id, id)
);
create index documentos_fecha on documentos (empresa_id, creado_en desc);

-- Plata y laboral salen del tipo: nadie los marca a mano (así una factura no se vuelve "sin plata" para el peón).
-- Los reportes generados traen su propio `dinero` al nacer y no cambia. Vinculado no se deshace y fija el tipo.
create function documentos_clasificar() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if old.vinculado then
      new.tipo := old.tipo;
      new.vinculado := true;
    end if;
    if old.tipo = 'reporte' or new.tipo = 'reporte' then
      new.tipo := old.tipo;
      new.dinero := old.dinero;
      new.laboral := old.laboral;
      return new;
    end if;
  else
    -- La ruta del archivo la fija la base (finca/id): nadie apunta a un archivo de otra finca.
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
create trigger documentos_clasificar before insert or update on documentos for each row execute function documentos_clasificar();

create table documento_envios (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  documento_id uuid not null,
  para uuid not null,
  unique (empresa_id, id),
  unique (documento_id, para),
  foreign key (empresa_id, documento_id) references documentos (empresa_id, id) on delete cascade
);
create index documento_envios_para on documento_envios (para);

-- ¿Puede `para` recibir ese documento? Miembro de la misma finca y su puesto ve ese tipo.
create function puede_recibir(documento uuid, para uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from documentos d
      join miembros m on m.empresa_id = d.empresa_id and m.usuario_id = para
     where d.id = documento
       and (not d.dinero or m.rol in ('dueno', 'administrador', 'contador'))
       and (not d.laboral or m.rol in ('dueno', 'contador'))
  )
$$;
revoke all on function puede_recibir(uuid, uuid) from public, anon;
grant execute on function puede_recibir(uuid, uuid) to authenticated;

select preparar_tabla(t) from unnest(array['documentos', 'documento_envios']) as t;

-- Los usuarios solo cambian el tipo (si no está vinculado), la nota y el vínculo; nunca la ruta ni el dueño.
revoke update on documentos from authenticated;
grant update (tipo, nota, vinculado) on documentos to authenticated;
revoke update on documento_envios from authenticated;

create policy documentos_ver on documentos for select to authenticated using (
  empresa_id in (select ids_es_miembro())
  and (
    creado_por = auth.uid()
    or (
      (vinculado or id in (select e.documento_id from documento_envios e where e.para = auth.uid()))
      and (not dinero or empresa_id in (select ids_ve_dinero()))
      and (not laboral or empresa_id in (select ids_ve_laboral()))
    )
  )
);
create policy documentos_agregar on documentos for insert to authenticated
  with check (empresa_id in (select ids_es_miembro()));
create policy documentos_editar on documentos for update to authenticated
  using (creado_por = auth.uid() or empresa_id in (select ids_administra()))
  with check (creado_por = auth.uid() or empresa_id in (select ids_administra()));
create policy documentos_borrar on documentos for delete to authenticated
  using ((creado_por = auth.uid() and not vinculado) or empresa_id in (select ids_dueno()));

create policy documento_envios_ver on documento_envios for select to authenticated
  using (creado_por = auth.uid() or para = auth.uid());
create policy documento_envios_agregar on documento_envios for insert to authenticated with check (
  empresa_id in (select ids_es_miembro())
  and exists (select 1 from documentos d where d.id = documento_id)
  and puede_recibir(documento_id, para)
);
create policy documento_envios_borrar on documento_envios for delete to authenticated
  using (creado_por = auth.uid());

-- Documento de cada registro: siempre de la misma finca; si se borra el documento, el registro queda sin él.
alter table insumo_compras add column documento_id uuid;
alter table ventas_lotes add column documento_id uuid;
alter table compras add constraint compras_documento foreign key (empresa_id, documento_id)
  references documentos (empresa_id, id) on delete set null (documento_id);
alter table gastos add constraint gastos_documento foreign key (empresa_id, documento_id)
  references documentos (empresa_id, id) on delete set null (documento_id);
alter table insumo_compras add constraint insumo_compras_documento foreign key (empresa_id, documento_id)
  references documentos (empresa_id, id) on delete set null (documento_id);
alter table ventas_lotes add constraint ventas_lotes_documento foreign key (empresa_id, documento_id)
  references documentos (empresa_id, id) on delete set null (documento_id);
