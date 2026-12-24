import {
  cierreAnimal, comidaDelMixer, diasEnZonas, puntoDePartida, totalesCierre, type CierreAnimal, type MezclaDelDia, type PuntoDePartida, type TotalesCierre,
} from '../calculos/cierre.js';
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

  // De dónde sale el peso de partida de cada animal vendido: cargado con cargar_inventario (sin compra ni línea de compra),
  // migrado de la app vieja (su compra lo dice) o comprado. La fecha de carga es el día en que se guardó, en Costa Rica.
  const origen = new Map((await tx.query<{ animal_id: string; cargado: boolean; migrado: boolean; fecha_carga: string; monto: number | null; precio_kg: number | null }>(
    `select a.id as animal_id, (a.compra_id is null and cl.id is null) as cargado,
            coalesce(c.obs like 'Migrada de la app vieja%', false) as migrado,
            to_char(a.creado_en at time zone 'America/Costa_Rica', 'YYYY-MM-DD') as fecha_carga, cl.monto, cl.precio_kg
       from animales a left join compra_lineas cl on cl.animal_id = a.id left join compras c on c.id = a.compra_id
      where a.empresa_id = $1 and a.id in (select animal_id from ventas where empresa_id = $1)`, [empresaId])).rows.map((r) => [r.animal_id, r]));
  const migrados = [...origen.values()].filter((o) => o.migrado).map((o) => o.animal_id);
  const pesas = new Map<string, { fecha: string; pesoKg: number }[]>();
  if (migrados.length) {
    for (const p of (await tx.query<{ animal_id: string; fecha: string; peso_kg: number }>(
      `select pl.animal_id, to_char(p.fecha, 'YYYY-MM-DD') as fecha, pl.peso_kg from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
        where pl.empresa_id = $1 and pl.animal_id = any($2::uuid[])`, [empresaId, migrados])).rows) {
      pesas.set(p.animal_id, [...(pesas.get(p.animal_id) ?? []), { fecha: p.fecha, pesoKg: Number(p.peso_kg) }]);
    }
  }
  const partidas = new Map<string, { partida: PuntoDePartida | null; sinPartida: string | null }>();
  for (const lote of lotes) {
    for (const v of lote.ventas) {
      const o = origen.get(v.animalId);
      partidas.set(v.id, puntoDePartida({
        fechaIngreso: v.fechaIngreso, pesoIngresoKg: Number(v.pesoCompraKg), fechaVenta: lote.fecha,
        cargado: o?.cargado ?? false, fechaCarga: o?.fecha_carga ?? v.fechaIngreso, migrado: o?.migrado ?? false,
        lineaCompra: o && o.monto !== null && o.precio_kg !== null ? { monto: Number(o.monto), precioKg: Number(o.precio_kg) } : null,
        pesas: pesas.get(v.animalId) ?? [],
      }));
    }
  }
  // Los costos que cuentan para el costo por kilo ganado: los que van desde el punto de partida (si no es el ingreso).
  const tarde = lotes.flatMap((l) => l.ventas.map((v) => ({ v, p: partidas.get(v.id)!.partida })))
    .filter((x) => x.p !== null && x.p.fecha > x.v.fechaIngreso);
  const costosDesde = new Map<string, number>();
  if (tarde.length) {
    for (const c of (await tx.query<{ venta_id: string; total: number }>(
      `select p.venta_id, coalesce(sum(c.monto), 0) as total
         from unnest($2::uuid[], $3::uuid[], $4::date[]) as p(venta_id, animal_id, desde)
         left join costos_animal c on c.empresa_id = $1 and c.animal_id = p.animal_id and c.fecha >= p.desde
        group by p.venta_id`,
      [empresaId, tarde.map((x) => x.v.id), tarde.map((x) => x.v.animalId), tarde.map((x) => x.p!.fecha)])).rows) {
      costosDesde.set(c.venta_id, Number(c.total));
    }
  }

  return lotes.map((lote) => {
    const sinCosto = new Set<string>();
    const animales = lote.ventas.map((v, i) => {
      const { partida, sinPartida } = partidas.get(v.id)!;
      const desde = partida?.fecha ?? v.fechaIngreso;
      const dias = diasEnZonas(movsPorAnimal.get(v.animalId) ?? [], estabulado, desde, lote.fecha);
      for (const d of dias) for (const s of mezclas.get(d)?.sinCosto ?? []) sinCosto.add(s);
      const q = lote.liquidacion.porAnimal[i];
      return cierreAnimal({
        arete: v.arete, tipo: v.tipo, fechaIngreso: v.fechaIngreso, fechaVenta: lote.fecha,
        pesoIngresoKg: partida?.pesoKg ?? 0, desde, origenPeso: partida?.origen ?? 'ingreso', sinPartida,
        pesoVentaKg: Number(v.pesoVentaKg),
        totalCompra: Number(v.totalCompra), costos: Number(v.costos), costosDesde: costosDesde.get(v.id),
        alimento: alimento.get(v.animalId) ?? 0,
        comida: comidaDelMixer(dias, mezclas),
        liquidacion: { monto: q.monto, comision: q.comision, adelanto: q.adelanto, flete: Number(v.flete), neto: q.neto },
      });
    });
    return { lote, animales, totales: totalesCierre(animales, lote.liquidacion), alimentoSinCosto: [...sinCosto].sort() };
  });
}
