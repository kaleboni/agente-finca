import { redondear2 } from './numeros.js';

/** Un monto de la factura en colones, con el tipo de cambio que trae la misma factura (1 si ya es en colones). */
export const aColones = (monto: number, tipoCambio: number): number => redondear2(monto * tipoCambio);

/**
 * Reparte un monto en partes proporcionales a los pesos, en céntimos, y que sumen exacto (el céntimo que sobra va a
 * las partes con más residuo). Pesos en cero o negativos no reciben nada; si todos son cero, se reparte igual.
 */
export function repartirProporcional(monto: number, pesos: number[]): number[] {
  if (!pesos.length) return [];
  const centimos = Math.round(monto * 100);
  const positivos = pesos.map((p) => (p > 0 ? p : 0));
  const total = positivos.reduce((s, p) => s + p, 0);
  const base = total > 0 ? positivos : pesos.map(() => 1);
  const suma = total > 0 ? total : pesos.length;
  const exactos = base.map((p) => (centimos * p) / suma);
  const partes = exactos.map((x) => Math.trunc(x));
  let resto = centimos - partes.reduce((s, p) => s + p, 0);
  const orden = exactos.map((x, i) => ({ i, residuo: Math.abs(x - Math.trunc(x)) })).sort((a, b) => b.residuo - a.residuo);
  const paso = Math.sign(resto);
  for (let k = 0; resto !== 0; k = (k + 1) % orden.length) {
    if (base[orden[k].i] === 0) continue;
    partes[orden[k].i] += paso;
    resto -= paso;
  }
  return partes.map((c) => c / 100);
}

/** Costo por unidad de una línea: lo pagado (con impuesto) entre la cantidad. */
export const costoPorUnidad = (totalColones: number, cantidad: number): number => redondear2(totalColones / cantidad);

const comparable = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');

export interface LineaRegistrada {
  cabys: string | null;
  descripcion: string;
  registroId: string;
  tabla: string;
  /** Lo que se registró por esa línea, en colones. */
  monto: number;
}

export interface LineaNota {
  cabys: string | null;
  descripcion: string;
  /** En colones, siempre positivo: la nota de crédito lo resta y la de débito lo suma. */
  monto: number;
}

/**
 * A qué registros de la factura original le toca cada línea de una nota de crédito o débito: a las líneas con el mismo
 * CABYS (y, si hay varias, con la misma descripción); si no hay ninguna, a toda la factura en proporción a lo registrado.
 * Devuelve cuánto le toca a cada registro (sumado si varias líneas caen en el mismo).
 */
export function repartirNota(nota: LineaNota[], originales: LineaRegistrada[]): { registroId: string; tabla: string; monto: number }[] {
  if (!originales.length) return [];
  const porRegistro = new Map<string, { registroId: string; tabla: string; monto: number }>();
  const sumar = (o: LineaRegistrada, monto: number) => {
    const actual = porRegistro.get(o.registroId) ?? { registroId: o.registroId, tabla: o.tabla, monto: 0 };
    actual.monto = redondear2(actual.monto + monto);
    porRegistro.set(o.registroId, actual);
  };
  for (const l of nota) {
    let destino = l.cabys ? originales.filter((o) => o.cabys === l.cabys) : [];
    if (destino.length > 1) {
      const mismaDescripcion = destino.filter((o) => comparable(o.descripcion) === comparable(l.descripcion));
      if (mismaDescripcion.length) destino = mismaDescripcion;
    }
    if (!destino.length) destino = originales;
    const partes = repartirProporcional(l.monto, destino.map((o) => o.monto));
    destino.forEach((o, i) => sumar(o, partes[i]));
  }
  return [...porRegistro.values()];
}
