import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Almacen } from './documentos/almacen.js';
import { registrarHerramientasCampo } from './herramientas/campo.js';
import { registrarHerramientasConsumo } from './herramientas/consumo.js';
import { registrarHerramientasDinero } from './herramientas/dinero.js';
import { registrarHerramientasCierre } from './herramientas/cierre.js';
import { registrarHerramientasDocumentos } from './herramientas/documentos.js';
import { registrarHerramientasFacturas } from './herramientas/facturas.js';
import { registrarHerramientasPlanilla } from './herramientas/planilla.js';
import { registrarHerramientasPotreros } from './herramientas/potreros.js';
import { registrarHerramientasPrecios } from './herramientas/precios.js';
import { registrarHerramientasPronosticos } from './herramientas/pronosticos.js';
import { registrarHerramientasVenderOEngordar } from './herramientas/vender-o-engordar.js';
import { registrarHerramientasGanado } from './herramientas/ganado.js';
import { registrarHerramientasConversaciones } from './herramientas/conversaciones.js';
import { registrarHerramientasInsumos } from './herramientas/insumos.js';
import { registrarHerramientasTandas } from './herramientas/tandas.js';
import { registrarHerramientasPerfil } from './herramientas/perfil.js';
import { registrarHerramientasRegistros } from './herramientas/registros.js';
import { registrarHerramientasResumen } from './herramientas/resumen.js';
import type { ZodTypeAny } from 'zod';
import type { Salida } from './herramientas/comun.js';
import type { Db, Identidad, Tx } from './tipos.js';

export interface Contexto {
  db: Db;
  identidad: Identidad;
  /** Fecha de hoy (AAAA-MM-DD); en producción, la de Costa Rica. */
  hoy: () => string;
  /** Dónde se guardan los archivos (documentos generados). */
  almacen?: Almacen;
  /**
   * Si está, `agregar` deja aquí cada herramienta que el puesto puede usar (su esquema y su función), además de registrarla.
   * Lo usa la ruta de lo anotado sin señal para correr la misma herramienta que el chat, con las mismas reglas.
   */
  recolector?: Map<string, Registrable>;
}

/** Una herramienta lista para correr fuera del protocolo MCP: valide con `esquema` y llame a `correr` dentro de una transacción. */
export interface Registrable {
  esquema: ZodTypeAny;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  correr: (args: any, tx: Tx) => Promise<Salida>;
}

/** Servidor MCP de la finca con solo las herramientas que el puesto permite. */
export function crearServidor(ctx: Contexto): McpServer {
  const server = new McpServer({ name: 'finca', version: '0.1.0' });
  registrarHerramientasPerfil(server, ctx);
  registrarHerramientasResumen(server, ctx);
  registrarHerramientasGanado(server, ctx);
  registrarHerramientasInsumos(server, ctx);
  registrarHerramientasTandas(server, ctx);
  registrarHerramientasConversaciones(server, ctx);
  registrarHerramientasPronosticos(server, ctx);
  registrarHerramientasPotreros(server, ctx);
  registrarHerramientasVenderOEngordar(server, ctx);
  registrarHerramientasCampo(server, ctx);
  registrarHerramientasDinero(server, ctx);
  registrarHerramientasPrecios(server, ctx);
  registrarHerramientasRegistros(server, ctx);
  registrarHerramientasCierre(server, ctx);
  registrarHerramientasConsumo(server, ctx);
  registrarHerramientasDocumentos(server, ctx);
  registrarHerramientasFacturas(server, ctx);
  registrarHerramientasPlanilla(server, ctx);
  return server;
}
