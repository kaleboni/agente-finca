import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { documentoVisible, guardarDocumento, listarDocumentos, TIPOS_SUBIDA } from '../dominio/documentos.js';
import { hojasDe, SIN_DATOS, type Exportacion } from '../documentos/exportaciones.js';
import { slugFinca } from '../documentos/nombres.js';
import { nombreMes, pdfCarpetaMes } from '../documentos/carpeta.js';
import { MIME_PDF } from '../documentos/pdf.js';
import { hojaPlanilla, pdfCompra, pdfEstadoFinca, pdfInventario, pdfLiquidacion, pdfPlanilla } from '../documentos/reportes.js';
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
  'pdf_compra', 'pdf_estado_finca', 'pdf_inventario', 'pdf_planilla', 'excel_planilla', 'pdf_liquidacion', 'pdf_carpeta_mes'] as const;
type TipoGenerado = (typeof TIPOS_GENERADOS)[number];
const VEN_DINERO = ['dueno', 'administrador', 'contador'];

/** Documentos para el agente: buscar, clasificar y generar (Excel y PDF). */
export function registrarHerramientasDocumentos(server: McpServer, ctx: Contexto): void {
  const empresaId = ctx.identidad.empresaId;

  agregar(server, ctx, 'generar_documento', {
    description: 'Genera un documento y lo deja en el catálogo (Generados): las exportaciones a Excel de la app vieja (ingreso, gastos, ventas, '
      + 'salidas, defunciones o todo) o un PDF (compra por número de factura, estado de la finca, inventario). Los Excel y el PDF de compra '
      + 'tienen montos: solo para quien ve plata. pdf_carpeta_mes (con mes AAAA-MM): las compras de ganado y ventas del mes con sus facturas, y las facturas electrónicas (XML) del mes, '
      + 'para mandarle al contador o imprimir (dos juegos: contador y archivo de la finca); solo quien ve plata. pdf_planilla y excel_planilla (con el id de la planilla) y pdf_liquidacion (con el id de la '
      + 'liquidación guardada): solo para quien ve planilla.',
    inputSchema: {
      tipo: z.enum(TIPOS_GENERADOS),
      numeroFactura: z.string().optional().describe('Solo para pdf_compra'),
      planilla: z.string().optional().describe('Id de la planilla (pdf_planilla, excel_planilla)'),
      liquidacion: z.string().optional().describe('Id de la liquidación guardada (pdf_liquidacion)'),
      mes: z.string().regex(/^\d{4}-\d{2}$/, 'Use AAAA-MM').optional().describe('Solo para pdf_carpeta_mes: AAAA-MM'),
    },
    annotations: REGISTRO,
  }, async (args: { tipo: TipoGenerado; numeroFactura?: string; planilla?: string; liquidacion?: string; mes?: string }, tx) => {
    const veDinero = VEN_DINERO.includes(ctx.identidad.rol);
    const laboral = ['pdf_planilla', 'excel_planilla', 'pdf_liquidacion'].includes(args.tipo);
    if (laboral ? !ctx.identidad.vePlanilla : (args.tipo.startsWith('excel_') || args.tipo === 'pdf_compra' || args.tipo === 'pdf_carpeta_mes') && !veDinero) {
      throw new ErrorFinca('No tiene permiso para ese documento.');
    }
    if (!ctx.almacen) throw new ErrorFinca('Este servidor no tiene dónde guardar archivos.');
    const finca = (await tx.query<{ nombre: string }>(`select nombre from empresas where id = $1`, [empresaId])).rows[0].nombre;
    const dia = ctx.hoy().replace(/-/g, '');
    // Planilla y liquidación se guardan con su tipo: la base las marca laborales (solo dueño, contador o quien tenga permiso).
    let archivo: { nombre: string; bytes: Uint8Array; mime: string; dinero: boolean; tipo?: 'planilla' | 'liquidacion_laboral' };
    let aparte: { id: string; nombre: string }[] = [];
    if (args.tipo === 'pdf_carpeta_mes') {
      const mes = args.mes ?? ctx.hoy().slice(0, 7);
      const c = await pdfCarpetaMes(tx, ctx.almacen, empresaId, mes);
      if (c.vacia) return { texto: `No hay compras, ventas ni facturas electrónicas anotadas en ${nombreMes(mes)}.`, datos: { documentoId: null } };
      archivo = { nombre: c.nombre, bytes: c.bytes, mime: MIME_PDF, dinero: true };
      aparte = c.aparte;
    } else if (args.tipo === 'pdf_planilla' || args.tipo === 'excel_planilla') {
      if (!args.planilla) throw new ErrorFinca('Diga cuál planilla (su id; ver_planilla las lista).');
      if (args.tipo === 'pdf_planilla') {
        archivo = { ...(await pdfPlanilla(tx, empresaId, args.planilla)), mime: MIME_PDF, dinero: true, tipo: 'planilla' };
      } else {
        const h = await hojaPlanilla(tx, empresaId, args.planilla);
        archivo = { nombre: h.nombre, bytes: armarXlsx([h.hoja], h.finca), mime: MIME_XLSX, dinero: true, tipo: 'planilla' };
      }
    } else if (args.tipo === 'pdf_liquidacion') {
      if (!args.liquidacion) throw new ErrorFinca('Diga cuál liquidación (guárdela con estimar_liquidacion y guardar).');
      archivo = { ...(await pdfLiquidacion(tx, empresaId, args.liquidacion)), mime: MIME_PDF, dinero: true, tipo: 'liquidacion_laboral' };
    } else if (args.tipo.startsWith('excel_')) {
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
      empresaId, origen: 'generado', tipo: archivo.tipo ?? 'reporte', nombre: archivo.nombre, bytes: archivo.bytes, mime: archivo.mime, dinero: archivo.dinero,
      conversacion: ctx.identidad.conversacion ?? null,
    });
    const extra = aparte.length
      ? `\n\nEstas facturas llegaron en PDF o XML y van aparte (ábralas desde el catálogo para imprimirlas o reenviarlas; los XML son los que pide Hacienda): ${aparte.map((x) => `${x.nombre} (documentoId ${x.id})`).join('; ')}.`
      : '';
    return { texto: `Listo: ${d.nombre}. Está en Generados.${extra}`, datos: { documentoId: d.id, nombre: d.nombre, mime: d.mime, aparte } };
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
    const ahora = (await tx.query<{ tipo: string }>(`select tipo from documentos where id = $1`, [args.documentoId])).rows[0].tipo;
    if (ahora !== args.tipo) throw new ErrorFinca('Ese documento no cambia de tipo (es generado o está vinculado a un registro).');
    return { texto: `Listo: ${d.nombre} quedó como ${TIPO_LEGIBLE[args.tipo]}.`, datos: { documentoId: d.id, tipo: args.tipo } };
  });
}
