import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { documentoVisible, listarDocumentos, TIPOS_SUBIDA } from '../dominio/documentos.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, REGISTRO, zFecha } from './comun.js';
import { fecha, tabla } from './formato.js';

export const TIPO_LEGIBLE: Record<string, string> = {
  factura_compra: 'factura de compra', factura_insumo: 'factura de insumo', factura_gasto: 'factura de gasto',
  liquidacion_venta: 'liquidación de venta', guia: 'guía', planilla: 'planilla', liquidacion_laboral: 'liquidación laboral',
  reporte: 'reporte', foto: 'foto', otro: 'otro',
};

/** Documentos para el agente: buscar y clasificar (los Excel y PDF los genera generar_documento). */
export function registrarHerramientasDocumentos(server: McpServer, ctx: Contexto): void {
  const empresaId = ctx.identidad.empresaId;

  agregar(server, ctx, 'buscar_documentos', {
    description: 'Busca documentos de la finca que esta persona puede ver (facturas, guías, fotos, reportes), por texto, tipo o fechas. '
      + 'Devuelve el id de cada uno para vincularlo o mencionarlo.',
    inputSchema: {
      texto: z.string().max(100).optional().describe('Parte del nombre o la nota, sin importar tildes'),
      tipo: z.string().optional(),
      desde: zFecha.optional(),
      hasta: zFecha.optional(),
    },
    annotations: LECTURA,
  }, async (args: { texto?: string; tipo?: string; desde?: string; hasta?: string }, tx) => {
    const docs = await listarDocumentos(tx, empresaId, { ...args, limite: 30 });
    if (!docs.length) return { texto: 'No encontré documentos con eso.', datos: { documentos: [] } };
    return {
      texto: tabla(['Fecha', 'Nombre', 'Tipo', 'Id'], docs.map((d) => [fecha(new Date(d.creadoEn).toISOString().slice(0, 10)), d.nombre, TIPO_LEGIBLE[d.tipo] ?? d.tipo, d.id])),
      datos: { documentos: docs.map((d) => ({ id: d.id, nombre: d.nombre, tipo: d.tipo, creadoEn: d.creadoEn })) },
    };
  });

  agregar(server, ctx, 'clasificar_documento', {
    description: 'Cambia el tipo de un documento (por ejemplo, de foto a guía de SENASA) y le pone una nota. Solo quien lo subió o quien administra. '
      + 'Para dejar una factura con su registro, pase documentoId al registrar la compra, el gasto, la entrada de insumo o la liquidación.',
    inputSchema: {
      documentoId: z.string().min(1),
      tipo: z.enum(TIPOS_SUBIDA),
      nota: z.string().max(500).optional(),
    },
    annotations: REGISTRO,
  }, async (args: { documentoId: string; tipo: string; nota?: string }, tx) => {
    const d = await documentoVisible(tx, empresaId, args.documentoId);
    if (!d) throw new ErrorFinca('No encontré ese documento.');
    const n = (await tx.query(`update documentos set tipo = $3, nota = coalesce($4, nota) where empresa_id = $1 and id = $2 returning id`,
      [empresaId, args.documentoId, args.tipo, args.nota ?? null])).rows.length;
    if (!n) throw new ErrorFinca('No puede cambiar ese documento: no es suyo.');
    return { texto: `Listo: ${d.nombre} quedó como ${TIPO_LEGIBLE[args.tipo]}.`, datos: { documentoId: d.id, tipo: args.tipo } };
  });
}
