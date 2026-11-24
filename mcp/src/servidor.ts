import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarHerramientasGanado } from './herramientas/ganado.js';
import { registrarHerramientasInsumos } from './herramientas/insumos.js';
import type { Db, Identidad } from './tipos.js';

export interface Contexto {
  db: Db;
  identidad: Identidad;
  /** Fecha de hoy (AAAA-MM-DD); en producción, la de Costa Rica. */
  hoy: () => string;
}

/** Servidor MCP de la finca con solo las herramientas que el puesto permite. */
export function crearServidor(ctx: Contexto): McpServer {
  const server = new McpServer({ name: 'finca', version: '0.1.0' });
  registrarHerramientasGanado(server, ctx);
  registrarHerramientasInsumos(server, ctx);
  return server;
}
