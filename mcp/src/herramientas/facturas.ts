import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { aColones, costoPorUnidad } from '../calculos/facturas.js';
import { redondear2 } from '../calculos/numeros.js';
import { NOMBRE_TIPO, type Comprobante, type RespuestaHacienda } from '../documentos/hacienda.js';
import { notaRecalculo, recalcularSiHaceFalta } from '../dominio/estabulado.js';
import { vincularDocumento, type TipoVinculo } from '../dominio/documentos.js';
import {
  aplicarNota, exigirNoRegistrada, facturaPorClave, guardarDestinos, guardarFactura, leerComprobante, leerDocumentoXml, posiblesDuplicados,
  recordarClasificacion, resumenDestinos, sugerencias, type DestinoRegistrado,
} from '../dominio/facturas.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, REGISTRO, zFecha } from './comun.js';
import { anotarGasto, CATEGORIAS } from './dinero.js';
import { colones, fecha, numero, tabla } from './formato.js';
import { anotarEntradaInsumo, UNIDADES } from './insumos.js';

const ESTADO: Record<string, string> = { aceptado: 'aceptada por Hacienda', rechazado: 'RECHAZADA por Hacienda' };

/** "₡12.500" o, si la factura es en dólares, "$20,00 (₡10.300)". */
function montoDe(monto: number, c: { moneda: string; tipoCambio: number }): string {
  if (c.moneda === 'CRC') return colones(monto);
  const enMoneda = new Intl.NumberFormat('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(monto);
  return `${c.moneda === 'USD' ? '$' : `${c.moneda} `}${enMoneda} (${colones(aColones(monto, c.tipoCambio))})`;
}

/** Facturas electrónicas de Hacienda (XML): leerlas tal cual y registrarlas en una sola tarjeta. */
export function registrarHerramientasFacturas(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'leer_factura_electronica', {
    description: 'Lee una factura electrónica de Hacienda en XML (factura, tiquete, nota de crédito o de débito; versiones 4.4 y 4.3) '
      + 'o la respuesta de Hacienda (aceptada o rechazada) con los datos exactos: emisor, fecha, líneas con CABYS, impuesto, totales, moneda y '
      + 'tipo de cambio. Dice si ya se registró y, por línea, lo que la finca decidió antes para ese proveedor (sugerencia). '
      + 'Úsela siempre antes de registrar_factura_electronica.',
    inputSchema: { documentoId: z.string().min(1).describe('Id del XML (viene en el mensaje del adjunto)') },
    annotations: LECTURA,
  }, async (args: { documentoId: string }, tx) => {
    const { documento, xml } = await leerDocumentoXml(tx, ctx.almacen, empresaId, args.documentoId);
    if (xml.clase === 'respuesta') return leerRespuesta(tx, documento.nombre, xml);
    return leerFactura(tx, xml);
  });

  async function leerRespuesta(tx: Parameters<typeof facturaPorClave>[0], nombre: string, r: RespuestaHacienda) {
    const f = await facturaPorClave(tx, empresaId, r.clave);
    const texto = [
      `${nombre} es la respuesta de Hacienda a la factura ${r.clave.slice(21, 41)}${r.emisorNombre ? ` de ${r.emisorNombre}` : ''}: ${ESTADO[r.estado]}.`,
      r.detalle ? `Detalle de Hacienda: ${r.detalle.slice(0, 400)}` : '',
      f ? (f.estadoHacienda === r.estado ? 'La factura ya está registrada y tiene guardada esta respuesta.'
        : 'La factura ya está registrada: al subir esta respuesta en el catálogo o en el chat queda guardada con ella.')
        : 'Esa factura todavía no está registrada: cuando la registre, pase también esta respuesta (respuestaId).',
    ].filter(Boolean).join('\n');
    return { texto, datos: { clase: 'respuesta', clave: r.clave, estado: r.estado, detalle: r.detalle, registrada: !!f } };
  }

  async function leerFactura(tx: Parameters<typeof facturaPorClave>[0], c: Comprobante) {
    const ya = await facturaPorClave(tx, empresaId, c.clave);
    const sug = await sugerencias(tx, empresaId, c);
    const duplicados = ya ? [] : await posiblesDuplicados(tx, empresaId, c.consecutivo);
    const filas = c.lineas.map((l) => {
      const s = sug.get(l.numero);
      const sugerido = !s ? '—' : s.destino === 'insumo' ? `insumo ${s.insumo}` : `gasto de ${s.categoria}`;
      return [l.numero, l.descripcion, l.cabys ?? (l.cargo ? 'otro cargo' : '—'), numero(l.cantidad), l.unidad, montoDe(l.total, c),
        s ? `${sugerido}${s.por === 'otro_proveedor' ? ' (otro proveedor)' : ''}` : '—'];
    });
    const original = c.tipo === 'nota_credito' || c.tipo === 'nota_debito'
      ? c.referencias.map((r) => r.numero).find((n): n is string => !!n && /^\d{50}$/.test(n)) : undefined;
    const registradaOriginal = original ? await facturaPorClave(tx, empresaId, original) : null;
    const texto = [
      `${NOMBRE_TIPO[c.tipo]} ${c.consecutivo} de ${c.emisor.nombre} (cédula ${c.emisor.cedula}), del ${fecha(c.fecha)}. Versión ${c.version}.`,
      c.moneda === 'CRC' ? '' : `En ${c.moneda}, tipo de cambio ${c.tipoCambio}: los montos se registran en colones con ese tipo de cambio.`,
      '',
      tabla(['Línea', 'Descripción', 'CABYS', 'Cantidad', 'Unidad', 'Total con impuesto', 'La vez pasada'], filas),
      '',
      `Impuesto: ${montoDe(c.totales.impuesto, c)}. Total: ${montoDe(c.totales.comprobante, c)}.`,
      ...c.referencias.map((r) => `Corrige: ${r.numero ?? 'documento sin número'}${r.razon ? ` (${r.razon})` : ''}.`),
      original ? (registradaOriginal && registradaOriginal.emisorCedula !== c.emisor.cedula
        ? `OJO: la factura que dice corregir (${registradaOriginal.consecutivo}) es de otro proveedor (${registradaOriginal.emisor}): esta nota no se puede registrar sobre ella.`
        : registradaOriginal ? `La factura que corrige está registrada (${resumenDestinos(registradaOriginal.destinos)}): al registrar la nota se ajustan esos registros.`
        : 'La factura que corrige NO está registrada aquí: hay que registrarla primero.') : '',
      ...c.avisos.map((a) => `Ojo: ${a}`),
      ...duplicados.map((d) => `Ojo: ya hay una ${d}; puede ser esta misma factura anotada a mano.`),
      ya ? `YA SE REGISTRÓ el ${fecha(ya.registradaEl)} (${resumenDestinos(ya.destinos)}): no se puede registrar otra vez.` : '',
      ya?.estadoHacienda ? `Hacienda: ${ESTADO[ya.estadoHacienda]}.` : '',
    ].join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return {
      texto,
      datos: {
        clase: 'comprobante', tipo: c.tipo, version: c.version, clave: c.clave, consecutivo: c.consecutivo, fecha: c.fecha,
        emisor: c.emisor, moneda: c.moneda, tipoCambio: c.tipoCambio,
        lineas: c.lineas.map((l) => ({ ...l, totalCrc: aColones(l.total, c.tipoCambio), sugerencia: sug.get(l.numero) ?? null })),
        totales: c.totales, totalCrc: aColones(c.totales.comprobante, c.tipoCambio), referencias: c.referencias, avisos: c.avisos,
        posiblesDuplicados: duplicados, registrada: ya ? { el: ya.registradaEl, destinos: ya.destinos, estadoHacienda: ya.estadoHacienda } : null,
      },
    };
  }

  agregar(server, ctx, 'registrar_factura_electronica', {
    description: 'Registra una factura electrónica de Hacienda (XML) en una sola tarjeta, con el documento vinculado: cada línea va a una entrada '
      + 'de insumo, a un gasto o se omite (no era de la finca). Una compra de ganado de subasta va con registrar_compra (con el XML como documentoId). '
      + 'Una nota de crédito o débito no lleva líneas: resta o suma en los registros de la factura que corrige. Si la factura ya se '
      + 'registró, no guarda nada. Los montos van en colones con lo pagado (impuesto incluido). Lea antes la factura con leer_factura_electronica.',
    inputSchema: {
      documentoId: z.string().min(1).describe('Id del XML de la factura'),
      respuestaId: z.string().optional().describe('Id del XML con la respuesta de Hacienda, si vino junto'),
      proveedor: z.string().min(1).describe('Nombre del emisor como viene en la factura (para la tarjeta)'),
      totalCrc: z.number().nonnegative().describe('Total de la factura en colones (se revisa contra el XML)'),
      fecha: zFecha.optional().describe('Fecha de la entrada o del gasto; por defecto, el día de la factura'),
      lineas: z.array(z.object({
        linea: z.number().int().min(1).describe('Número de línea de la factura'),
        descripcion: z.string().min(1).describe('Descripción de la línea como viene en la factura (para la tarjeta)'),
        montoCrc: z.number().nonnegative().describe('Total de la línea en colones, impuesto incluido (se revisa contra el XML)'),
        destino: z.enum(['insumo', 'gasto', 'omitir']),
        insumo: z.string().optional().describe('Destino insumo: el insumo de la finca'),
        unidad: z.enum(UNIDADES).optional().describe('Solo si el insumo es nuevo'),
        cantidad: z.number().positive().optional().describe('Destino insumo: unidades del insumo que entraron, si no es la cantidad de la factura (por ejemplo 20 sacos en vez de 920 kg)'),
        categoria: z.enum(CATEGORIAS).optional().describe('Destino gasto'),
        asignacion: z.enum(['general', 'zona', 'animales']).optional().describe('Destino gasto; por defecto general'),
        zona: z.string().optional(),
        aretes: z.array(z.string().min(1)).optional(),
      })).optional().describe('Todas las líneas de la factura, cada una una vez. En una nota de crédito o débito no van.'),
    },
    annotations: REGISTRO,
  }, async (args: {
    documentoId: string; respuestaId?: string; proveedor: string; totalCrc: number; fecha?: string;
    lineas?: { linea: number; descripcion: string; montoCrc: number; destino: 'insumo' | 'gasto' | 'omitir'; insumo?: string; unidad?: (typeof UNIDADES)[number];
      cantidad?: number; categoria?: (typeof CATEGORIAS)[number]; asignacion?: 'general' | 'zona' | 'animales'; zona?: string; aretes?: string[] }[];
  }, tx) => {
    const { xml: c } = await leerComprobante(tx, ctx.almacen, empresaId, args.documentoId);
    exigirNoRegistrada(await facturaPorClave(tx, empresaId, c.clave), c);
    const total = aColones(c.totales.comprobante, c.tipoCambio);
    if (Math.abs(total - args.totalCrc) > 1) {
      throw new ErrorFinca(`El total no cuadra: la factura dice ${colones(total)} y la tarjeta ${colones(args.totalCrc)}. No se guardó nada.`);
    }
    let respuesta: { xml: RespuestaHacienda; documentoId: string } | undefined;
    if (args.respuestaId) {
      const r = await leerDocumentoXml(tx, ctx.almacen, empresaId, args.respuestaId);
      if (r.xml.clase !== 'respuesta') throw new ErrorFinca('El segundo XML no es la respuesta de Hacienda. No se guardó nada.');
      if (r.xml.clave !== c.clave) throw new ErrorFinca('La respuesta de Hacienda es de otra factura (la clave no coincide). No se guardó nada.');
      respuesta = { xml: r.xml, documentoId: r.documento.id };
    }
    if (respuesta?.xml.estado === 'rechazado') {
      throw new ErrorFinca(`Hacienda rechazó esa factura: no se registra. Pídale al proveedor una nueva.${respuesta.xml.detalle ? ` (${respuesta.xml.detalle.slice(0, 200)})` : ''}`);
    }
    // La respuesta la puede haber subido otra persona: si no se puede vincular, igual queda guardada en la factura.
    const vincularRespuesta = async (id: string, tipo: TipoVinculo) => {
      try {
        await vincularDocumento(tx, empresaId, id, tipo, { xml: true });
      } catch (e) {
        if (!(e instanceof ErrorFinca)) throw e;
      }
    };
    const dia = args.fecha ?? c.fecha;
    const cabecera = `${NOMBRE_TIPO[c.tipo]} ${c.consecutivo} de ${c.emisor.nombre} (${fecha(c.fecha)}), ${montoDe(c.totales.comprobante, c)}`;
    const finHacienda = respuesta ? `\nHacienda: ${ESTADO[respuesta.xml.estado]}.` : '';

    if (c.tipo === 'nota_credito' || c.tipo === 'nota_debito') {
      if (args.lineas?.length) throw new ErrorFinca('Una nota de crédito o débito no lleva líneas: corrige los registros de la factura original. No se guardó nada.');
      const r = await aplicarNota(tx, ctx.identidad, c);
      await vincularDocumento(tx, empresaId, args.documentoId, tipoDocumentoDe(r.original.destinos), { xml: true });
      if (respuesta) await vincularRespuesta(respuesta.documentoId, tipoDocumentoDe(r.original.destinos));
      const facturaId = await guardarFactura(tx, empresaId, c, args.documentoId, respuesta);
      await guardarDestinos(tx, empresaId, facturaId, r.destinos);
      const recalculo = r.recalcularDesde ? notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, r.recalcularDesde), r.recalcularDesde) : '';
      return {
        texto: `${cabecera}, sobre la factura ${r.original.consecutivo}:\n${r.texto.map((t) => `• ${t}`).join('\n')}${finHacienda}${recalculo}`,
        datos: { facturaId, tipo: c.tipo, ajustes: r.destinos },
      };
    }

    const lineas = args.lineas ?? [];
    const numeros = new Set(c.lineas.map((l) => l.numero));
    const vistas = new Set<number>();
    for (const l of lineas) {
      if (!numeros.has(l.linea)) throw new ErrorFinca(`La factura no tiene línea ${l.linea}. No se guardó nada.`);
      if (vistas.has(l.linea)) throw new ErrorFinca(`La línea ${l.linea} viene dos veces. No se guardó nada.`);
      vistas.add(l.linea);
    }
    const faltan = [...numeros].filter((n) => !vistas.has(n));
    if (faltan.length) {
      throw new ErrorFinca(`Faltan ${faltan.length === 1 ? 'la línea' : 'las líneas'} ${faltan.join(', ')}: diga a dónde va cada una (o omítala). No se guardó nada.`);
    }
    if (lineas.every((l) => l.destino === 'omitir')) throw new ErrorFinca('Todas las líneas quedaron omitidas: no hay nada que registrar. No se guardó nada.');

    const tipoDoc: TipoVinculo = lineas.some((l) => l.destino === 'gasto') ? 'factura_gasto' : 'factura_insumo';
    await vincularDocumento(tx, empresaId, args.documentoId, tipoDoc, { xml: true });
    if (respuesta) await vincularRespuesta(respuesta.documentoId, tipoDoc);

    const destinos: DestinoRegistrado[] = [];
    const filas: (string | number)[][] = [];
    let hayInsumos = false;
    for (const pedido of [...lineas].sort((a, b) => a.linea - b.linea)) {
      const l = c.lineas.find((x) => x.numero === pedido.linea)!;
      const monto = aColones(l.total, c.tipoCambio);
      if (Math.abs(monto - pedido.montoCrc) > 1) {
        throw new ErrorFinca(`La línea ${l.numero} (${l.descripcion}) no cuadra: la factura dice ${colones(monto)} y la tarjeta ${colones(pedido.montoCrc)}. No se guardó nada.`);
      }
      if (pedido.destino === 'omitir') {
        destinos.push({ linea: l.numero, destino: 'omitida', tabla: null, registroId: null, monto });
        filas.push([l.numero, l.descripcion, colones(monto), 'omitida']);
        continue;
      }
      if (!(monto > 0)) throw new ErrorFinca(`La línea ${l.numero} (${l.descripcion}) viene en cero: omítala. No se guardó nada.`);
      if (pedido.destino === 'insumo') {
        if (!pedido.insumo) throw new ErrorFinca(`Diga a qué insumo va la línea ${l.numero} (${l.descripcion}). No se guardó nada.`);
        const cantidad = pedido.cantidad ?? l.cantidad;
        const costo = costoPorUnidad(monto, cantidad);
        const e = await anotarEntradaInsumo(tx, empresaId, {
          insumo: pedido.insumo, unidad: pedido.unidad, fecha: dia, cantidad, costoUnitario: costo,
          proveedor: c.emisor.nombre.slice(0, 200), numeroFactura: c.consecutivo, documentoId: args.documentoId,
        });
        await recordarClasificacion(tx, empresaId, c.emisor.cedula, l, { destino: 'insumo', insumoId: e.insumo.id });
        destinos.push({ linea: l.numero, destino: 'insumo', tabla: 'insumo_movimientos', registroId: e.mov, monto });
        filas.push([l.numero, l.descripcion, colones(monto), `${numero(cantidad)} ${e.insumo.unidad} de ${e.insumo.nombre} a ${colones(costo)} c/u`]);
        hayInsumos = true;
      } else {
        if (!pedido.categoria) throw new ErrorFinca(`Diga la categoría del gasto de la línea ${l.numero} (${l.descripcion}). No se guardó nada.`);
        const g = await anotarGasto(tx, ctx.identidad, {
          fecha: dia, categoria: pedido.categoria, monto, asignacion: pedido.asignacion ?? 'general', zona: pedido.zona, aretes: pedido.aretes,
          documentoId: args.documentoId, descripcion: `${l.descripcion} (${c.emisor.nombre}, factura ${c.consecutivo.slice(10).replace(/^0+/, '')})`.slice(0, 300),
        }, { vincular: false });
        await recordarClasificacion(tx, empresaId, c.emisor.cedula, l, { destino: 'gasto', categoria: pedido.categoria });
        destinos.push({ linea: l.numero, destino: 'gasto', tabla: 'gastos', registroId: g.datos.gastoId, monto });
        const reparto = g.datos.reparto ? ` (${g.datos.reparto.animales} animales)` : '';
        filas.push([l.numero, l.descripcion, colones(monto), `gasto de ${pedido.categoria}${reparto}`]);
      }
    }
    const facturaId = await guardarFactura(tx, empresaId, c, args.documentoId, respuesta);
    await guardarDestinos(tx, empresaId, facturaId, destinos);
    const recalculo = hayInsumos ? notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, dia), dia) : '';
    const registrado = redondear2(destinos.filter((d) => d.destino !== 'omitida').reduce((s, d) => s + d.monto, 0));
    return {
      texto: `${cabecera}, registrada el ${fecha(dia)}:\n\n${tabla(['Línea', 'Descripción', 'Monto', 'Quedó como'], filas)}\n\n`
        + `Registrado: ${colones(registrado)}${registrado !== total ? ` de ${colones(total)}` : ''}.${finHacienda}`
        + `\nLa próxima factura de ${c.emisor.nombre} llega con estas líneas ya clasificadas.${recalculo}`,
      datos: { facturaId, tipo: c.tipo, destinos, registrado },
    };
  });
}

/** Qué tipo de documento es la nota: el de su factura original. */
function tipoDocumentoDe(destinos: DestinoRegistrado[]): TipoVinculo {
  if (destinos.some((d) => d.destino === 'compra')) return 'factura_compra';
  if (destinos.some((d) => d.destino === 'gasto')) return 'factura_gasto';
  return 'factura_insumo';
}
