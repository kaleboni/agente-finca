-- Lectura de comedero del estabulado (benchmark aprobado por el dueño, 21-dic-2026).
-- Cada mañana se mira cómo quedó el comedero de cada zona del estabulado: vacío, justo o con sobra. Con varios días
-- seguidos iguales, el agente sugiere subir o bajar la receta del mixer (nunca la cambia solo: eso sigue siendo
-- cambiar_receta_mixer con su tarjeta). Escala de referencia: la de South Dakota State University (0 a 4):
--   vacío = 0 (no quedó nada), justo = ½ a 1 (migajas o una capa delgada), sobra = 2 a 4 (un cuarto o más).
--   https://extension.sdstate.edu/feed-bunk-management
--
-- Una lectura por zona y por día: una segunda del mismo día la reemplaza (se corrige lo que se vio; la auditoría
-- guarda la de antes). La anotan quienes operan (dueño y administrador; el peón solo mira), la ve toda la finca.
create table lecturas_comedero (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  -- Como en lo anotado sin señal: la hora en que pasó, si la transacción la trae.
  ocurrido_en timestamptz default nullif(current_setting('app.ocurrido_en', true), '')::timestamptz,
  fecha date not null,
  zona_id uuid not null,
  lectura text not null check (lectura in ('vacio', 'justo', 'sobra')),
  -- Cuánto quedó, a ojo, en porcentaje de lo que se sirvió (opcional; sirve para saber cuánto bajar).
  sobra_pct int check (sobra_pct between 0 and 100),
  nota text check (length(nota) <= 300),
  constraint lecturas_comedero_vacio_sin_sobra check (lectura <> 'vacio' or coalesce(sobra_pct, 0) = 0),
  unique (empresa_id, id),
  constraint lecturas_comedero_una_por_dia unique (empresa_id, zona_id, fecha),
  foreign key (empresa_id, zona_id) references zonas (empresa_id, id)
);
create index lecturas_comedero_fecha on lecturas_comedero (empresa_id, fecha);

-- Solo zonas del estabulado: el comedero de un potrero no se lee así.
create function lecturas_comedero_zona() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from zonas where empresa_id = new.empresa_id and id = new.zona_id and tipo = 'estabulado') then
    raise exception 'La lectura de comedero es solo para zonas del estabulado.';
  end if;
  return new;
end $$;
create trigger lecturas_comedero_zona before insert or update of zona_id on lecturas_comedero
  for each row execute function lecturas_comedero_zona();

select preparar_tabla('lecturas_comedero');
select politicas('lecturas_comedero', 'es_miembro', 'opera');

-- La lectura también se anota sin señal (formulario «Comedero» de Anotar en el campo): un tipo más en los envíos.
alter table registros_sin_senal drop constraint registros_sin_senal_tipo_check;
alter table registros_sin_senal add constraint registros_sin_senal_tipo_check
  check (tipo in ('tratamiento', 'movimiento', 'muerte', 'nota', 'comedero'));
