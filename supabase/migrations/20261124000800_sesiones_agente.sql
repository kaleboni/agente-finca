-- Dueño de cada conversación del agente: quién la abrió y en qué finca.
-- El canal del agente rechaza cualquier pedido a una conversación de otro usuario o de otra finca
-- (eve no ata la sesión a su usuario: con el id, otro usuario podía leerla).
-- Solo la usan las rutas de servicio del MCP: ningún usuario la lee ni la escribe.
create table sesiones_agente (
  sesion_id text primary key check (length(sesion_id) between 1 and 200),
  empresa_id uuid not null references empresas (id) on delete cascade,
  usuario_id uuid not null,
  creado_en timestamptz not null default now()
);

alter table sesiones_agente enable row level security;
revoke all on sesiones_agente from anon, authenticated;
