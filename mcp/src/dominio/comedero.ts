import { recetaAjustada, sugerirAjuste, type Lectura, type LecturaComedero, type LineaReceta, type LineaSugerida, type Sugerencia } from '../calculos/comedero.js';
import { sumarDias } from '../calculos/retiro.js';
import type { Tx } from '../tipos.js';
import { cabezasEnEstabulado } from './estabulado.js';

export interface ZonaEstabulado {
  id: string;
  nombre: string;
}

/** Las zonas del estabulado de la finca (las únicas con comedero que se lee). */
export async function zonasEstabulado(tx: Tx, empresaId: string): Promise<ZonaEstabulado[]> {
  return (await tx.query<ZonaEstabulado>(
    `select id, nombre from zonas where empresa_id = $1 and tipo = 'estabulado' order by nombre`, [empresaId])).rows;
}

export interface LecturaGuardada extends LecturaComedero {
  id: string;
  nota: string | null;
}

/** Las lecturas desde una fecha hasta hoy, de la más nueva a la más vieja. */
export async function lecturasDesde(tx: Tx, empresaId: string, desde: string, hasta: string): Promise<LecturaGuardada[]> {
  return (await tx.query<{ id: string; fecha: string; zona: string; lectura: Lectura; sobra_pct: number | null; nota: string | null }>(
    `select l.id, l.fecha, z.nombre as zona, l.lectura, l.sobra_pct, l.nota
       from lecturas_comedero l join zonas z on z.id = l.zona_id
      where l.empresa_id = $1 and l.fecha between $2 and $3
      order by l.fecha desc, z.nombre`, [empresaId, desde, hasta])).rows
    .map((f) => ({ id: f.id, fecha: f.fecha, zona: f.zona, lectura: f.lectura, sobraPct: f.sobra_pct, nota: f.nota }));
}

export type EstadoComedero =
  | { estado: 'sin_estabulado' }
  | { estado: 'sin_receta' }
  | { estado: 'sin_animales'; recetaDesde: string }
  | { estado: 'listo'; recetaDesde: string; cabezas: number; sugerencia: Sugerencia; lineas: LineaSugerida[] };

/**
 * Lo que hace falta para sugerir: receta vigente hoy, cabezas en el estabulado y las lecturas de las últimas semanas.
 * Si no hay receta o animales, lo dice en vez de sugerir.
 */
export async function sugerenciaComedero(tx: Tx, empresaId: string, hoy: string): Promise<EstadoComedero> {
  if (!(await zonasEstabulado(tx, empresaId)).length) return { estado: 'sin_estabulado' };
  const receta = (await tx.query<{ id: string; vigente_desde: string }>(
    `select id, vigente_desde from recetas where empresa_id = $1 and vigente_desde <= $2 order by vigente_desde desc limit 1`,
    [empresaId, hoy])).rows[0];
  if (!receta) return { estado: 'sin_receta' };
  const cabezas = await cabezasEnEstabulado(tx, empresaId, hoy);
  if (!cabezas) return { estado: 'sin_animales', recetaDesde: receta.vigente_desde };
  const lineas = (await tx.query<{ insumo: string; unidad: string; cantidad_diaria: number }>(
    `select i.nombre as insumo, i.unidad, rl.cantidad_diaria from receta_lineas rl join insumos i on i.id = rl.insumo_id
      where rl.empresa_id = $1 and rl.receta_id = $2 order by rl.cantidad_diaria desc, i.nombre`, [empresaId, receta.id])).rows
    .map((l): LineaReceta => ({ insumo: l.insumo, unidad: l.unidad, cantidadDiaria: Number(l.cantidad_diaria) }));
  // 30 días alcanzan: la racha más larga que importa es de 3.
  const lecturas = await lecturasDesde(tx, empresaId, sumarDias(hoy, -30), hoy);
  const sugerencia = sugerirAjuste(lecturas, receta.vigente_desde, hoy);
  return { estado: 'listo', recetaDesde: receta.vigente_desde, cabezas, sugerencia, lineas: recetaAjustada(lineas, sugerencia.pct) };
}
