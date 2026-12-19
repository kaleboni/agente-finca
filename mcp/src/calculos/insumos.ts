import { diasEntre } from './ganado.js';
import { redondear2 } from './numeros.js';

export interface MovInsumo {
  fecha: string;
  tipo: 'entrada' | 'salida' | 'ajuste';
  /** Positiva en entradas y salidas; con signo en ajustes. */
  cantidad: number;
}

const signo = (m: MovInsumo) => (m.tipo === 'salida' ? -m.cantidad : m.cantidad);

/** Lo que hay en bodega a la fecha (incluida). */
export function existencias(movs: MovInsumo[], hasta?: string): number {
  return redondear2(movs.filter((m) => hasta === undefined || m.fecha <= hasta).reduce((s, m) => s + signo(m), 0));
}

/** Promedio diario de las salidas de los últimos `dias` días, hoy incluido. */
export function consumoDiarioPromedio(movs: MovInsumo[], hoy: string, dias = 14): number {
  const total = movs
    .filter((m) => m.tipo === 'salida' && m.fecha <= hoy && diasEntre(m.fecha, hoy) < dias)
    .reduce((s, m) => s + m.cantidad, 0);
  return redondear2(total / dias);
}

export interface ConsumoEstimado {
  /** Lo que se espera gastar por día de aquí en adelante; null si no se ha usado en 30 días ni va en la receta. */
  diario: number | null;
  /** Con qué se calculó: la receta del mixer de hoy (más lo que sale aparte), o el promedio de las salidas. */
  fuente: 'receta' | '14 días' | '30 días' | null;
  promedio14: number;
  promedio30: number;
}

/**
 * Cuánto se va a gastar por día. Si el insumo va en la receta del mixer vigente y hay animales en el estabulado,
 * manda la receta (si cambió hace poco, los promedios todavía arrastran la vieja) más el promedio de lo que sale
 * aparte del mixer en 30 días. Si no, el promedio de 14 días, o el de 30 si en 14 no salió nada.
 */
export function consumoEstimado(movs: (MovInsumo & { deMezcla?: boolean })[], hoy: string, recetaDiaria: number | null): ConsumoEstimado {
  const promedio14 = consumoDiarioPromedio(movs, hoy, 14);
  const promedio30 = consumoDiarioPromedio(movs, hoy, 30);
  if (recetaDiaria !== null && recetaDiaria > 0) {
    const aparte = consumoDiarioPromedio(movs.filter((m) => !m.deMezcla), hoy, 30);
    return { diario: redondear2(recetaDiaria + aparte), fuente: 'receta', promedio14, promedio30 };
  }
  if (promedio14 > 0) return { diario: promedio14, fuente: '14 días', promedio14, promedio30 };
  if (promedio30 > 0) return { diario: promedio30, fuente: '30 días', promedio14, promedio30 };
  return { diario: null, fuente: null, promedio14, promedio30 };
}

/** Días completos que alcanza la existencia; `null` si no hay consumo. */
export function diasQueAlcanza(existencia: number, consumoDiario: number): number | null {
  if (consumoDiario <= 0) return null;
  return Math.max(0, Math.floor(existencia / consumoDiario));
}

export interface CompraInsumo {
  cantidad: number;
  costoUnitario: number;
}

/** Costo unitario promedio ponderado por cantidad; `null` si no hay compras con costo. */
export function costoPromedio(compras: CompraInsumo[]): number | null {
  const cantidad = compras.reduce((s, c) => s + c.cantidad, 0);
  if (cantidad <= 0) return null;
  return redondear2(compras.reduce((s, c) => s + c.cantidad * c.costoUnitario, 0) / cantidad);
}

export interface CostoMezcla {
  total: number;
  /** Algún insumo no tenía costo: el total se quedó corto. */
  incompleto: boolean;
  sinCosto: string[];
}

/** Costo de una mezcla. Nunca asume ₡0: los insumos sin costo quedan en `sinCosto`. */
export function costoMezcla(lineas: { insumoId: string; cantidad: number }[], costos: Map<string, number | null>): CostoMezcla {
  let total = 0;
  const sinCosto: string[] = [];
  for (const l of lineas) {
    const c = costos.get(l.insumoId);
    if (c === null || c === undefined) sinCosto.push(l.insumoId);
    else total += l.cantidad * c;
  }
  return { total: redondear2(total), incompleto: sinCosto.length > 0, sinCosto };
}
