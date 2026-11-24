import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { documentoVisible, guardarDocumento, listarDocumentos, TIPOS_SUBIDA } from '../dominio/documentos.js';
import { hojasDe, SIN_DATOS, type Exportacion } from '../documentos/exportaciones.js';
import { slugFinca } from '../documentos/nombres.js';
import { MIME_PDF } from '../documentos/pdf.js';
import { pdfCompra, pdfEstadoFinca, pdfInventario } from '../documentos/reportes.js';
import { armarXlsx, MIME_XLSX } from '../documentos/xlsx.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, REGISTRO, zFecha } from './comun.js';
import { fecha, tabla } from './formato.js';

export const TIPO_LEGIBLE: Record<string, string> = {
  factura_compra: 'factura de compra', factura_insumo: 'factura de insumo', factura_gasto: 'factura de gasto',
  liquidacion_venta: 'liquidación de venta', guia: 'guía', planilla: 'planilla', liquidacion_laboral: 'liquidación laboral',
  reporte: 'reporte', foto: 'foto', otro: 'otro',
};

const TIPOS_GENERADOS = ['excel_ingreso', 'excel_gastos', 'excel_ventas', 'excel_salidas', 'excel_defunciones', 'excel_todo',
  'pdf_compra', 'pdf_estado_finca', 'pdf_inventario'] as const;
type TipoGenerado = (typeof TIPOS_GENERADOS)[number];
const VEN_DINERO = ['dueno', 'administrador', 'contador'];

/** Documentos para el agente: buscar, clasificar y generar (Excel y PDF). */
export function registrarHerramientasDocumentos(server: McpServer, ctx: Contexto): void {
  const empresaId = ctx.identidad.empresaId;

  agregar(server, ctx, 'generar_documento', {
    description: 'Genera un documento y lo deja en el catálogo (Generados): las exportaciones a Excel de la app vieja (ingreso, gastos, ventas, '
      + 'salidas, defunciones o todo) o un PDF (compra por número de factura, estado de la finca, inventario). Los Excel y el PDF de compra '
      + 'tienen montos: solo para quien ve plata.',
    inputSchema: {
      tipo: z.enum(TIPOS_GENERADOS),
      numeroFactura: z.string().optional().describe('Solo para pdf_compra'),
    },
    annotations: REGISTRO,
  }, async (args: { tipo: TipoGenerado; numeroFactura?: string }, tx) => {
    const veDinero = VEN_DINERO.includes(ctx.identidad.rol);
    if ((args.tipo.startsWith('excel_') || args.tipo === 'pdf_compra') && !veDinero) throw new ErrorFinca('No tiene permiso para ese documento.');
    if (!ctx.almacen) throw new ErrorFinca('Este servidor no tiene dónde guardar archivos.');
    const finca = (await tx.query<{ nombre: string }>(`select nombre from empresas where id = $1`, [empresaId])).rows[0].nombre;
    const dia = ctx.hoy().replace(/-/g, '');
    let archivo: { nombre: string; bytes: Uint8Array; mime: string; dinero: boolean };
    if (args.tipo.startsWith('excel_')) {
      const exp = args.tipo.slice(6) as Exportacion;
      const hojas = await hojasDe(tx, empresaId, exp, ctx.hoy());
      if (exp !== 'todo' && !hojas[0].filas.length) return { texto: SIN_DATOS[exp], datos: { documentoId: null } };
      archivo = {
        nombre: `${slugFinca(finca)}_${exp === 'todo' ? 'completo' : exp}_${dia}.xlsx`, bytes: armarXlsx(hojas, finca), mime: MIME_XLSX, dinero: true,
      };
    } else if (args.tipo === 'pdf_compra') {
      if (!args.numeroFactura?.trim()) throw new ErrorFinca('Diga el número de factura de la compra.');
      archivo = { ...(await pdfCompra(tx, empresaId, args.numeroFactura)), mime: MIME_PDF, dinero: true };
    } else if (args.tipo === 'pdf_estado_finca') {
      archivo = { ...(await pdfEstadoFinca(tx, empresaId, ctx.hoy(), veDinero)), mime: MIME_PDF };
    } else {
      archivo = { ...(await pdfInventario(tx, empresaId, ctx.hoy())), mime: MIME_PDF, dinero: false };
    }
    const d = await guardarDocumento(tx, ctx.almacen, {
      empresaId, origen: 'generado', tipo: 'reporte', nombre: archivo.nombre, bytes: archivo.bytes, mime: archivo.mime, dinero: archivo.dinero,
      conversacion: ctx.identidad.conversacion ?? null,
    });
    return { texto: `Listo: ${d.nombre}. Está en Generados.`, datos: { documentoId: d.id, nombre: d.nombre, mime: d.mime } };
  });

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
