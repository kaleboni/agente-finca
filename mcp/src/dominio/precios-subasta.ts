import type { CategoriaSubasta, PrecioSubasta } from '../calculos/precios-subasta.js';
import type { Tx } from '../tipos.js';

const clave = (p: PrecioSubasta) => `${p.fecha}|${p.subasta}|${p.categoria}|${p.pesoMinKg}|${p.pesoMaxKg}`;

/** Sin repetidos (dos páginas del historial pueden traer la misma fila): queda la última que llegó. */
export function sinRepetidos(precios: PrecioSubasta[]): PrecioSubasta[] {
  return [...new Map(precios.map((p) => [clave(p), p])).values()];
}

/**
 * Guarda los precios de subasta en referencias_precio de la finca, como el sistema (origen 'automatico').
 * La misma subasta, día, categoría y rango no se repite: si cambió, se actualiza. Devuelve cuántos son nuevos y
 * cuántos cambiaron.
 */
export async function guardarPreciosSubasta(tx: Tx, empresaId: string, precios: PrecioSubasta[]): Promise<{ nuevos: number; actualizados: number }> {
  const lista = sinRepetidos(precios);
  if (!lista.length) return { nuevos: 0, actualizados: 0 };
  const filas = (await tx.query<{ nuevo: boolean }>(
    `insert into referencias_precio (empresa_id, fecha, fuente, lugar, tipo, base, precio_kg, origen, categoria, peso_min_kg, peso_max_kg, precio_min_kg, precio_max_kg)
     select $1, f, 'subasta', l, null, 'en_pie', p, 'automatico', c, mn, mx, pmin, pmax
       from unnest($2::date[], $3::text[], $4::numeric[], $5::text[], $6::int[], $7::int[], $8::numeric[], $9::numeric[]) as x(f, l, p, c, mn, mx, pmin, pmax)
     on conflict (empresa_id, fecha, lugar, categoria, peso_min_kg, peso_max_kg) where origen = 'automatico'
     do update set precio_kg = excluded.precio_kg, precio_min_kg = excluded.precio_min_kg, precio_max_kg = excluded.precio_max_kg
       where (referencias_precio.precio_kg, referencias_precio.precio_min_kg, referencias_precio.precio_max_kg)
             is distinct from (excluded.precio_kg, excluded.precio_min_kg, excluded.precio_max_kg)
     returning (xmax = 0) as nuevo`,
    [empresaId, lista.map((p) => p.fecha), lista.map((p) => p.subasta), lista.map((p) => p.precioKg), lista.map((p) => p.categoria),
      lista.map((p) => p.pesoMinKg), lista.map((p) => p.pesoMaxKg), lista.map((p) => p.precioMinKg), lista.map((p) => p.precioMaxKg)],
  )).rows;
  const nuevos = filas.filter((f) => f.nuevo).length;
  return { nuevos, actualizados: filas.length - nuevos };
}

/** Los precios de subasta guardados en la finca entre dos fechas (ambas incluidas), de lo viejo a lo nuevo. */
export async function cargarPreciosSubasta(tx: Tx, empresaId: string, desde: string, hasta: string): Promise<PrecioSubasta[]> {
  return (await tx.query<PrecioSubasta>(
    `select fecha, lugar as subasta, categoria, peso_min_kg as "pesoMinKg", peso_max_kg as "pesoMaxKg",
            precio_min_kg as "precioMinKg", precio_kg as "precioKg", precio_max_kg as "precioMaxKg"
       from referencias_precio
      where empresa_id = $1 and origen = 'automatico' and fecha between $2 and $3
      order by fecha, lugar, categoria, peso_min_kg`,
    [empresaId, desde, hasta])).rows.map((p) => ({ ...p, categoria: p.categoria as CategoriaSubasta }));
}

/** El día más reciente con precios de subasta guardados en alguna finca (para saber desde cuándo pedir). */
export async function ultimoPrecioSubasta(tx: Tx): Promise<string | null> {
  return (await tx.query<{ ultimo: string | null }>(`select max(fecha)::text as ultimo from referencias_precio where origen = 'automatico'`)).rows[0].ultimo;
}
