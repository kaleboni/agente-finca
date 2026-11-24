import { repartir } from '../calculos/dinero.js';
import { ubicacionActual } from '../calculos/ganado.js';
import { costoMezcla, costoPromedio, type CostoMezcla } from '../calculos/insumos.js';
import type { Tx } from '../tipos.js';
import { cargarMovimientos } from './cargar.js';

const DIA_MS = 86_400_000;
const siguiente = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + DIA_MS).toISOString().slice(0, 10);

/** Animales en finca ese día dentro de una zona de tipo estabulado. Un animal vendido o muerto deja de contar desde su salida. */
async function animalesEstabulados(tx: Tx, empresaId: string) {
  const zonas = new Set((await tx.query<{ id: string }>(
    `select id from zonas where empresa_id = $1 and tipo = 'estabulado'`, [empresaId])).rows.map((z) => z.id));
  const movs = await cargarMovimientos(tx, empresaId);
  const salida = new Map<string, string>();
  for (const m of movs) if ((m.motivo === 'venta' || m.motivo === 'muerte') && (salida.get(m.animalId) ?? '') < m.fecha) salida.set(m.animalId, m.fecha);
  const fueraSinSalida = new Set((await tx.query<{ id: string }>(
    `select id from animales where empresa_id = $1 and estado <> 'en_finca'`, [empresaId])).rows
    .map((a) => a.id).filter((id) => !salida.has(id)));
  const zonaUnica = zonas.size === 1 ? [...zonas][0] : null;
  return {
    zonaUnica,
    en: (fecha: string) => [...ubicacionActual(movs, fecha)]
      .filter(([animal, zona]) => zona !== null && zonas.has(zona) && !fueraSinSalida.has(animal))
      .map(([animal]) => animal),
  };
}

/** Costo unitario promedio de cada insumo con lo comprado hasta esa fecha (null si nada tiene costo). */
async function costosHasta(tx: Tx, empresaId: string, insumoIds: string[], fecha: string): Promise<Map<string, number | null>> {
  const compras = (await tx.query<{ insumo_id: string; cantidad: number; costo_unitario: number }>(
    `select m.insumo_id, m.cantidad, c.costo_unitario from insumo_compras c join insumo_movimientos m on m.id = c.movimiento_id
      where c.empresa_id = $1 and m.fecha <= $2 and m.insumo_id = any($3)`, [empresaId, fecha, insumoIds])).rows;
  return new Map(insumoIds.map((id) => [id, costoPromedio(compras.filter((c) => c.insumo_id === id)
    .map((c) => ({ cantidad: c.cantidad, costoUnitario: c.costo_unitario })))]));
}

/**
 * Aplica la receta del mixer a cada día pendiente hasta `hasta`: desde el día siguiente a la última mezcla
 * (o desde la primera receta). Cada día crea la mezcla, una salida por insumo y el costo de alimento de cada animal.
 * Un día sin animales en el estabulado no gasta nada. Correrlo dos veces no duplica.
 */
export async function aplicarRecetasPendientes(tx: Tx, empresaId: string, hasta: string): Promise<{ fecha: string; cabezas: number; costo: CostoMezcla }[]> {
  const recetas = (await tx.query<{ id: string; vigente_desde: string }>(
    `select id, vigente_desde from recetas where empresa_id = $1 order by vigente_desde`, [empresaId])).rows;
  if (!recetas.length) return [];
  const ultima = (await tx.query<{ f: string | null }>(`select max(fecha) as f from mezclas where empresa_id = $1`, [empresaId])).rows[0].f;
  let dia = ultima && ultima >= recetas[0].vigente_desde ? siguiente(ultima) : recetas[0].vigente_desde;
  const lineas = (await tx.query<{ receta_id: string; insumo_id: string; nombre: string; cantidad_diaria: number }>(
    `select rl.receta_id, rl.insumo_id, i.nombre, rl.cantidad_diaria from receta_lineas rl join insumos i on i.id = rl.insumo_id
      where rl.empresa_id = $1`, [empresaId])).rows;
  const nombres = new Map(lineas.map((l) => [l.insumo_id, l.nombre]));
  const estabulado = await animalesEstabulados(tx, empresaId);
  const hechas = new Set((await tx.query<{ fecha: string }>(`select fecha from mezclas where empresa_id = $1`, [empresaId])).rows.map((m) => m.fecha));

  const aplicadas: { fecha: string; cabezas: number; costo: CostoMezcla }[] = [];
  for (; dia <= hasta; dia = siguiente(dia)) {
    if (hechas.has(dia)) continue;
    const receta = [...recetas].reverse().find((r) => r.vigente_desde <= dia)!;
    const animales = estabulado.en(dia);
    if (!animales.length) continue;
    const deLaReceta = lineas.filter((l) => l.receta_id === receta.id);
    const costo = costoMezcla(deLaReceta.map((l) => ({ insumoId: l.insumo_id, cantidad: l.cantidad_diaria })),
      await costosHasta(tx, empresaId, deLaReceta.map((l) => l.insumo_id), dia));
    const sinCosto = costo.sinCosto.map((id) => nombres.get(id) ?? id);
    const mezclaId = (await tx.query<{ id: string }>(
      `insert into mezclas (empresa_id, fecha, receta_id, cabezas, sin_costo) values ($1, $2, $3, $4, $5) returning id`,
      [empresaId, dia, receta.id, animales.length, sinCosto])).rows[0].id;
    for (const l of deLaReceta) {
      await tx.query(
        `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad, zona_id, mezcla_id) values ($1, $2, $3, 'salida', $4, $5, $6)`,
        [empresaId, l.insumo_id, dia, l.cantidad_diaria, estabulado.zonaUnica, mezclaId]);
    }
    const parte = repartir(costo.total, animales.length);
    if (parte > 0) {
      for (const animal of animales) {
        await tx.query(
          `insert into costos_animal (empresa_id, animal_id, fecha, concepto, monto, mezcla_id) values ($1, $2, $3, 'alimento_estabulado', $4, $5)`,
          [empresaId, animal, dia, parte, mezclaId]);
      }
    }
    aplicadas.push({ fecha: dia, cabezas: animales.length, costo: { ...costo, sinCosto } });
  }
  return aplicadas;
}

/**
 * Anula la mezcla de un día: devuelve los insumos y quita el costo de alimento de ese día.
 * La mezcla queda marcada con 0 cabezas para que el día no se vuelva a aplicar. Devuelve false si no había mezcla.
 */
export async function anularMezcla(tx: Tx, empresaId: string, fecha: string): Promise<boolean> {
  const m = (await tx.query<{ id: string; cabezas: number }>(
    `select id, cabezas from mezclas where empresa_id = $1 and fecha = $2`, [empresaId, fecha])).rows[0];
  if (!m || m.cabezas === 0) return false;
  await tx.query(`delete from insumo_movimientos where empresa_id = $1 and mezcla_id = $2`, [empresaId, m.id]);
  await tx.query(`delete from costos_animal where empresa_id = $1 and mezcla_id = $2`, [empresaId, m.id]);
  await tx.query(`update mezclas set cabezas = 0, sin_costo = '{}' where id = $1`, [m.id]);
  return true;
}
