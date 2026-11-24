import { diasEntre } from './ganado.js';
import { redondear2 } from './numeros.js';

export { redondear2 };

/** Parte de cada uno al repartir un monto entre n, redondeada como la app vieja. */
export function repartir(monto: number, n: number): number {
  return n > 0 ? redondear2(monto / n) : 0;
}

export interface VentaLiquidada {
  fecha: string;
  comisionPct: number | null;
  flete: number;
}

export const COMISION_POR_DEFECTO = 3.5;

/** De las últimas 20 ventas liquidadas: la última comisión anotada (o 3,5 %) y el flete promedio. */
export function parametrosVenta(liquidadas: VentaLiquidada[]): { comisionPct: number; fletePromedio: number } {
  const ultimas = [...liquidadas].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 20);
  const conComision = ultimas.find((v) => v.comisionPct !== null);
  const fletePromedio = ultimas.length ? redondear2(ultimas.reduce((s, v) => s + v.flete, 0) / ultimas.length) : 0;
  return { comisionPct: conComision?.comisionPct ?? COMISION_POR_DEFECTO, fletePromedio };
}

/** ₡/kg mínimo para no perder: (compra + costos + flete) / (kg × (1 − comisión)). */
export function precioMinimo(
  a: { totalCompra: number; costos: number; pesoKg: number },
  p: { comisionPct: number; fletePromedio: number },
): number | null {
  if (a.pesoKg <= 0 || p.comisionPct >= 100) return null;
  return redondear2((a.totalCompra + a.costos + p.fletePromedio) / (a.pesoKg * (1 - p.comisionPct / 100)));
}

export interface LineaLote {
  pesoKg: number;
  precioKg: number;
  flete: number;
  totalCompra: number;
  costos: number;
}

export interface Liquidacion {
  monto: number;
  comision: number;
  adelanto: number;
  flete: number;
  totalCompra: number;
  costos: number;
  neto: number;
  porAnimal: { monto: number; comision: number; adelanto: number; neto: number }[];
}

/** Liquidación de un lote: comisión sobre el total, comisión y adelanto repartidos por partes iguales. */
export function liquidarLote(lineas: LineaLote[], comisionPct: number, adelanto: number): Liquidacion {
  const n = lineas.length;
  const montos = lineas.map((l) => Math.round(l.pesoKg * l.precioKg));
  const monto = montos.reduce((s, m) => s + m, 0);
  const comision = redondear2(monto * (comisionPct / 100));
  const comisionCada = n ? comision / n : 0;
  const adelantoCada = n ? adelanto / n : 0;
  const porAnimal = lineas.map((l, i) => ({
    monto: montos[i],
    comision: redondear2(comisionCada),
    adelanto: redondear2(adelantoCada),
    neto: redondear2(montos[i] - l.totalCompra - comisionCada - adelantoCada - l.flete - l.costos),
  }));
  const suma = (f: (l: LineaLote) => number) => redondear2(lineas.reduce((s, l) => s + f(l), 0));
  const flete = suma((l) => l.flete);
  const totalCompra = suma((l) => l.totalCompra);
  const costos = suma((l) => l.costos);
  return {
    monto,
    comision,
    adelanto: n ? adelanto : 0,
    flete,
    totalCompra,
    costos,
    neto: redondear2(monto - totalCompra - comision - (n ? adelanto : 0) - flete - costos),
    porAnimal,
  };
}

export interface PrecioMercado {
  fecha: string;
  orden: string;
  alcance: 'animal' | 'tipo' | 'global';
  animalId: string | null;
  tipo: string | null;
  precioKg: number;
}

/** El precio aplicable más reciente (individual, por tipo o global); sin ninguno, el de compra. */
export function precioMercadoVigente(
  animal: { id: string; tipo: string; precioKgCompra: number },
  precios: PrecioMercado[],
): { precioKg: number; desde: string | null; fuente: 'animal' | 'tipo' | 'global' | 'compra' } {
  const aplica = precios.filter((p) =>
    p.alcance === 'global' || (p.alcance === 'tipo' && p.tipo === animal.tipo) || (p.alcance === 'animal' && p.animalId === animal.id));
  if (!aplica.length) return { precioKg: animal.precioKgCompra, desde: null, fuente: 'compra' };
  const ultimo = aplica.reduce((a, b) =>
    b.fecha > a.fecha || (b.fecha === a.fecha && b.orden > a.orden) ? b : a);
  return { precioKg: ultimo.precioKg, desde: ultimo.fecha, fuente: ultimo.alcance };
}

/** Como `valorizado` de la app vieja: tiene precio de mercado propio (no el de compra) o ya se pesó. */
export function precioActualizado(fuente: string, tienePesas: boolean): boolean {
  return fuente !== 'compra' || tienePesas;
}

/** Cuánto vale hoy, cuánto se ganaría y por día en finca. */
export function rentabilidad(
  a: { totalCompra: number; costos: number; pesoKg: number; precioMercadoKg: number; fechaIngreso: string },
  hoy: string,
): { valorMercado: number; ganancia: number; dias: number; porDia: number | null } {
  const valorMercado = Math.round(a.pesoKg * a.precioMercadoKg);
  const ganancia = redondear2(valorMercado - a.totalCompra - a.costos);
  const dias = diasEntre(a.fechaIngreso, hoy);
  return { valorMercado, ganancia, dias, porDia: dias > 0 ? redondear2(ganancia / dias) : null };
}
