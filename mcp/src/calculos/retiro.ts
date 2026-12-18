import type { Aviso } from './avisos.js';
import { diasEntre } from './ganado.js';
import { fechaCR } from './numeros.js';

/**
 * Tiempo de retiro: días que hay que esperar después de ciertos medicamentos antes de vender el animal para carne.
 * Un tratamiento con `retiroDias` deja al animal en retiro hasta `fecha + retiroDias` (ese día ya es libre).
 * Un tratamiento sin dato (anotado antes de que existiera el catálogo) no deja vender hasta que alguien diga los días del producto.
 */

/** Ninguna etiqueta pasa de un año: un tratamiento sin dato más viejo que esto ya no puede tener al animal en retiro. */
export const RETIRO_MAX_DIAS = 365;
/** Con cuántos días de anticipación se avisa que un animal sale de retiro. */
export const AVISO_SALE_DE_RETIRO_DIAS = 7;

const DIA_MS = 86_400_000;
export const sumarDias = (iso: string, dias: number): string =>
  new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + dias * DIA_MS).toISOString().slice(0, 10);

export interface TratamientoParaRetiro {
  animalId: string;
  fecha: string;
  producto: string;
  /** null: el producto no tenía días de retiro cuando se anotó. */
  retiroDias: number | null;
}

export type EstadoRetiro = 'libre' | 'en_retiro' | 'sin_dato';

export interface RetiroAnimal {
  /** sin_dato manda sobre en_retiro: en los dos casos no se vende, pero sin dato hay que preguntar. */
  estado: EstadoRetiro;
  /** Desde qué día se puede vender por los productos con dato (el más lejano); null si ninguno lo detiene. */
  libreDesde: string | null;
  /** El producto que pone esa fecha y cuándo se aplicó. */
  producto: string | null;
  aplicado: string | null;
  /** Días que faltan para `libreDesde` contados desde la fecha que se evalúa. */
  faltanDias: number | null;
  /** Productos sin dato de retiro aplicados en el último año: hasta saber sus días no se vende. */
  sinDato: { producto: string; aplicado: string }[];
}

const LIBRE: RetiroAnimal = { estado: 'libre', libreDesde: null, producto: null, aplicado: null, faltanDias: null, sinDato: [] };

/**
 * Estado de retiro de cada animal en `fecha` (el día de la venta, o hoy). Cuentan todos los tratamientos anotados, aunque sean
 * de después de esa fecha: así una venta con fecha vieja no esquiva un tratamiento (si el animal lo recibió, estaba en la finca).
 * Devuelve solo los animales que algo detiene; los que no están en el mapa están libres.
 */
export function retiros(tratamientos: TratamientoParaRetiro[], fecha: string): Map<string, RetiroAnimal> {
  const salida = new Map<string, RetiroAnimal>();
  const hace = sumarDias(fecha, -RETIRO_MAX_DIAS);
  const ordenados = [...tratamientos].sort((a, b) => a.fecha.localeCompare(b.fecha));
  for (const t of ordenados) {
    const r = salida.get(t.animalId) ?? { ...LIBRE, sinDato: [] };
    if (t.retiroDias === null) {
      if (t.fecha <= hace) continue;
      const previo = r.sinDato.find((s) => s.producto === t.producto);
      if (previo) previo.aplicado = t.fecha; // van en orden: queda la aplicación más reciente
      else r.sinDato.push({ producto: t.producto, aplicado: t.fecha });
    } else {
      const libre = sumarDias(t.fecha, t.retiroDias);
      if (libre <= fecha) continue;
      // El más lejano gana; con dos iguales, el aplicado de último.
      if (r.libreDesde === null || libre >= r.libreDesde) Object.assign(r, { libreDesde: libre, producto: t.producto, aplicado: t.fecha });
    }
    if (r.libreDesde !== null || r.sinDato.length) salida.set(t.animalId, r);
  }
  for (const r of salida.values()) {
    r.faltanDias = r.libreDesde === null ? null : diasEntre(fecha, r.libreDesde);
    r.estado = r.sinDato.length ? 'sin_dato' : 'en_retiro';
  }
  return salida;
}

export const retiroDe = (mapa: Map<string, RetiroAnimal>, animalId: string): RetiroAnimal => mapa.get(animalId) ?? LIBRE;

/** "en retiro hasta el 14/01/2027 (Ivermectina)" / "sin dato de retiro de Vitamina AD3" / "libre". */
export function textoRetiro(r: RetiroAnimal): string {
  const partes: string[] = [];
  if (r.libreDesde) partes.push(`en retiro hasta el ${fechaCR(r.libreDesde)} (${r.producto})`);
  if (r.sinDato.length) partes.push(`sin dato de retiro de ${r.sinDato.map((s) => s.producto).join(', ')}`);
  return partes.length ? partes.join('; ') : 'libre';
}

const listaAretes = (aretes: string[]) =>
  aretes.length <= 1 ? aretes.join('') : `${aretes.slice(0, -1).join(', ')} y ${aretes.at(-1)}`;

/**
 * Aviso de las 6 a. m.: animales que salen de retiro en los próximos días, uno por fecha.
 * `refId` es la fecha en que quedan libres: el recordatorio sale una sola vez por fecha.
 */
export function avisosSaleDeRetiro(
  animales: { id: string; arete: string; retiro: RetiroAnimal }[], hoy: string, dias = AVISO_SALE_DE_RETIRO_DIAS,
): Aviso[] {
  const hasta = sumarDias(hoy, dias);
  const porFecha = new Map<string, { aretes: string[]; productos: Set<string> }>();
  for (const a of animales) {
    const { libreDesde, producto, estado } = a.retiro;
    if (estado !== 'en_retiro' || !libreDesde || libreDesde > hasta) continue;
    const g = porFecha.get(libreDesde) ?? { aretes: [], productos: new Set<string>() };
    g.aretes.push(a.arete || 'sin arete');
    g.productos.add(producto!);
    porFecha.set(libreDesde, g);
  }
  return [...porFecha].sort(([a], [b]) => a.localeCompare(b)).map(([libre, g]) => {
    const aretes = g.aretes.sort((x, y) => x.localeCompare(y, 'es', { numeric: true }));
    const quienes = aretes.length > 8 ? `${aretes.length} animales (${aretes.slice(0, 8).join(', ')}…)` : listaAretes(aretes);
    return {
      tipo: 'sale_de_retiro' as const, refId: libre, dinero: false,
      texto: `Salen de retiro el ${fechaCR(libre)}: ${quienes} (${[...g.productos].join(', ')}). Desde ese día se pueden vender.`,
    };
  });
}

/** Aviso de las 6 a. m.: un lote que el dueño mandó a vender con animales que siguen en retiro. Es de plata (lote de venta). */
export function avisosLoteEnRetiro(
  lotes: { id: string; fecha: string; subasta: string; motivo: string; animales: { arete: string; retiro: RetiroAnimal }[] }[],
): Aviso[] {
  return lotes.flatMap((l) => {
    const enRetiro = l.animales.filter((a) => a.retiro.estado !== 'libre');
    if (!enRetiro.length) return [];
    const detalle = enRetiro.map((a) => `${a.arete || 'sin arete'} ${textoRetiro(a.retiro)}`).join('; ');
    return [{
      tipo: 'lote_en_retiro' as const, refId: l.id, dinero: true,
      texto: `El lote del ${fechaCR(l.fecha)} en ${l.subasta} salió con animales en retiro: ${detalle}. Motivo del dueño: ${l.motivo}`,
    }];
  });
}
