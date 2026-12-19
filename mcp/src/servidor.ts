import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Almacen } from './documentos/almacen.js';
import { registrarHerramientasCampo } from './herramientas/campo.js';
import { registrarHerramientasConsumo } from './herramientas/consumo.js';
import { registrarHerramientasDinero } from './herramientas/dinero.js';
import { registrarHerramientasDocumentos } from './herramientas/documentos.js';
import { registrarHerramientasPlanilla } from './herramientas/planilla.js';
import { registrarHerramientasPronosticos } from './herramientas/pronosticos.js';
import { registrarHerramientasGanado } from './herramientas/ganado.js';
import { registrarHerramientasInsumos } from './herramientas/insumos.js';
import { registrarHerramientasPerfil } from './herramientas/perfil.js';
import { registrarHerramientasRegistros } from './herramientas/registros.js';
import { registrarHerramientasResumen } from './herramientas/resumen.js';
import type { Db, Identidad } from './tipos.js';

export interface Contexto {
  db: Db;
  identidad: Identidad;
  /** Fecha de hoy (AAAA-MM-DD); en producción, la de Costa Rica. */
  hoy: () => string;
  /** Dónde se guardan los archivos (documentos generados). */
  almacen?: Almacen;
}

/** Servidor MCP de la finca con solo las herramientas que el puesto permite. */
export function crearServidor(ctx: Contexto): McpServer {
  const server = new McpServer({ name: 'finca', version: '0.1.0' });
  registrarHerramientasPerfil(server, ctx);
  registrarHerramientasResumen(server, ctx);
  registrarHerramientasGanado(server, ctx);
  registrarHerramientasInsumos(server, ctx);
  registrarHerramientasPronosticos(server, ctx);
  registrarHerramientasCampo(server, ctx);
  registrarHerramientasDinero(server, ctx);
  registrarHerramientasRegistros(server, ctx);
  registrarHerramientasConsumo(server, ctx);
  registrarHerramientasDocumentos(server, ctx);
  registrarHerramientasPlanilla(server, ctx);
  return server;
}
