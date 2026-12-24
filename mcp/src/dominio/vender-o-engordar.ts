import { parametrosVenta } from '../calculos/dinero.js';
import { diasEntre } from '../calculos/ganado.js';
import { redondear2 } from '../calculos/numeros.js';
import { DIAS_VIGENCIA_SUBASTA, type CategoriaSubasta, type PrecioSubasta } from '../calculos/precios-subasta.js';
import { pesoVentaDe, tendenciaPeso, type PesoVenta, type Tendencia } from '../calculos/pronosticos.js';
import { retiroDe, sumarDias, type RetiroAnimal } from '../calculos/retiro.js';
import type { Tx } from '../tipos.js';
import { cargarAnimales } from './cargar.js';
import { costoCabezaDiaEstabulado } from './estabulado.js';
import { cargarPreciosSubasta } from './precios-subasta.js';
import { pesosVentaDe } from './pronosticos.js';
import { retirosDeEmpresa } from './retiro.js';
import { cargarLotes, ventasLiquidadas } from './ventas.js';

/**
 * Los gastos anotados a cada animal (vacunas, desparasitante…) son de una sola vez: no se cuentan como si se repitieran
 * cada día. Se reparten en todos los días que lleva en la finca, y al menos en estos, para que un gasto de la entrada en un
 * animal recién llegado no parezca diario. Así se tiene lo que se le ha gastado en promedio por día de estadía.
 */
export const DIAS_MINIMOS_GASTOS = 90;
const FIJADO_A_MANO = new Set(['animal', 'tipo', 'global']);

export interface CostoDia {
  /** Alimento del estabulado por cabeza al día (últimos 7 días); null si no está en el estabulado o no hay mezclas. */
  alimento: number | null;
  /** Gastos anotados a ese animal repartidos en sus días en la finca (al menos DIAS_MINIMOS_GASTOS); null si no tiene. */
  gastos: number | null;
  /** La suma; null si no hay ninguno de los dos. */
  porDia: number | null;
  /** Qué falta para tener el costo por día completo; null si está completo (estabulado con alimento de los últimos 7 días). */
  falta: string | null;
}

export interface AnimalVenta {
  id: string;
  arete: string;
  tipo: string;
  zona: string | null;
  zonaId: string | null;
  categoria: CategoriaSubasta | null;
  tendencia: Tendencia;
  /** La última pesa más lo que engordó desde entonces a su ritmo (si engorda). */
  pesoHoyKg: number;
  pesoVenta: PesoVenta | null;
  /** ₡/kg fijado a mano para él, su tipo o todos, y desde cuándo; null si no hay (se usa la subasta). */
  precioFijadoKg: number | null;
  precioFijadoDesde: string | null;
  costo: CostoDia;
  /** Estado de retiro hoy (libre si nada lo detiene), con la misma regla que crear_lote_venta. */
  retiro: RetiroAnimal;
}

export interface DatosVenta {
  animales: AnimalVenta[];
  subastas: PrecioSubasta[];
  comisionPct: number;
  flete: number;
  /** Si salen de ventas liquidadas o son los de por defecto (3,5 % de comisión, ₡0 de flete). */
  comisionDeVentas: boolean;
  fleteDeVentas: boolean;
  /** Alimento del estabulado por cabeza al día; null si no hubo mezclas en 7 días. */
  alimentoDia: number | null;
  pesos: PesoVenta[];
}

/**
 * Todo lo que hace falta para decidir si vender o seguir engordando, para cada animal en finca: peso de hoy y ritmo,
 * categoría de subasta, precio fijado, costo por día, retiro, y la comisión y el flete de las últimas ventas. Solo con plata.
 */
export async function datosVentaDeEmpresa(tx: Tx, empresaId: string, hoy: string): Promise<DatosVenta> {
  const enFinca = (await cargarAnimales(tx, empresaId, true, hoy)).filter((a) => a.estado === 'en_finca');
  const pesas = new Map<string, { fecha: string; pesoKg: number }[]>();
  for (const p of (await tx.query<{ animal_id: string; fecha: string; peso_kg: number }>(
    `select pl.animal_id, p.fecha, pl.peso_kg from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
      where pl.empresa_id = $1 and p.fecha <= $2 order by p.fecha, p.creado_en`, [empresaId, hoy])).rows) {
    pesas.set(p.animal_id, [...(pesas.get(p.animal_id) ?? []), { fecha: p.fecha, pesoKg: Number(p.peso_kg) }]);
  }
  const estabulado = new Set((await tx.query<{ id: string }>(
    `select id from zonas where empresa_id = $1 and tipo = 'estabulado'`, [empresaId])).rows.map((z) => z.id));
  const alimentoDia = enFinca.some((a) => a.zonaId && estabulado.has(a.zonaId)) ? await costoCabezaDiaEstabulado(tx, empresaId, hoy) : null;
  const gastos = new Map((await tx.query<{ animal_id: string; total: number }>(
    `select animal_id, sum(monto)::float8 as total from costos_animal
      where empresa_id = $1 and concepto = 'gasto' and fecha <= $2 group by animal_id`,
    [empresaId, hoy])).rows.map((g) => [g.animal_id, Number(g.total)]));
  const pesos = await pesosVentaDe(tx, empresaId);
  const liquidadas = ventasLiquidadas(await cargarLotes(tx, empresaId));
  const { comisionPct, fletePromedio } = parametrosVenta(liquidadas);
  // Las mismas que mira parametrosVenta: las 20 últimas.
  const ultimas = [...liquidadas].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 20);
  const retiros = await retirosDeEmpresa(tx, empresaId, hoy, enFinca.map((a) => a.id));
  const subastas = await cargarPreciosSubasta(tx, empresaId, sumarDias(hoy, -DIAS_VIGENCIA_SUBASTA), hoy);

  const animales = enFinca.map((a): AnimalVenta => {
    const tendencia = tendenciaPeso([{ fecha: a.fechaIngreso, pesoKg: Number(a.pesoIngresoKg) }, ...(pesas.get(a.id) ?? [])], hoy);
    const engorda = tendencia.kgDia !== null && tendencia.kgDia > 0;
    const fijado = a.precioMercado !== undefined && FIJADO_A_MANO.has(a.precioMercado.fuente);
    const pesoHoyKg = redondear2(tendencia.ultimoPesoKg + (engorda ? tendencia.kgDia! * diasEntre(tendencia.ultimaFecha, hoy) : 0));
    const enEstabulado = a.zonaId !== null && estabulado.has(a.zonaId);
    const alimento = enEstabulado ? alimentoDia : null;
    const total = gastos.get(a.id) ?? 0;
    const gastosDia = total > 0 ? redondear2(total / Math.max(DIAS_MINIMOS_GASTOS, a.diasEnFinca)) : null;
    const falta = enEstabulado
      ? alimento === null ? 'está en el estabulado pero no hay mezclas del mixer en los últimos 7 días: falta el costo del alimento' : null
      : gastosDia === null
        ? 'no se sabe cuánto cuesta tenerlo al día: en potrero no se anotan el pasto, la planilla ni el alquiler'
        : 'del costo por día solo están sus gastos anotados: en potrero no se anotan el pasto, la planilla ni el alquiler';
    return {
      id: a.id, arete: a.arete, tipo: a.tipo, zona: a.zona, zonaId: a.zonaId, categoria: a.categoriaSubasta, tendencia, pesoHoyKg,
      pesoVenta: pesoVentaDe(a.tipo, pesos),
      precioFijadoKg: fijado ? Number(a.precioMercado!.precioKg) : null,
      precioFijadoDesde: fijado ? a.precioMercado!.desde : null,
      costo: {
        alimento, gastos: gastosDia, falta,
        porDia: alimento === null && gastosDia === null ? null : redondear2((alimento ?? 0) + (gastosDia ?? 0)),
      },
      retiro: retiroDe(retiros, a.id),
    };
  });
  return {
    animales, subastas, comisionPct, flete: fletePromedio, alimentoDia, pesos,
    comisionDeVentas: ultimas.some((v) => v.comisionPct !== null), fleteDeVentas: ultimas.length > 0,
  };
}
