import { cierreAnimal, comidaDelMixer, diasEnZonas, totalesCierre, type CierreAnimal, type MezclaDelDia, type TotalesCierre } from '../calculos/cierre.js';
import type { Mov } from '../calculos/ganado.js';
import type { Tx } from '../tipos.js';
import { cargarMovimientos } from './cargar.js';
import { cargarLotes, type LoteCargado } from './ventas.js';

export interface CierreDeLote {
  lote: LoteCargado;
  animales: CierreAnimal[];
  totales: TotalesCierre;
  /** Insumos que no tenían costo algún día del mixer en que estuvieron estos animales: el alimento en ₡ quedó corto. */
  alimentoSinCosto: string[];
}

/**
 * El cierre de cada lote de venta de la finca (en el orden de cargarLotes: del más viejo al más nuevo). Se arma con lo que
 * ya está anotado: la liquidación del lote, los costos de cada animal (alimento del mixer y su parte de los gastos),
 * sus movimientos y las mezclas del mixer. No escribe nada.
 */
export async function cierresDeLotes(tx: Tx, empresaId: string): Promise<CierreDeLote[]> {
  const lotes = await cargarLotes(tx, empresaId);
  if (!lotes.length) return [];
  const alimento = new Map((await tx.query<{ animal_id: string; total: number }>(
    `select animal_id, sum(monto) as total from costos_animal where empresa_id = $1 and concepto = 'alimento_estabulado' group by animal_id`,
    [empresaId])).rows.map((c) => [c.animal_id, Number(c.total)]));
  const estabulado = new Set((await tx.query<{ id: string }>(
    `select id from zonas where empresa_id = $1 and tipo = 'estabulado'`, [empresaId])).rows.map((z) => z.id));
  const movsPorAnimal = new Map<string, Mov[]>();
  for (const m of await cargarMovimientos(tx, empresaId)) movsPorAnimal.set(m.animalId, [...(movsPorAnimal.get(m.animalId) ?? []), m]);

  // Las mezclas que cuentan: no anuladas y con animales. Cada una con lo que de verdad salió de bodega ese día.
  const mezclas = new Map<string, MezclaDelDia & { sinCosto: string[] }>();
  const porId = new Map<string, MezclaDelDia & { sinCosto: string[] }>();
  for (const m of (await tx.query<{ id: string; fecha: string; cabezas: number; sin_costo: string[] }>(
    `select id, fecha, cabezas, sin_costo from mezclas where empresa_id = $1 and not anulada and cabezas > 0`, [empresaId])).rows) {
    const dia = { cabezas: Number(m.cabezas), lineas: [], sinCosto: m.sin_costo ?? [] };
    mezclas.set(m.fecha, dia);
    porId.set(m.id, dia);
  }
  for (const s of (await tx.query<{ mezcla_id: string; insumo: string; unidad: string; cantidad: number }>(
    `select im.mezcla_id, i.nombre as insumo, i.unidad, sum(im.cantidad) as cantidad
       from insumo_movimientos im join insumos i on i.id = im.insumo_id
      where im.empresa_id = $1 and im.mezcla_id is not null and im.tipo = 'salida'
      group by im.mezcla_id, i.nombre, i.unidad`, [empresaId])).rows) {
    porId.get(s.mezcla_id)?.lineas.push({ insumo: s.insumo, unidad: s.unidad, cantidad: Number(s.cantidad) });
  }

  return lotes.map((lote) => {
    const sinCosto = new Set<string>();
    const animales = lote.ventas.map((v, i) => {
      const dias = diasEnZonas(movsPorAnimal.get(v.animalId) ?? [], estabulado, v.fechaIngreso, lote.fecha);
      for (const d of dias) for (const s of mezclas.get(d)?.sinCosto ?? []) sinCosto.add(s);
      const q = lote.liquidacion.porAnimal[i];
      return cierreAnimal({
        arete: v.arete, tipo: v.tipo, fechaIngreso: v.fechaIngreso, fechaVenta: lote.fecha,
        pesoIngresoKg: Number(v.pesoCompraKg), pesoVentaKg: Number(v.pesoVentaKg),
        totalCompra: Number(v.totalCompra), costos: Number(v.costos), alimento: alimento.get(v.animalId) ?? 0,
        comida: comidaDelMixer(dias, mezclas),
        liquidacion: { monto: q.monto, comision: q.comision, adelanto: q.adelanto, flete: Number(v.flete), neto: q.neto },
      });
    });
    return { lote, animales, totales: totalesCierre(animales, lote.liquidacion), alimentoSinCosto: [...sinCosto].sort() };
  });
}
