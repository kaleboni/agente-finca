import { colones } from '../herramientas/formato.js';
import { diasEntre } from './ganado.js';
import { redondear2 } from './numeros.js';
import { semanaIso } from './recordatorios.js';
import { sumarDias } from './retiro.js';
import { sexoDe } from './senas.js';

/**
 * Categorías como las publican las subastas de Costa Rica: sexo y tipo racial (no "ternero" o "vaca": esos nombres
 * cambian de finca a finca, y lo que manda en el precio es el sexo, la raza y los kilos).
 */
export const CATEGORIAS_SUBASTA = [
  'macho_cebu', 'hembra_cebu', 'macho_lechero', 'hembra_lechera', 'macho_europeo', 'hembra_europea', 'macho_bufalo', 'hembra_bufala',
] as const;
export type CategoriaSubasta = (typeof CATEGORIAS_SUBASTA)[number];

export const NOMBRE_CATEGORIA: Record<CategoriaSubasta, string> = {
  macho_cebu: 'Macho cebú', hembra_cebu: 'Hembra cebú', macho_lechero: 'Macho lechero', hembra_lechera: 'Hembra lechera',
  macho_europeo: 'Macho europeo', hembra_europea: 'Hembra europea', macho_bufalo: 'Macho búfalo', hembra_bufala: 'Hembra búfala',
};

/** Un precio de subasta: un día, una subasta, una categoría y un rango de peso, en ₡/kg en pie. */
export interface PrecioSubasta {
  fecha: string;
  subasta: string;
  categoria: CategoriaSubasta;
  pesoMinKg: number;
  pesoMaxKg: number;
  precioMinKg: number;
  /** El promedio del rango ese día. */
  precioKg: number;
  precioMaxKg: number;
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** "1. Macho Cebu", "6. Hembra Europeo"… → la categoría; equinos, ovejas y lo que no se reconozca → null. */
export function categoriaDeTexto(texto: string): CategoriaSubasta | null {
  const t = sinTildes(texto).replace(/^\s*\d+\s*[.)-]?\s*/, '').trim();
  const sexo = t.startsWith('macho') ? 'macho' : t.startsWith('hembra') ? 'hembra' : null;
  if (!sexo) return null;
  if (/cebu/.test(t)) return `${sexo}_cebu`;
  if (/lecher/.test(t)) return sexo === 'macho' ? 'macho_lechero' : 'hembra_lechera';
  if (/europe/.test(t)) return sexo === 'macho' ? 'macho_europeo' : 'hembra_europea';
  if (/bufal/.test(t)) return sexo === 'macho' ? 'macho_bufalo' : 'hembra_bufala';
  return null;
}

const LECHERAS = /\b(holstein|jersey|guernsey|ayrshire|girolando|gyrolando|pardo|lecher[oa]s?)\b/;
// Un cruce con sangre cebú (Brahman × Angus, Brangus, Simbrah…) se vende como cebú, aunque nombre una raza europea.
const CEBUINAS = /\b(brahman|nelore|gyr|gir|cebu|indubrasil|guzerat|brangus|simbrah|charbray)\b/;
const EUROPEAS = /\b(angus|charolais|simmental|simental|hereford|limousin|limusin|senepol|europe[oa]s?)\b/;

/**
 * La categoría de subasta de un animal de la finca: el sexo (anotado, o por el tipo: novillo → macho) y el tipo racial
 * por la raza o el tipo. Cebú si no dice otra cosa (Brahman, Nelore, Gyr y sus cruces, lo más común en Costa Rica).
 * Sin sexo conocido → null: mejor sin referencia que con la de otra categoría.
 */
export function categoriaDeAnimal(a: { sexo: string | null; tipo: string; raza: string | null }): CategoriaSubasta | null {
  const sexo = sexoDe({ sexo: a.sexo, tipo: a.tipo });
  if (!sexo) return null;
  const rasgos = sinTildes(`${a.raza ?? ''} ${a.tipo}`);
  if (/bufal/.test(rasgos)) return sexo === 'macho' ? 'macho_bufalo' : 'hembra_bufala';
  if (LECHERAS.test(rasgos)) return sexo === 'macho' ? 'macho_lechero' : 'hembra_lechera';
  if (!CEBUINAS.test(rasgos) && EUROPEAS.test(rasgos)) return sexo === 'macho' ? 'macho_europeo' : 'hembra_europea';
  return `${sexo}_cebu`;
}

export const textoRango = (p: { pesoMinKg: number; pesoMaxKg: number }) => `${p.pesoMinKg}–${p.pesoMaxKg} kg`;
export const textoCategoria = (p: { categoria: CategoriaSubasta; pesoMinKg: number; pesoMaxKg: number }) =>
  `${NOMBRE_CATEGORIA[p.categoria]} ${textoRango(p)}`;

/** El peso (redondeado al kilo) cae en el rango de ese precio. */
export const enRango = (p: { pesoMinKg: number; pesoMaxKg: number }, pesoKg: number) => {
  const kilos = Math.round(pesoKg);
  return p.pesoMinKg <= kilos && kilos <= p.pesoMaxKg;
};

/** Cuántos días atrás cuenta un precio de subasta como vigente para valorar o comparar. */
export const DIAS_VIGENCIA_SUBASTA = 21;

export interface ReferenciaSubasta {
  categoria: CategoriaSubasta;
  pesoMinKg: number;
  pesoMaxKg: number;
  /** Promedio de los promedios: la última subasta de cada lugar pesa lo mismo. */
  precioKg: number;
  precioMinKg: number;
  precioMaxKg: number;
  /** La subasta más reciente que cuenta. */
  desde: string;
  subastas: string[];
}

/**
 * El precio de subasta para un animal de esa categoría y peso: de cada subasta, su día más reciente en los últimos
 * `dias` (hasta `hoy`); el promedio de esos promedios, el mínimo de los mínimos y el máximo de los máximos.
 * Sin precios de esa categoría y rango → null.
 */
export function referenciaSubasta(
  categoria: CategoriaSubasta | null, pesoKg: number, precios: PrecioSubasta[], hoy: string, dias = DIAS_VIGENCIA_SUBASTA,
): ReferenciaSubasta | null {
  if (!categoria || !(pesoKg > 0)) return null;
  const desde = sumarDias(hoy, -dias);
  const ultima = new Map<string, PrecioSubasta>();
  for (const p of precios) {
    if (p.categoria !== categoria || !enRango(p, pesoKg) || p.fecha < desde || p.fecha > hoy) continue;
    const otra = ultima.get(p.subasta);
    if (!otra || p.fecha > otra.fecha) ultima.set(p.subasta, p);
  }
  const lista = [...ultima.values()].sort((a, b) => a.subasta.localeCompare(b.subasta, 'es'));
  if (!lista.length) return null;
  const masReciente = lista.reduce((a, b) => (b.fecha > a.fecha ? b : a));
  return {
    categoria,
    pesoMinKg: masReciente.pesoMinKg,
    pesoMaxKg: masReciente.pesoMaxKg,
    precioKg: redondear2(lista.reduce((s, p) => s + p.precioKg, 0) / lista.length),
    precioMinKg: Math.min(...lista.map((p) => p.precioMinKg)),
    precioMaxKg: Math.max(...lista.map((p) => p.precioMaxKg)),
    desde: masReciente.fecha,
    subastas: lista.map((p) => p.subasta),
  };
}

export interface Tendencia {
  categoria: CategoriaSubasta;
  pesoMinKg: number;
  pesoMaxKg: number;
  /** Promedio de la semana más reciente con precios. */
  precioKg: number;
  /** Contra la semana más vieja de las últimas cuatro (null si solo hay una semana). */
  cambio: number | null;
  semanas: number;
}

/**
 * Cómo se movió el precio de cada categoría y rango en las últimas 4 semanas (28 días hasta `hoy`): el promedio de cada
 * semana (todas las subastas y días de esa semana) y la diferencia entre la más reciente y la más vieja.
 * Solo categorías con precios en los últimos 14 días: una semana vieja no es "el precio de hoy".
 */
export function tendencias(precios: PrecioSubasta[], pares: { categoria: CategoriaSubasta; pesoKg: number }[], hoy: string): Tendencia[] {
  const desde = sumarDias(hoy, -28);
  const salida: Tendencia[] = [];
  const vistos = new Set<string>();
  for (const par of pares) {
    const filas = precios.filter((p) => p.categoria === par.categoria && enRango(p, par.pesoKg) && p.fecha > desde && p.fecha <= hoy);
    if (!filas.length) continue;
    const clave = `${par.categoria}:${filas[0].pesoMinKg}-${filas[0].pesoMaxKg}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    const porSemana = new Map<string, { fecha: string; precios: number[] }>();
    for (const f of filas) {
      const s = porSemana.get(semanaIso(f.fecha)) ?? { fecha: f.fecha, precios: [] };
      s.precios.push(f.precioKg);
      if (f.fecha > s.fecha) s.fecha = f.fecha;
      porSemana.set(semanaIso(f.fecha), s);
    }
    const semanas = [...porSemana.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, s]) => ({
      fecha: s.fecha, precioKg: redondear2(s.precios.reduce((x, y) => x + y, 0) / s.precios.length),
    }));
    const ultima = semanas[semanas.length - 1];
    if (diasEntre(ultima.fecha, hoy) > 14) continue;
    salida.push({
      categoria: par.categoria,
      pesoMinKg: filas[0].pesoMinKg,
      pesoMaxKg: filas[0].pesoMaxKg,
      precioKg: ultima.precioKg,
      cambio: semanas.length > 1 ? redondear2(ultima.precioKg - semanas[0].precioKg) : null,
      semanas: semanas.length,
    });
  }
  return salida;
}

/**
 * Las categorías y rangos que más pesan en la finca (por cantidad de animales), para el resumen de los lunes.
 * Animales sin categoría o sin peso no cuentan.
 */
export function paresDeLaFinca(animales: { categoria: CategoriaSubasta | null; pesoKg: number }[], precios: PrecioSubasta[], maximo = 4) {
  const cuenta = new Map<string, { categoria: CategoriaSubasta; pesoKg: number; n: number }>();
  for (const a of animales) {
    if (!a.categoria || !(a.pesoKg > 0)) continue;
    const fila = precios.find((p) => p.categoria === a.categoria && enRango(p, a.pesoKg));
    const clave = fila ? `${a.categoria}:${fila.pesoMinKg}-${fila.pesoMaxKg}` : `${a.categoria}:${Math.round(a.pesoKg)}`;
    const c = cuenta.get(clave) ?? { categoria: a.categoria, pesoKg: a.pesoKg, n: 0 };
    c.n += 1;
    cuenta.set(clave, c);
  }
  return [...cuenta.values()].sort((a, b) => b.n - a.n).slice(0, maximo).map(({ categoria, pesoKg }) => ({ categoria, pesoKg }));
}

/** Para leer: "subió ₡35 en 3 semanas", "bajó ₡20 en 1 semana", "igual que hace 2 semanas", o nada con una sola semana. */
export function textoCambio(t: Pick<Tendencia, 'cambio' | 'semanas'>): string | null {
  if (t.cambio === null) return null;
  const n = t.semanas - 1;
  const semanas = `${n} ${n === 1 ? 'semana' : 'semanas'}`;
  if (Math.abs(t.cambio) < 1) return `igual que hace ${semanas}`;
  return `${t.cambio > 0 ? 'subió' : 'bajó'} ${colones(Math.abs(t.cambio))} en ${semanas}`;
}

/** La línea del resumen de los lunes: "Subastas (₡/kg en pie, promedio): Macho cebú 301–400 kg ₡1 415, subió ₡35 en 3 semanas; …". */
export function textoPreciosResumen(t: Tendencia[]): string | null {
  if (!t.length) return null;
  return `Subastas (₡/kg en pie, promedio): ${t.map((x) => {
    const cambio = textoCambio(x);
    return `${textoCategoria(x)} ${colones(x.precioKg)}${cambio ? `, ${cambio}` : ''}`;
  }).join('; ')}.`;
}
