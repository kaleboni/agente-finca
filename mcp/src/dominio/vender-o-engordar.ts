import { parametrosVenta } from '../calculos/dinero.js';
import { diasEntre } from '../calculos/ganado.js';
import { redondear2 } from '../calculos/numeros.js';
import { DIAS_VIGENCIA_SUBASTA, type CategoriaSubasta, type PrecioSubasta } from '../calculos/precios-subasta.js';
import { pesoVentaDe, tendenciaPeso, type PesoVenta, type Tendencia } from '../calculos/pronosticos.js';
import { sumarDias } from '../calculos/retiro.js';
import type { Tx } from '../tipos.js';
import { cargarAnimales } from './cargar.js';
import { costoCabezaDiaEstabulado } from './estabulado.js';
import { cargarPreciosSubasta } from './precios-subasta.js';
import { pesosVentaDe } from './pronosticos.js';
import { cargarLotes, ventasLiquidadas } from './ventas.js';

/** Los gastos anotados a cada animal se promedian en estos días (o desde que entró, contando al menos MINIMO_DIAS_GASTOS). */
export const DIAS_GASTOS = 90;
const MINIMO_DIAS_GASTOS = 30;
const FIJADO_A_MANO = new Set(['animal', 'tipo', 'global']);

export interface CostoDia {
  /** Alimento del estabulado por cabeza al día (últimos 7 días); null si no está en el estabulado o no hay mezclas. */
  alimento: number | null;
  /** Promedio por día de los gastos anotados a ese animal (vacunas, desparasitante…); null si no tiene. */
  gastos: number | null;
  /** La suma; null si no hay ninguno de los dos. */
  porDia: number | null;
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
  /** ₡/kg fijado a mano para él, su tipo o todos; null si no hay (se usa la subasta). */
  precioFijadoKg: number | null;
  costo: CostoDia;
}

export interface DatosVenta {
  animales: AnimalVenta[];
  subastas: PrecioSubasta[];
  comisionPct: number;
  flete: number;
  /** Alimento del estabulado por cabeza al día; null si no hubo mezclas en 7 días. */
  alimentoDia: number | null;
  pesos: PesoVenta[];
}

/**
 * Todo lo que hace falta para decidir si vender o seguir engordando, para cada animal en finca: peso de hoy y ritmo,
 * categoría de subasta, precio fijado, costo por día, y la comisión y el flete de las últimas ventas. Solo con plata.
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
      where empresa_id = $1 and concepto = 'gasto' and fecha between $2 and $3 group by animal_id`,
    [empresaId, sumarDias(hoy, -(DIAS_GASTOS - 1)), hoy])).rows.map((g) => [g.animal_id, Number(g.total)]));
  const pesos = await pesosVentaDe(tx, empresaId);
  const { comisionPct, fletePromedio } = parametrosVenta(ventasLiquidadas(await cargarLotes(tx, empresaId)));
  const subastas = await cargarPreciosSubasta(tx, empresaId, sumarDias(hoy, -DIAS_VIGENCIA_SUBASTA), hoy);

  const animales = enFinca.map((a): AnimalVenta => {
    const tendencia = tendenciaPeso([{ fecha: a.fechaIngreso, pesoKg: Number(a.pesoIngresoKg) }, ...(pesas.get(a.id) ?? [])], hoy);
    const engorda = tendencia.kgDia !== null && tendencia.kgDia > 0;
    const pesoHoyKg = redondear2(tendencia.ultimoPesoKg + (engorda ? tendencia.kgDia! * diasEntre(tendencia.ultimaFecha, hoy) : 0));
    const alimento = a.zonaId && estabulado.has(a.zonaId) ? alimentoDia : null;
    const total = gastos.get(a.id) ?? 0;
    const dias = Math.max(MINIMO_DIAS_GASTOS, Math.min(DIAS_GASTOS, a.diasEnFinca));
    const gastosDia = total > 0 ? redondear2(total / dias) : null;
    return {
      id: a.id, arete: a.arete, tipo: a.tipo, zona: a.zona, zonaId: a.zonaId, categoria: a.categoriaSubasta, tendencia, pesoHoyKg,
      pesoVenta: pesoVentaDe(a.tipo, pesos),
      precioFijadoKg: a.precioMercado && FIJADO_A_MANO.has(a.precioMercado.fuente) ? Number(a.precioMercado.precioKg) : null,
      costo: {
        alimento, gastos: gastosDia,
        porDia: alimento === null && gastosDia === null ? null : redondear2((alimento ?? 0) + (gastosDia ?? 0)),
      },
    };
  });
  return { animales, subastas, comisionPct, flete: fletePromedio, alimentoDia, pesos };
}
