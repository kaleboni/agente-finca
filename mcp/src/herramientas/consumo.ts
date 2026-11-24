import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { estadoConsumo } from '../dominio/consumo.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA } from './comun.js';
import { tabla } from './formato.js';

const dolares = (n: number) => `US$ ${n.toFixed(2).replace('.', ',')}`;

/** Cuánto lleva gastado la finca en IA este mes (solo el dueño). */
export function registrarHerramientasConsumo(server: McpServer, ctx: Contexto): void {
  agregar(server, ctx, 'consumo_ia', {
    description: 'Cuánto lleva gastado la finca en IA este mes, contra su tope mensual, y por modelo. Solo el dueño.',
    inputSchema: {},
    annotations: LECTURA,
  }, async (_args, tx) => {
    const e = await estadoConsumo(tx, ctx.identidad.empresaId, ctx.hoy().slice(0, 7), true);
    const tope = e.topeUsd !== null ? ` de ${dolares(e.topeUsd)} (${String(e.porcentaje).replace('.', ',')} %)` : ' (sin tope)';
    return {
      texto: `IA este mes: ${dolares(e.costoMes)}${tope}.\n\n${tabla(['Modelo', 'Costo'], e.porModelo.map((m) => [m.modelo, dolares(m.costoUsd)]))}`,
      datos: { mes: e.mes, costoUsd: e.costoMes, topeUsd: e.topeUsd, porcentaje: e.porcentaje, nivel: e.nivel, porModelo: e.porModelo },
    };
  });
}
