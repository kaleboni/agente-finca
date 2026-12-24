import type { Pesada } from '../calculos/ganado.js';
import { primeraPesa, type OrigenAnimal } from '../calculos/punto-de-partida.js';
import type { Tx } from '../tipos.js';

/**
 * Cómo llegó cada animal a la app, para saber desde dónde se mide lo que engorda: cargado con cargar_inventario (sin compra
 * ni línea de compra), migrado de la app vieja (su compra lo dice) o comprado. La fecha de carga es el día en que se
 * guardó (`creado_en`, lo pone la base), en Costa Rica.
 */
export async function origenesDePeso(tx: Tx, empresaId: string, animalIds: string[]): Promise<Map<string, OrigenAnimal>> {
  if (!animalIds.length) return new Map();
  return new Map((await tx.query<{ animal_id: string; cargado: boolean; migrado: boolean; fecha_carga: string; monto: number | null; precio_kg: number | null }>(
    `select a.id as animal_id, (a.compra_id is null and cl.id is null) as cargado,
            coalesce(c.obs like 'Migrada de la app vieja%', false) as migrado,
            to_char(a.creado_en at time zone 'America/Costa_Rica', 'YYYY-MM-DD') as fecha_carga, cl.monto, cl.precio_kg
       from animales a left join compra_lineas cl on cl.animal_id = a.id left join compras c on c.id = a.compra_id
      where a.empresa_id = $1 and a.id = any($2::uuid[])`, [empresaId, animalIds])).rows.map((r) => [r.animal_id, {
    cargado: r.cargado, migrado: r.migrado, fechaCarga: r.fecha_carga,
    lineaCompra: r.monto !== null && r.precio_kg !== null ? { monto: Number(r.monto), precioKg: Number(r.precio_kg) } : null,
  }]));
}

/**
 * La serie de pesos de cada animal (en el orden de las pesas), vista el día `hoy`: primero el punto de partida
 * (primeraPesa: el ingreso, el día en que se cargó o lo que dice la app vieja) y después sus pesas hasta hoy.
 */
export async function seriesDePeso(
  tx: Tx, empresaId: string, animales: { id: string; fechaIngreso: string; pesoIngresoKg: number }[], hoy: string,
): Promise<Map<string, Pesada[]>> {
  const pesas = new Map<string, Pesada[]>();
  for (const p of (await tx.query<{ animal_id: string; fecha: string; peso_kg: number }>(
    `select pl.animal_id, p.fecha, pl.peso_kg from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
      where pl.empresa_id = $1 and p.fecha <= $2 order by p.fecha, p.creado_en`, [empresaId, hoy])).rows) {
    pesas.set(p.animal_id, [...(pesas.get(p.animal_id) ?? []), { fecha: p.fecha, pesoKg: Number(p.peso_kg) }]);
  }
  const origenes = await origenesDePeso(tx, empresaId, animales.map((a) => a.id));
  return new Map(animales.map((a) => {
    const suyas = pesas.get(a.id) ?? [];
    const o = origenes.get(a.id) ?? { cargado: false, migrado: false, fechaCarga: a.fechaIngreso, lineaCompra: null };
    const { fecha, pesoKg } = primeraPesa({ ...o, fechaIngreso: a.fechaIngreso, pesoIngresoKg: Number(a.pesoIngresoKg), pesas: suyas, hoy });
    return [a.id, [{ fecha, pesoKg }, ...suyas]];
  }));
}
