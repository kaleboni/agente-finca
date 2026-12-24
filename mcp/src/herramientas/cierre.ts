import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { promedioLotes, type CierreAnimal } from '../calculos/cierre.js';
import { cierresDeLotes, type CierreDeLote } from '../dominio/cierre.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, normalizar, normalizarArete, zFecha } from './comun.js';
import { colones, fecha, kg, numero, tabla } from './formato.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Cuántos lotes liquidados anteriores entran en la comparación. */
const LOTES_COMPARACION = 5;
/** Cuántos animales salen en la tabla si no piden el detalle (los totales siempre son de todos). */
export const FILAS_TABLA = 15;

const plata = (n: number | null) => (n === null ? null : colones(n));
const kilos = (n: number | null) => (n === null ? null : kg(n));
const nombreLote = (l: CierreDeLote['lote']) => `${fecha(l.fecha)} ${l.subasta ? `en ${l.subasta}` : '(sin subasta)'}${l.nLiquidacion ? `, n.º ${l.nLiquidacion}` : ''}`;
/** «1 paca», «2,5 pacas», «3 unidades». */
const cantidad = (n: number, unidad: string) => `${numero(n)} ${n === 1 ? unidad : unidad.endsWith('d') ? `${unidad}es` : `${unidad}s`}`;
const lista = (xs: string[], max = 10) => xs.slice(0, max).join(', ') + (xs.length > max ? ` y ${xs.length - max} más` : '');

/** El lote que piden: por id o número de liquidación, por fecha o subasta, o el más reciente. */
function elegirLote(cierres: CierreDeLote[], args: { lote?: string; fecha?: string; subasta?: string }): CierreDeLote {
  if (args.lote) {
    const ref = args.lote.trim();
    const c = UUID.test(ref) ? cierres.find((x) => x.lote.id === ref)
      : cierres.find((x) => x.lote.nLiquidacion !== null && normalizar(x.lote.nLiquidacion) === normalizar(ref));
    if (!c) throw new ErrorFinca(`No encontré el lote ${ref}. Use el id del lote o su número de liquidación (vea historial_ventas).`);
    return c;
  }
  const buscada = args.subasta ? normalizar(args.subasta) : null;
  const candidatos = cierres.filter((x) => (!args.fecha || x.lote.fecha === args.fecha) && (!buscada || normalizar(x.lote.subasta ?? '').includes(buscada)));
  if (!candidatos.length) {
    const ultimos = cierres.slice(-5).reverse().map((x) => nombreLote(x.lote));
    throw new ErrorFinca(`No hay un lote ${args.fecha ? `del ${fecha(args.fecha)}` : ''}${args.subasta ? ` en ${args.subasta.trim()}` : ''}. Los últimos: ${ultimos.join('; ')}.`);
  }
  if (args.fecha && candidatos.length > 1) {
    const nombres = candidatos.map((x) => nombreLote(x.lote));
    const iguales = new Set(nombres).size < nombres.length;
    throw new ErrorFinca(`Ese día hay ${candidatos.length} lotes: ${candidatos.map((x, i) => `${nombres[i]}${iguales ? ` (id ${x.lote.id})` : ''}`).join('; ')}. `
      + `Diga ${iguales ? 'cuál (con el id del lote)' : 'la subasta o el número de liquidación'}.`);
  }
  return candidatos[candidatos.length - 1];
}

/** Otros lotes del mismo día que el elegido, cuando se eligió sin decir cuál (para avisar que hay más). */
function otrosDelDia(cierres: CierreDeLote[], c: CierreDeLote, args: { lote?: string; fecha?: string }): CierreDeLote[] {
  if (args.lote || args.fecha) return [];
  return cierres.filter((x) => x !== c && x.lote.fecha === c.lote.fecha);
}

/** El día de un punto de partida, para las notas: «T7 (desde el 05/01/2027)». */
const conFecha = (x: CierreAnimal) => `${x.arete} (desde el ${fecha(x.desde)})`;

/** Lo que no se pudo calcular o quedó incompleto, en palabras de la finca. */
function faltantes(c: CierreDeLote): string[] {
  const a = c.animales;
  const notas: string[] = [];
  const sinVenta = a.filter((x) => x.pesoVentaKg === null).map((x) => x.arete);
  const sinEntrada = a.filter((x) => x.pesoIngresoKg === null && x.sinPartida === null).map((x) => x.arete);
  if (sinVenta.length) notas.push(`Sin peso de venta: ${lista(sinVenta)}. No se sabe cuánto ganaron; anótelo con registrar_liquidacion_venta.`);
  if (sinEntrada.length) notas.push(`Sin peso de entrada: ${lista(sinEntrada)}. No se sabe cuánto ganaron.`);
  const porPartida = new Map<string, string[]>();
  for (const x of a) if (x.sinPartida !== null) porPartida.set(x.sinPartida, [...(porPartida.get(x.sinPartida) ?? []), x.arete]);
  for (const [motivo, aretes] of porPartida) {
    notas.push(`No se mide cuánto ganaron ${lista(aretes)}: ${motivo}. No cuentan en los kilos, el costo por kilo ni la conversión; la ganancia sí.`);
  }
  const cargados = a.filter((x) => x.origenPeso === 'carga');
  if (cargados.length) {
    notas.push(`Cargados con cargar_inventario después de entrar a la finca: ${lista(cargados.map(conFecha))}. Sus kilos ganados, el costo por kilo, `
      + 'los kilos de alimento y la conversión se cuentan desde el día en que se cargaron, con el peso que se anotó ese día (no se sabe cuánto '
      + 'pesaban al entrar); los días en finca, los costos en colones y la ganancia, desde que entraron.');
  }
  const deCompra = a.filter((x) => x.origenPeso === 'app_vieja');
  if (deCompra.length) {
    notas.push(`Migrados de la app vieja: ${lista(deCompra.map((x) => `${x.arete} (${kg(x.pesoIngresoKg ?? 0)})`))}. El peso de entrada sale de su compra `
      + '(monto ÷ ₡/kg), porque la ficha de la app vieja traía otro peso (el último).');
  }
  const desdePesa = a.filter((x) => x.origenPeso === 'pesa');
  if (desdePesa.length) {
    notas.push(`Migrados de la app vieja con el peso de entrada igual a su última pesa: ${lista(desdePesa.map(conFecha))}. Ese peso puede ser el último y no `
      + 'el de compra, así que sus kilos ganados, el costo por kilo, los kilos de alimento y la conversión se cuentan desde esa pesa.');
  }
  const noGanaron = a.filter((x) => x.kgGanados !== null && x.kgGanados <= 0).map((x) => `${x.arete} (${kg(x.kgGanados!)})`);
  if (noGanaron.length) notas.push(`No ganaron peso: ${lista(noGanaron)}. A esos no se les saca costo por kilo ganado ni conversión.`);
  const porMotivo = new Map<string, string[]>();
  for (const x of a) {
    if (x.sinConversion === null || x.sinConversion === 'faltan los pesos' || x.sinConversion === 'no ganó peso') continue;
    porMotivo.set(x.sinConversion, [...(porMotivo.get(x.sinConversion) ?? []), x.arete]);
  }
  if (porMotivo.size) {
    notas.push(`Sin conversión de alimento: ${[...porMotivo].map(([motivo, aretes]) => `${lista(aretes)}: ${motivo}`).join('; ')}.`);
  }
  const otras = new Map<string, { unidad: string; cantidad: number }>();
  for (const o of a.flatMap((x) => x.alimentoOtras)) {
    const t = otras.get(o.insumo) ?? { unidad: o.unidad, cantidad: 0 };
    t.cantidad += o.cantidad;
    otras.set(o.insumo, t);
  }
  if (otras.size) {
    notas.push(`El mixer también les dio ${[...otras].map(([insumo, o]) => `${cantidad(o.cantidad, o.unidad)} de ${insumo}`).join(', ')}, `
      + 'que no se cuentan como kilos porque no tienen peso anotado: los kilos de alimento y la conversión son solo de lo que va en kilos.');
  }
  if (c.alimentoSinCosto.length) {
    notas.push(`Algunos días del mixer ${c.alimentoSinCosto.join(', ')} no ${c.alimentoSinCosto.length === 1 ? 'tenía' : 'tenían'} costo: el alimento en colones quedó corto `
      + 'y la ganancia sale más alta. Anote el costo con registrar_costo_insumo.');
  }
  const sinCompra = a.filter((x) => x.sinCompra).map((x) => x.arete);
  if (sinCompra.length) notas.push(`Sin costo de compra anotado: ${lista(sinCompra)}. Su ganancia sale más alta de lo real.`);
  return notas;
}

/** Las filas de la tabla: los aretes que pidan, todos con `detalle`, o los primeros FILAS_TABLA. */
function filasPedidas(animales: CierreAnimal[], args: { detalle?: boolean; aretes?: string[] }): { filas: CierreAnimal[]; noEstan: string[] } {
  if (args.aretes?.length) {
    const pedidos = args.aretes.map((x) => x.trim()).filter(Boolean);
    const clave = (x: string) => normalizar(normalizarArete(x));
    const buscados = new Set(pedidos.map(clave));
    const filas = animales.filter((x) => buscados.has(clave(x.arete)));
    const hay = new Set(filas.map((x) => clave(x.arete)));
    return { filas, noEstan: pedidos.filter((x) => !hay.has(clave(x))) };
  }
  return { filas: args.detalle ? animales : animales.slice(0, FILAS_TABLA), noEstan: [] };
}

function filaAnimal(x: CierreAnimal): (string | number | null)[] {
  return [x.arete, x.dias, kilos(x.pesoIngresoKg), kilos(x.pesoVentaKg), kilos(x.kgGanados), x.kgPorDia === null ? null : numero(x.kgPorDia),
    colones(x.compra), colones(x.alimento), colones(x.otrosCostos), plata(x.costoKgGanado), kilos(x.alimentoKg),
    x.conversion === null ? null : numero(x.conversion), colones(x.ingreso), colones(x.ganancia), plata(x.gananciaPorDia)];
}

export function registrarHerramientasCierre(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'cierre_lote', {
    description: 'Cierre de un lote vendido, por animal y del lote: días en finca, kilos de entrada y de venta, kilos ganados y por día, compra, '
      + 'costos en finca (alimento del mixer y otros gastos), costo por kilo ganado (costos sin la compra ÷ kilos ganados), kilos de alimento '
      + 'del mixer y conversión (kilos de alimento ÷ kilos ganados, solo para los que pasaron todo el tiempo en el estabulado), ingreso y '
      + 'ganancia (la misma de la liquidación) y ganancia por día. Compara con el promedio de los lotes liquidados anteriores y dice qué falta. '
      + 'Si el lote no está liquidado, los kilos de venta, los kilos ganados, el costo por kilo, la conversión, el ingreso y la ganancia son estimados. '
      + `Por defecto, el lote más reciente. La tabla por animal trae los primeros ${FILAS_TABLA}; para los demás, detalle o aretes (los totales siempre son de todos).`,
    inputSchema: {
      lote: z.string().optional().describe('Id del lote o número de liquidación'),
      fecha: zFecha.optional().describe('Fecha del lote'),
      subasta: z.string().optional().describe('Subasta o lugar de la venta'),
      detalle: z.boolean().optional().describe(`Todos los animales en la tabla (por defecto, los primeros ${FILAS_TABLA})`),
      aretes: z.array(z.string().min(1)).max(100).optional().describe('Solo estos animales en la tabla'),
    },
    annotations: LECTURA,
  }, async (args: { lote?: string; fecha?: string; subasta?: string; detalle?: boolean; aretes?: string[] }, tx) => {
    const cierres = await cierresDeLotes(tx, empresaId);
    if (!cierres.length) return { texto: 'La finca todavía no tiene lotes de venta. El cierre sale cuando se vende un lote (crear_lote_venta).', datos: { loteId: null } };
    const c = elegirLote(cierres, args);
    const t = c.totales;
    const l = c.lote;
    const estimado = l.estado !== 'liquidado';
    const anteriores = cierres.slice(0, cierres.indexOf(c)).filter((x) => x.lote.estado === 'liquidado').slice(-LOTES_COMPARACION);
    const promedio = anteriores.length ? promedioLotes(anteriores.map((x) => x.totales)) : null;
    const notas = faltantes(c);
    const otros = otrosDelDia(cierres, c, args);
    const { filas, noEstan } = filasPedidas(c.animales, args);
    const est = estimado ? ' (estimado)' : '';

    const lineas = [
      `Cierre del lote del ${nombreLote(l)}: ${t.cabezas} ${t.cabezas === 1 ? 'animal' : 'animales'}, ${estimado ? 'en subasta (estimado)' : 'liquidado'}.`,
      ...(otros.length ? [`Ese mismo día hay ${otros.length === 1 ? 'otro lote' : `otros ${otros.length} lotes`}: ${otros.map((x) => nombreLote(x.lote)).join('; ')}. `
        + 'Este es el último que se anotó; para otro, pida el cierre con su número de liquidación o su subasta.'] : []),
      ...(estimado ? ['Ojo: el lote no está liquidado. Los kilos de venta, los kilos ganados, el costo por kilo, la conversión, el ingreso y la ganancia '
        + 'salen de los kilos y precios anotados al crearlo; cambian al registrar la liquidación.'] : []),
      '',
      `- Días en finca: ${t.diasPromedio === null ? '—' : numero(t.diasPromedio)} en promedio.`,
      t.kgGanados === null
        ? '- Kilos ganados: no se pueden calcular (faltan pesos).'
        : `- Kilos: entraron ${kg(t.pesoIngresoKg)} y salieron ${kg(t.pesoVentaKg)}; ganaron ${kg(t.kgGanados)}`
          + `${t.kgPorDia === null ? '' : ` (${numero(t.kgPorDia)} kg por cabeza por día)`}${est}`
          + `${t.conPesos < t.cabezas ? `, contando ${t.conPesos} de ${t.cabezas} animales con los dos pesos` : ''}.`,
      `- Costos en finca (sin la compra): ${colones(t.alimento)} de alimento del mixer y ${colones(t.otrosCostos)} de otros gastos = ${colones(t.costosFinca)}.`
        + (t.costoKgGanado === null ? '' : ` Cada kilo ganado costó ${colones(t.costoKgGanado)}${est}`
          + (t.costosMedidos !== t.costosFinca
            ? ` (${colones(t.costosMedidos)} ÷ ${kg(t.kgGanados!)}: los costos de los que tienen los dos pesos, desde que se les empezó a medir).`
            : '.')),
      t.alimentoKg > 0
        ? `- Alimento del mixer: ${kg(t.alimentoKg)}` + (t.conversion === null
          ? '; no se pudo sacar la conversión (vea lo que falta).'
          : `; conversión ${numero(t.conversion)} kg de alimento por kilo ganado${est} (${t.conConversion} de ${t.cabezas} animales).`)
        : '- Alimento del mixer: ninguno en kilos (no hay conversión).',
      `- Venta: ingreso ${colones(t.ingreso)} − comisión ${colones(t.comision)} − adelanto ${colones(t.adelanto)} − fletes ${colones(t.flete)} `
        + `− costos ${colones(t.costosFinca)} − compra ${colones(t.compra)} = ganancia ${colones(t.ganancia)}${estimado ? ' (estimada)' : ''}`
        + `${t.gananciaPorCabeza === null ? '' : `; ${colones(t.gananciaPorCabeza)} por cabeza`}`
        + `${t.gananciaPorDia === null ? '' : ` y ${colones(t.gananciaPorDia)} por cabeza por día`}.`,
      '',
      ...(filas.length ? [tabla(['Arete', 'Días', 'Kg entrada', 'Kg venta', 'Ganó', 'Kg/día', 'Compra', 'Alimento', 'Otros costos', '₡/kg ganado', 'Alimento kg',
        'Conversión', 'Ingreso', 'Ganancia', 'Por día'], filas.map(filaAnimal))] : []),
      ...(noEstan.length ? [`No están en este lote: ${lista(noEstan)}.`] : []),
      ...(filas.length < t.cabezas
        ? [`La tabla trae ${filas.length} de los ${t.cabezas} animales; los totales de arriba son de los ${t.cabezas}. `
          + 'Para ver los demás, pida el detalle completo o los aretes que quiera.']
        : []),
      ...(t.cabezas > 1 && (t.comision > 0 || t.adelanto > 0)
        ? ['Por animal, la comisión y el adelanto van en partes iguales por cabeza, como en la liquidación.'] : []),
      '',
      promedio
        ? `Contra ${promedio.lotes === 1 ? 'el lote liquidado anterior' : `el promedio de los ${promedio.lotes} lotes liquidados anteriores`}: `
          + ([
            { nombre: 'kilos por día', ahora: t.kgPorDia, antes: promedio.kgPorDia, f: numero },
            { nombre: 'costo por kilo ganado', ahora: t.costoKgGanado, antes: promedio.costoKgGanado, f: colones },
            { nombre: 'conversión', ahora: t.conversion, antes: promedio.conversion, f: numero },
            { nombre: 'ganancia por cabeza', ahora: t.gananciaPorCabeza, antes: promedio.gananciaPorCabeza, f: colones },
            { nombre: 'por cabeza por día', ahora: t.gananciaPorDia, antes: promedio.gananciaPorDia, f: colones },
          ] as { nombre: string; ahora: number | null; antes: number | null; f: (n: number) => string }[])
            .filter((x) => x.antes !== null)
            .map((x) => `${x.nombre} ${x.ahora === null ? '—' : x.f(x.ahora)} (antes ${x.f(x.antes!)})`).join('; ') + '.'
          + (estimado ? ' Lo de este lote es estimado.' : '')
        : 'No hay lotes liquidados anteriores para comparar.',
      ...(notas.length ? ['', 'Lo que falta o quedó incompleto:', ...notas.map((n) => `- ${n}`)] : []),
    ];
    return {
      texto: lineas.join('\n'),
      datos: {
        loteId: l.id, fecha: l.fecha, subasta: l.subasta, nLiquidacion: l.nLiquidacion, estado: l.estado, estimado,
        animales: filas, animalesEnLote: t.cabezas, totales: t, alimentoSinCosto: c.alimentoSinCosto,
        otrosLotesDelDia: otros.map((x) => ({ loteId: x.lote.id, subasta: x.lote.subasta, nLiquidacion: x.lote.nLiquidacion })),
        comparacion: promedio ? { lotes: anteriores.map((x) => ({ loteId: x.lote.id, fecha: x.lote.fecha, subasta: x.lote.subasta })), promedio } : null,
        faltantes: notas,
      },
    };
  });
}
