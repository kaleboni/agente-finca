-- Anotar sin señal (Fase 4, 20-dic-2026).
-- En el campo se anotan tratamientos, movimientos, muertes y notas sin señal; el teléfono los guarda y los manda al volver
-- la señal, por la ruta /api/sin-senal/registro del MCP (sin pasar por la IA). Esa ruta corre la misma herramienta que el chat.
--
-- 1. ocurrido_en: la fecha y hora en que pasó, cuando se anotó sin señal (creado_en es cuando llegó al servidor).
--    Se llena sola, igual que `canal`: la ruta pone app.ocurrido_en en la transacción y la columna lo toma por defecto.
--    Lo anotado desde el chat la deja vacía. La auditoría la guarda dentro de `despues`, con el canal 'sin_senal'.
alter table tratamientos add column ocurrido_en timestamptz default nullif(current_setting('app.ocurrido_en', true), '')::timestamptz;
alter table movimientos add column ocurrido_en timestamptz default nullif(current_setting('app.ocurrido_en', true), '')::timestamptz;
alter table defunciones add column ocurrido_en timestamptz default nullif(current_setting('app.ocurrido_en', true), '')::timestamptz;
alter table notas add column ocurrido_en timestamptz default nullif(current_setting('app.ocurrido_en', true), '')::timestamptz;

-- 2. Un envío por registro anotado sin señal. La clave la pone el teléfono: si lo manda dos veces (se cortó la señal
--    antes de la respuesta), el segundo encuentra el primero y no se duplica. `resultado` es lo que contestó la herramienta.
create table registros_sin_senal (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  clave text not null check (length(clave) between 1 and 100),
  tipo text not null check (tipo in ('tratamiento', 'movimiento', 'muerte', 'nota')),
  ocurrido_en timestamptz not null,
  resultado jsonb not null,
  unique (empresa_id, id),
  unique (empresa_id, clave)
);

select preparar_tabla('registros_sin_senal');
-- Los mandan quienes anotan en la finca (dueño y administrador): el peón solo mira y el contador no anota en el campo.
select politicas('registros_sin_senal', 'opera', 'administra', agregar => 'opera');
