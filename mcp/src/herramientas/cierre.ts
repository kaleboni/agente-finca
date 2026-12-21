import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { promedioLotes, type CierreAnimal } from '../calculos/cierre.js';
import { cierresDeLotes, type CierreDeLote } from '../dominio/cierre.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, normalizar, zFecha } from './comun.js';
import { colones, fecha, kg, numero, tabla } from './formato.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Cuántos lotes liquidados anteriores entran en la comparación. */
const LOTES_COMPARACION = 5;

const plata = (n: number | null) => (n === null ? null : colones(n));
const kilos = (n: number | null) => (n === null ? null : kg(n));
const nombreLote = (l: CierreDeLote['lote']) => `${fecha(l.fecha)} en ${l.subasta ?? 'sin subasta'}${l.nLiquidacion ? `, n.º ${l.nLiquidacion}` : ''}`;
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
    throw new ErrorFinca(`Ese día hay ${candidatos.length} lotes: ${candidatos.map((x) => nombreLote(x.lote)).join('; ')}. Diga la subasta o el número de liquidación.`);
  }
  return candidatos[candidatos.length - 1];
}

/** Lo que no se pudo calcular o quedó incompleto, en palabras de la finca. */
function faltantes(c: CierreDeLote): string[] {
  const a = c.animales;
  const notas: string[] = [];
  const sinVenta = a.filter((x) => x.pesoVentaKg === null).map((x) => x.arete);
  const sinEntrada = a.filter((x) => x.pesoIngresoKg === null).map((x) => x.arete);
  if (sinVenta.length) notas.push(`Sin peso de venta: ${lista(sinVenta)}. No se sabe cuánto ganaron; anótelo con registrar_liquidacion_venta.`);
  if (sinEntrada.length) notas.push(`Sin peso de entrada: ${lista(sinEntrada)}. No se sabe cuánto ganaron.`);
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
      + 'Si el lote no está liquidado, el ingreso y la ganancia son estimados. Por defecto, el lote más reciente.',
    inputSchema: {
      lote: z.string().optional().describe('Id del lote o número de liquidación'),
      fecha: zFecha.optional().describe('Fecha del lote'),
      subasta: z.string().optional().describe('Subasta o lugar de la venta'),
    },
    annotations: LECTURA,
  }, async (args: { lote?: string; fecha?: string; subasta?: string }, tx) => {
    const cierres = await cierresDeLotes(tx, empresaId);
    if (!cierres.length) return { texto: 'La finca todavía no tiene lotes de venta. El cierre sale cuando se vende un lote (crear_lote_venta).', datos: { loteId: null } };
    const c = elegirLote(cierres, args);
    const t = c.totales;
    const l = c.lote;
    const estimado = l.estado !== 'liquidado';
    const anteriores = cierres.slice(0, cierres.indexOf(c)).filter((x) => x.lote.estado === 'liquidado').slice(-LOTES_COMPARACION);
    const promedio = anteriores.length ? promedioLotes(anteriores.map((x) => x.totales)) : null;
    const notas = faltantes(c);

    const lineas = [
      `Cierre del lote del ${nombreLote(l)}: ${t.cabezas} ${t.cabezas === 1 ? 'animal' : 'animales'}, ${estimado ? 'en subasta (estimado)' : 'liquidado'}.`,
      ...(estimado ? ['Ojo: el lote no está liquidado. El ingreso y la ganancia salen de los kilos y precios anotados al crearlo; cambian al registrar la liquidación.'] : []),
      '',
      `- Días en finca: ${t.diasPromedio === null ? '—' : numero(t.diasPromedio)} en promedio.`,
      t.kgGanados === null
        ? '- Kilos ganados: no se pueden calcular (faltan pesos).'
        : `- Kilos: entraron ${kg(t.pesoIngresoKg)} y salieron ${kg(t.pesoVentaKg)}; ganaron ${kg(t.kgGanados)}`
          + `${t.kgPorDia === null ? '' : ` (${numero(t.kgPorDia)} kg por cabeza por día)`}`
          + `${t.conPesos < t.cabezas ? `, contando ${t.conPesos} de ${t.cabezas} animales con los dos pesos` : ''}.`,
      `- Costos en finca (sin la compra): ${colones(t.alimento)} de alimento del mixer y ${colones(t.otrosCostos)} de otros gastos = ${colones(t.costosFinca)}.`
        + (t.costoKgGanado === null ? '' : ` Cada kilo ganado costó ${colones(t.costoKgGanado)}.`),
      t.alimentoKg > 0
        ? `- Alimento del mixer: ${kg(t.alimentoKg)}` + (t.conversion === null
          ? '; no se pudo sacar la conversión (vea lo que falta).'
          : `; conversión ${numero(t.conversion)} kg de alimento por kilo ganado (${t.conConversion} de ${t.cabezas} animales).`)
        : '- Alimento del mixer: ninguno en kilos (no hay conversión).',
      `- Venta: ingreso ${colones(t.ingreso)} − comisión ${colones(t.comision)} − adelanto ${colones(t.adelanto)} − fletes ${colones(t.flete)} `
        + `− costos ${colones(t.costosFinca)} − compra ${colones(t.compra)} = ganancia ${colones(t.ganancia)}${estimado ? ' (estimada)' : ''}`
        + `${t.gananciaPorCabeza === null ? '' : `; ${colones(t.gananciaPorCabeza)} por cabeza`}`
        + `${t.gananciaPorDia === null ? '' : ` y ${colones(t.gananciaPorDia)} por cabeza por día`}.`,
      '',
      tabla(['Arete', 'Días', 'Kg entrada', 'Kg venta', 'Ganó', 'Kg/día', 'Compra', 'Alimento', 'Otros costos', '₡/kg ganado', 'Alimento kg',
        'Conversión', 'Ingreso', 'Ganancia', 'Por día'], c.animales.map(filaAnimal)),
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
        : 'No hay lotes liquidados anteriores para comparar.',
      ...(notas.length ? ['', 'Lo que falta o quedó incompleto:', ...notas.map((n) => `- ${n}`)] : []),
    ];
    return {
      texto: lineas.join('\n'),
      datos: {
        loteId: l.id, fecha: l.fecha, subasta: l.subasta, nLiquidacion: l.nLiquidacion, estado: l.estado, estimado,
        animales: c.animales, totales: t, alimentoSinCosto: c.alimentoSinCosto,
        comparacion: promedio ? { lotes: anteriores.map((x) => ({ loteId: x.lote.id, fecha: x.lote.fecha, subasta: x.lote.subasta })), promedio } : null,
        faltantes: notas,
      },
    };
  });
}
