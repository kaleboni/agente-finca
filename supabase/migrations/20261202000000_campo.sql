-- Lo del campo (entrevista con el administrador de BIV, 2026-12-01):
--   tratamientos: lo que se le aplica a cada animal (vitamina, desparasitante, antibiótico, spray, remarcado…), con cc y motivo.
--   plan_sanitario: cada cuánto toca cada cosa (por ejemplo, desparasitar cada 30 días) para avisar.
--   revisiones: la ronda diaria del potrero (cuántos se contaron contra cuántos debería haber).
--   hallazgos: lo que se vio en la ronda o en cualquier momento (vampiro, gusanera, cojera, herida…), abierto hasta atenderlo.
--   notas: la bitácora libre ("acuérdese de…"), que el agente puede buscar después.

create table tratamientos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  -- Todo lo anotado en una misma llamada comparte grupo (por ejemplo, los 10 animales inyectados en la manga).
  grupo uuid not null,
  fecha date not null,
  animal_id uuid not null,
  producto text not null check (length(producto) between 1 and 80),
  cantidad numeric(10, 2) check (cantidad is null or cantidad > 0),
  unidad text check (unidad in ('cc', 'ml', 'g', 'kg', 'dosis', 'unidad')),
  motivo text check (length(motivo) <= 200),
  obs text check (length(obs) <= 500),
  check ((cantidad is null) = (unidad is null)),
  unique (empresa_id, id),
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade
);
create index tratamientos_animal on tratamientos (empresa_id, animal_id, fecha);
create index tratamientos_fecha on tratamientos (empresa_id, fecha);

create table plan_sanitario (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  nombre text not null check (length(nombre) between 1 and 60),
  -- Palabra con la que se reconoce el tratamiento al anotarlo: "desparasit" cuenta "Desparasitante" e "Ivermectina" no.
  producto text not null check (length(producto) between 2 and 60),
  cada_dias int not null check (cada_dias between 1 and 400),
  activo boolean not null default true,
  unique (empresa_id, id),
  unique (empresa_id, nombre)
);

create table revisiones (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  zona_id uuid not null,
  esperados int not null check (esperados >= 0),
  contados int not null check (contados >= 0),
  nota text check (length(nota) <= 500),
  unique (empresa_id, id),
  foreign key (empresa_id, zona_id) references zonas (empresa_id, id)
);
create index revisiones_fecha on revisiones (empresa_id, fecha);

create table hallazgos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  revision_id uuid,
  zona_id uuid,
  animal_id uuid,
  tipo text not null check (tipo in ('falta', 'vampiro', 'gusanera', 'cojera', 'herida', 'enfermo', 'flaco', 'otro')),
  detalle text check (length(detalle) <= 300),
  atendido_en date,
  atencion text check (length(atencion) <= 300),
  check (atendido_en is null or atendido_en >= fecha),
  unique (empresa_id, id),
  foreign key (empresa_id, revision_id) references revisiones (empresa_id, id) on delete cascade,
  foreign key (empresa_id, zona_id) references zonas (empresa_id, id),
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade
);
create index hallazgos_abiertos on hallazgos (empresa_id) where atendido_en is null;

create table notas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  fecha date not null,
  texto text not null check (length(texto) between 1 and 2000),
  tema text check (length(tema) <= 60),
  animal_id uuid,
  zona_id uuid,
  unique (empresa_id, id),
  foreign key (empresa_id, animal_id) references animales (empresa_id, id) on delete cascade,
  foreign key (empresa_id, zona_id) references zonas (empresa_id, id)
);
create index notas_fecha on notas (empresa_id, fecha);

select preparar_tabla(t) from unnest(array['tratamientos', 'plan_sanitario', 'revisiones', 'hallazgos', 'notas']) as t;

-- Salud y ronda: todos los de la finca las ven; anotan quienes operan (dueño y administrador; el peón solo mira).
select politicas(t, 'es_miembro', 'administra', agregar => 'opera', editar => 'opera')
  from unnest(array['tratamientos', 'revisiones', 'hallazgos']) as t;
select politicas('plan_sanitario', 'es_miembro', 'administra');
-- La bitácora puede llevar plata o asuntos de la familia: solo dueño y administrador.
select politicas('notas', 'administra', 'administra');
