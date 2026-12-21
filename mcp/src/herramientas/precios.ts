import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  CATEGORIAS_SUBASTA, enRango, NOMBRE_CATEGORIA, referenciaSubasta, tendencias, textoCambio, textoCategoria, textoRango,
  type CategoriaSubasta, type PrecioSubasta, type ReferenciaSubasta,
} from '../calculos/precios-subasta.js';
import { diasEntre } from '../calculos/ganado.js';
import { sumarDias } from '../calculos/retiro.js';
import { cargarAnimales } from '../dominio/cargar.js';
import { cargarPreciosSubasta, ultimoPrecioSubasta } from '../dominio/precios-subasta.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, buscarAnimalPorArete, LECTURA, normalizar, zFecha } from './comun.js';
import { colones, fecha, kg, tabla } from './formato.js';

const MAXIMO_DETALLE = 60;

/** Cómo se valora hoy un animal, en palabras. */
const ORIGEN_PRECIO: Record<string, string> = {
  animal: 'precio fijado a mano para ese animal', tipo: 'precio fijado a mano para su tipo', global: 'precio fijado a mano para todos',
  subasta: 'precio de subasta', compra: 'precio de compra (no hay otro)',
};

/** "Macho cebú 301–400 kg promedió ₡1 415 (entre ₡1 190 y ₡1 580) en 3 subastas hasta el 14/12/2026". */
export function textoReferencia(r: ReferenciaSubasta): string {
  const n = r.subastas.length;
  return `${textoCategoria(r)} promedió ${colones(r.precioKg)} (entre ${colones(r.precioMinKg)} y ${colones(r.precioMaxKg)}) `
    + `en ${n} ${n === 1 ? 'subasta' : 'subastas'} hasta el ${fecha(r.desde)}`;
}

export function registrarHerramientasPrecios(server: McpServer, ctx: Contexto): void {
  const empresaId = ctx.identidad.empresaId;

  agregar(server, ctx, 'precios_subasta', {
    description: 'Precios de las subastas de Costa Rica que la finca trae sola cada semana (₡/kg en pie): por categoría (sexo y tipo racial, '
      + 'como los publica la subasta), rango de peso y subasta, con el mínimo, el promedio y el máximo, y cómo se movieron en 4 semanas. '
      + 'Con un arete usa el sexo, la raza y el último peso de ese animal, y dice a qué precio se valora hoy. '
      + 'Úsela para comparar antes de armar un lote de venta o de fijar un precio.',
    inputSchema: {
      arete: z.string().min(1).optional().describe('Un animal de la finca: usa su sexo, raza y último peso'),
      categoria: z.enum(CATEGORIAS_SUBASTA).optional()
        .describe('Sexo y tipo racial: macho_cebu, hembra_cebu, macho_lechero, hembra_lechera, macho_europeo, hembra_europea, macho_bufalo o hembra_bufala'),
      pesoKg: z.number().positive().optional().describe('Solo el rango de peso donde cae este peso'),
      subasta: z.string().min(1).optional().describe('Parte del nombre de la subasta (Limonal, Maleco, Upala…)'),
      desde: zFecha.optional().describe('Por defecto, 4 semanas antes de «hasta»'),
      hasta: zFecha.optional().describe('Por defecto, hoy'),
    },
    annotations: LECTURA,
  }, async (args: { arete?: string; categoria?: CategoriaSubasta; pesoKg?: number; subasta?: string; desde?: string; hasta?: string }, tx) => {
    const hoy = ctx.hoy();
    const hasta = args.hasta ?? hoy;
    const desde = args.desde ?? sumarDias(hasta, -28);
    if (desde > hasta) throw new ErrorFinca('La fecha «desde» va después de «hasta».');

    let categoria = args.categoria ?? null;
    let pesoKg = args.pesoKg ?? null;
    const partes: string[] = [];
    let animal: { arete: string; categoria: CategoriaSubasta | null; pesoKg: number; precioKg: number | null; origen: string | null } | null = null;
    if (args.arete) {
      const buscado = await buscarAnimalPorArete(tx, empresaId, args.arete);
      const a = (await cargarAnimales(tx, empresaId, true, hoy)).find((x) => x.id === buscado.id)!;
      animal = { arete: a.arete, categoria: a.categoriaSubasta, pesoKg: a.pesoActualKg, precioKg: a.precioMercado?.precioKg ?? null, origen: a.precioMercado?.fuente ?? null };
      categoria ??= a.categoriaSubasta;
      pesoKg ??= a.pesoActualKg;
      if (!categoria) {
        throw new ErrorFinca(`No sé si el ${a.arete} es macho o hembra (su tipo es «${a.tipo}» y no tiene sexo anotado): dígame la categoría para buscar su precio.`);
      }
    }

    const quiere = (p: PrecioSubasta) => (!categoria || p.categoria === categoria) && (pesoKg === null || enRango(p, pesoKg))
      && (!args.subasta || normalizar(p.subasta).includes(normalizar(args.subasta)));
    const precios = (await cargarPreciosSubasta(tx, empresaId, sumarDias(desde, -28), hasta)).filter(quiere);
    const enFechas = precios.filter((p) => p.fecha >= desde);

    if (animal) {
      const ref = referenciaSubasta(categoria, pesoKg!, precios, hasta);
      partes.push(`El ${animal.arete} es ${NOMBRE_CATEGORIA[categoria!]} de ${kg(pesoKg!)} (último peso).`
        + (ref ? ` En subasta, ${textoReferencia(ref)}.` : ' No hay precios de subasta recientes de esa categoría y peso.')
        + (animal.precioKg !== null && animal.origen ? ` Hoy se valora a ${colones(animal.precioKg)}/kg (${ORIGEN_PRECIO[animal.origen] ?? animal.origen}).` : ''));
    }

    if (!enFechas.length) {
      const nunca = !(await ultimoPrecioSubasta(tx));
      partes.push(`No hay precios de subasta${categoria ? ` de ${NOMBRE_CATEGORIA[categoria]}` : ''}${pesoKg !== null ? ` de ${kg(pesoKg)}` : ''}`
        + `${args.subasta ? ` en «${args.subasta}»` : ''} entre el ${fecha(desde)} y el ${fecha(hasta)}.`
        + (nunca ? ' La finca todavía no tiene precios de subasta: la tarea semanal los trae los domingos en la noche.' : ''));
      return { texto: partes.join('\n\n'), datos: { desde, hasta, categoria, pesoKg, animal, resumen: [], precios: [] } };
    }

    // Una fila por categoría y rango: lo último de cada subasta en esas fechas, y cómo se movió en 4 semanas.
    const grupos = new Map<string, { categoria: CategoriaSubasta; pesoMinKg: number; pesoMaxKg: number }>();
    for (const p of enFechas) grupos.set(`${p.categoria}:${p.pesoMinKg}`, { categoria: p.categoria, pesoMinKg: p.pesoMinKg, pesoMaxKg: p.pesoMaxKg });
    const dias = diasEntre(desde, hasta);
    const resumen = [...grupos.values()]
      .sort((a, b) => CATEGORIAS_SUBASTA.indexOf(a.categoria) - CATEGORIAS_SUBASTA.indexOf(b.categoria) || a.pesoMinKg - b.pesoMinKg)
      .map((g) => {
        const medio = (g.pesoMinKg + g.pesoMaxKg) / 2 || 1;
        const ref = referenciaSubasta(g.categoria, medio, enFechas, hasta, dias)!;
        const t = tendencias(precios, [{ categoria: g.categoria, pesoKg: medio }], hasta)[0];
        return { ...g, precioKg: ref.precioKg, precioMinKg: ref.precioMinKg, precioMaxKg: ref.precioMaxKg, subastas: ref.subastas, ultima: ref.desde, cambio: t ? textoCambio(t) : null };
      });
    partes.push(`Precios de subasta del ${fecha(desde)} al ${fecha(hasta)} (₡/kg en pie; de cada subasta, su día más reciente):`,
      tabla(['Categoría', 'Peso', 'Promedio', 'Mínimo', 'Máximo', 'Subastas', 'Última', 'Cambio'], resumen.map((r) => [
        NOMBRE_CATEGORIA[r.categoria], textoRango(r), colones(r.precioKg), colones(r.precioMinKg), colones(r.precioMaxKg), r.subastas.length, fecha(r.ultima), r.cambio])));

    const detalle = [...enFechas].sort((a, b) => b.fecha.localeCompare(a.fecha) || a.subasta.localeCompare(b.subasta, 'es'));
    if (detalle.length <= MAXIMO_DETALLE) {
      partes.push('Detalle', tabla(['Fecha', 'Subasta', 'Categoría', 'Peso', 'Mínimo', 'Promedio', 'Máximo'], detalle.map((p) => [
        fecha(p.fecha), p.subasta, NOMBRE_CATEGORIA[p.categoria], textoRango(p), colones(p.precioMinKg), colones(p.precioKg), colones(p.precioMaxKg)])));
    } else {
      partes.push(`Son ${detalle.length} precios: pida una categoría, un peso o una subasta para ver el detalle.`);
    }
    return { texto: partes.join('\n\n'), datos: { desde, hasta, categoria, pesoKg, animal, resumen, precios: detalle.slice(0, 200) } };
  });
}
