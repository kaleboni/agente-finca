import { liquidarLote, type Liquidacion, type VentaLiquidada } from '../calculos/dinero.js';
import type { Tx } from '../tipos.js';

export interface VentaCargada {
  id: string;
  animalId: string;
  arete: string;
  tipo: string;
  idVenta: string | null;
  pesoVentaKg: number;
  precioKg: number;
  flete: number;
  obs: string | null;
  fechaIngreso: string;
  pesoCompraKg: number;
  precioKgCompra: number;
  totalCompra: number;
  costos: number;
  cd: boolean | null;
  iv: boolean | null;
}

export interface LoteCargado {
  id: string;
  fecha: string;
  subasta: string | null;
  comisionPct: number | null;
  adelanto: number;
  nLiquidacion: string | null;
  camionero: string | null;
  estado: 'en_subasta' | 'liquidado';
  ventas: VentaCargada[];
  liquidacion: Liquidacion;
}

/** Lotes de venta con sus animales y la liquidación calculada (estimada si aún están en subasta). */
export async function cargarLotes(tx: Tx, empresaId: string): Promise<LoteCargado[]> {
  const lotes = (await tx.query<{ id: string; fecha: string; subasta: string | null; comision_pct: number | null; adelanto: number; n_liquidacion: string | null; camionero: string | null; estado: LoteCargado['estado'] }>(
    `select id, fecha, subasta, comision_pct, adelanto, n_liquidacion, camionero, estado from ventas_lotes
      where empresa_id = $1 order by fecha, creado_en`, [empresaId])).rows;
  const ventas = (await tx.query<{ id: string; lote_id: string; animal_id: string; id_venta: string | null; peso_venta_kg: number | null; precio_kg: number | null; flete: number; obs: string | null;
    arete: string; tipo: string; fecha_ingreso: string; peso_ingreso_kg: number; total_compra: number | null; precio_kg_compra: number | null; costos: number | null; cd: boolean | null; iv: boolean | null }>(
    `select v.id, v.lote_id, v.animal_id, v.id_venta, v.peso_venta_kg, v.precio_kg, v.flete, v.obs,
            a.arete, a.tipo, a.fecha_ingreso, a.peso_ingreso_kg, a.cd, a.iv, cl.total_compra, cl.precio_kg as precio_kg_compra,
            (select sum(c.monto) from costos_animal c where c.empresa_id = v.empresa_id and c.animal_id = v.animal_id) as costos
       from ventas v join animales a on a.id = v.animal_id left join compra_lineas cl on cl.animal_id = v.animal_id
      where v.empresa_id = $1 order by v.creado_en`, [empresaId])).rows;
  return lotes.map((l) => {
    const suyas: VentaCargada[] = ventas.filter((v) => v.lote_id === l.id).map((v) => ({
      id: v.id, animalId: v.animal_id, arete: v.arete, tipo: v.tipo, idVenta: v.id_venta,
      pesoVentaKg: v.peso_venta_kg ?? 0, precioKg: v.precio_kg ?? 0, flete: v.flete, obs: v.obs,
      fechaIngreso: v.fecha_ingreso, pesoCompraKg: v.peso_ingreso_kg, precioKgCompra: v.precio_kg_compra ?? 0,
      totalCompra: v.total_compra ?? 0, costos: v.costos ?? 0, cd: v.cd, iv: v.iv,
    }));
    return {
      id: l.id, fecha: l.fecha, subasta: l.subasta, comisionPct: l.comision_pct, adelanto: l.adelanto,
      nLiquidacion: l.n_liquidacion, camionero: l.camionero, estado: l.estado, ventas: suyas,
      liquidacion: liquidarLote(suyas.map((v) => ({ pesoKg: v.pesoVentaKg, precioKg: v.precioKg, flete: v.flete, totalCompra: v.totalCompra, costos: v.costos })),
        l.comision_pct ?? 0, l.adelanto),
    };
  });
}

/** Historia de ventas liquidadas para sacar la comisión y el flete de referencia. */
export function ventasLiquidadas(lotes: LoteCargado[]): VentaLiquidada[] {
  return lotes.filter((l) => l.estado === 'liquidado')
    .flatMap((l) => l.ventas.map((v) => ({ fecha: l.fecha, comisionPct: l.comisionPct, flete: v.flete })));
}
