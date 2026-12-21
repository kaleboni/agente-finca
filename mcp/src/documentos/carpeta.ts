import { redondear2 } from '../calculos/numeros.js';
import { cargarLotes } from '../dominio/ventas.js';
import { colones, fecha } from '../herramientas/formato.js';
import type { Tx } from '../tipos.js';
import type { Almacen } from './almacen.js';
import { slugFinca } from './nombres.js';
import { armarPdf, imagenSirve, type ImagenPdf } from './pdf.js';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export const nombreMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;

interface DocLigado { id: string; nombre: string; mime: string; ruta: string }

/**
 * La carpeta del mes para el contador: compras de ganado y ventas (liquidaciones) del mes, con las facturas, y las
 * facturas electrónicas (XML de Hacienda) registradas ese mes (gastos, insumos y compras).
 * Las fotos (JPEG o PNG) van dentro del PDF, una por página; los PDF y los XML originales se devuelven aparte para abrirlos o
 * reenviarlos junto con la carpeta. También dice qué compra o venta no tiene su factura guardada.
 */
export async function pdfCarpetaMes(tx: Tx, almacen: Almacen, empresaId: string, mes: string): Promise<{ nombre: string; bytes: Uint8Array; aparte: { id: string; nombre: string }[]; vacia: boolean }> {
  const f = (await tx.query<{ nombre: string; canton: string | null }>(`select nombre, canton from empresas where id = $1`, [empresaId])).rows[0];
  const compras = (await tx.query<{ id: string; fecha: string; subasta: string | null; numero_factura: string | null; animales: number; total: number; documento_id: string | null }>(
    `select c.id, to_char(c.fecha, 'YYYY-MM-DD') as fecha, c.subasta, c.numero_factura, c.documento_id,
            count(a.id)::int as animales, coalesce(sum(cl.total_compra), 0)::float8 as total
       from compras c left join animales a on a.compra_id = c.id left join compra_lineas cl on cl.animal_id = a.id
      where c.empresa_id = $1 and to_char(c.fecha, 'YYYY-MM') = $2
      group by c.id order by c.fecha, c.creado_en`, [empresaId, mes])).rows;
  const lotes = (await cargarLotes(tx, empresaId)).filter((l) => l.fecha.slice(0, 7) === mes);
  const docLote = new Map((await tx.query<{ id: string; documento_id: string | null }>(
    `select id, documento_id from ventas_lotes where empresa_id = $1 and to_char(fecha, 'YYYY-MM') = $2`, [empresaId, mes])).rows.map((l) => [l.id, l.documento_id]));

  const ids = [...compras.map((c) => c.documento_id), ...lotes.map((l) => docLote.get(l.id) ?? null)].filter((x): x is string => !!x);
  const docs = new Map((ids.length ? (await tx.query<DocLigado>(
    `select id, nombre, mime, ruta from documentos where empresa_id = $1 and id = any($2::uuid[])`, [empresaId, ids])).rows : []).map((d) => [d.id, d]));

  const imagenes: ImagenPdf[] = [];
  const aparte: { id: string; nombre: string }[] = [];
  const faltan: string[] = [];
  const adjuntar = async (docId: string | null, titulo: string) => {
    const d = docId ? docs.get(docId) : undefined;
    if (!d) {
      faltan.push(titulo);
      return 'falta';
    }
    if (imagenSirve(d.mime)) {
      try {
        imagenes.push({ titulo: `${titulo} · ${d.nombre}`, bytes: await almacen.leer(d.ruta) });
        return 'en la carpeta';
      } catch {
        faltan.push(`${titulo} (no se pudo leer el archivo)`);
        return 'falta';
      }
    }
    aparte.push({ id: d.id, nombre: d.nombre });
    return d.mime === 'application/xml' ? 'XML aparte' : 'PDF aparte';
  };

  const filasCompras: (string | number)[][] = [];
  for (const c of compras) {
    const titulo = `Compra ${fecha(c.fecha)} ${c.subasta ?? ''}${c.numero_factura ? ` factura ${c.numero_factura}` : ''}`.replace(/\s+/g, ' ');
    filasCompras.push([fecha(c.fecha), c.subasta ?? '—', c.numero_factura ?? '—', c.animales, colones(c.total), await adjuntar(c.documento_id, titulo)]);
  }
  const filasVentas: (string | number)[][] = [];
  for (const l of lotes) {
    const titulo = `Venta ${fecha(l.fecha)} ${l.subasta ?? ''}${l.nLiquidacion ? ` liquidación ${l.nLiquidacion}` : ''}`.replace(/\s+/g, ' ');
    filasVentas.push([fecha(l.fecha), l.subasta ?? '—', l.nLiquidacion ?? (l.estado === 'en_subasta' ? 'en subasta' : '—'), l.ventas.length,
      colones(l.liquidacion.monto), colones(l.liquidacion.comision), await adjuntar(docLote.get(l.id) ?? null, titulo)]);
  }

  // Las facturas electrónicas del mes (por su fecha de emisión), con su XML y la respuesta de Hacienda si está.
  const xmls = (await tx.query<{ fecha: string; tipo: string; consecutivo: string; emisor: string; total: number; tipo_cambio: number; estado: string | null;
    documento_id: string; respuesta_documento_id: string | null }>(
    `select to_char(fecha_emision at time zone 'America/Costa_Rica', 'YYYY-MM-DD') as fecha, tipo, consecutivo, emisor_nombre as emisor,
            total::float8 as total, tipo_cambio::float8 as tipo_cambio, estado_hacienda as estado, documento_id, respuesta_documento_id
       from facturas_electronicas where empresa_id = $1 and to_char(fecha_emision at time zone 'America/Costa_Rica', 'YYYY-MM') = $2
      order by fecha_emision, consecutivo`, [empresaId, mes])).rows;
  const idsXml = xmls.flatMap((x) => [x.documento_id, x.respuesta_documento_id]).filter((x): x is string => !!x);
  const nombresXml = new Map((idsXml.length ? (await tx.query<{ id: string; nombre: string }>(
    `select id, nombre from documentos where empresa_id = $1 and id = any($2::uuid[])`, [empresaId, idsXml])).rows : []).map((d) => [d.id, d.nombre]));
  for (const id of idsXml) {
    const nombre = nombresXml.get(id);
    if (nombre && !aparte.some((a) => a.id === id)) aparte.push({ id, nombre });
  }
  const TIPO_XML: Record<string, string> = { factura: 'Factura', tiquete: 'Tiquete', nota_credito: 'Nota de crédito', nota_debito: 'Nota de débito' };
  const filasXml = xmls.map((x) => [fecha(x.fecha), TIPO_XML[x.tipo] ?? x.tipo, x.emisor, x.consecutivo.slice(10).replace(/^0+/, ''),
    colones(redondear2(x.total * x.tipo_cambio)), x.estado === 'aceptado' ? 'aceptada' : x.estado === 'rechazado' ? 'rechazada' : '—']);

  const totalCompras = redondear2(compras.reduce((s, c) => s + c.total, 0));
  const totalVentas = redondear2(lotes.reduce((s, l) => s + l.liquidacion.monto, 0));
  const bytes = await armarPdf({
    titulo: `Compras y ventas · ${nombreMes(mes)}`,
    subtitulo: `${f.nombre}${f.canton ? ` · ${f.canton}` : ''} · para el contador`,
    secciones: [
      { titulo: 'Resumen', texto: [
        `Compras de ganado: ${compras.length} (${colones(totalCompras)})`,
        `Ventas: ${lotes.length} (${colones(totalVentas)} brutos)`,
        `Facturas dentro de esta carpeta: ${imagenes.length}. En PDF o XML aparte: ${aparte.length}. Sin factura guardada: ${faltan.length}.`,
        ...(xmls.length ? [`Facturas electrónicas (XML de Hacienda) del mes: ${xmls.length}.`] : []),
      ] },
      ...(filasCompras.length ? [{ titulo: 'Compras de ganado', columnas: ['Fecha', 'Subasta', 'Factura', 'Animales', 'Total', 'Factura en'], filas: filasCompras }] : []),
      ...(filasVentas.length ? [{ titulo: 'Ventas', columnas: ['Fecha', 'Subasta', 'Liquidación', 'Animales', 'Bruto', 'Comisión', 'Factura en'], filas: filasVentas }] : []),
      ...(filasXml.length ? [{ titulo: 'Facturas electrónicas (XML de Hacienda)', columnas: ['Fecha', 'Tipo', 'Emisor', 'Número', 'Total', 'Hacienda'], filas: filasXml }] : []),
      ...(aparte.length ? [{ titulo: 'Van aparte (PDF o XML original)', texto: aparte.map((d) => d.nombre) }] : []),
      ...(faltan.length ? [{ titulo: 'Sin factura guardada: buscar el papel', texto: faltan }] : []),
    ],
    pie: 'Generado por el agente de la finca con lo registrado. Los montos salen de lo anotado; la factura original manda.',
    imagenes,
  });
  return { nombre: `${slugFinca(f.nombre)}_carpeta_${mes.replace('-', '')}.pdf`, bytes, aparte, vacia: !compras.length && !lotes.length && !xmls.length };
}
