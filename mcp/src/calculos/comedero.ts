import { fechaCR, redondear2 } from './numeros.js';
import { sumarDias } from './retiro.js';

/**
 * Lectura de comedero del estabulado y la sugerencia para la receta del mixer. Sin IA: solo contar días.
 *
 * Escala: la de South Dakota State University (puntaje 0 a 4), llevada a tres palabras de la finca:
 *   vacío = 0 (no quedó nada), justo = ½ a 1 (migajas o una capa delgada), sobra = 2 a 4 (un cuarto o más).
 *   https://extension.sdstate.edu/feed-bunk-management
 *
 * Reglas (de guías de extensión de universidades):
 * - SDSU: lo ideal es comedero en 0 casi todos los días y en ½ unos 3 o 4 de cada 10; no subir más seguido que cada
 *   3 a 5 días. Si queda vacío 3 días seguidos sin un solo día justo, los animales se están quedando con hambre:
 *   se sugiere subir.
 * - Nebraska (UNL BeefWatch): después de subir 4 a 6 %, esperar tres días antes de volver a subir. Por eso se sube 5 %
 *   y solo cuentan las lecturas con la receta nueva.
 *   https://beef.unl.edu/beefwatch/consistency-key-proper-feed-bunk-management
 * - Ohio State (Extension): no subir más de 10 % de una vez; bajar más de 10 % se justifica a veces para que limpien el
 *   comedero; tener a mano al menos 4 días de lecturas.
 *   https://u.osu.edu/henryag/2019/09/23/feedbunk-management-key-to-animal-health-and-performance
 *   Con sobra 2 días seguidos (uno solo puede ser la lluvia o el calor) se sugiere bajar: lo que dijeron que sobró, entre
 *   5 y 10 %; si no lo dijeron, 5 %.
 */

export const LECTURAS = ['vacio', 'justo', 'sobra'] as const;
export type Lectura = (typeof LECTURAS)[number];

/** Días seguidos con el comedero vacío para sugerir subir. */
export const DIAS_VACIO = 3;
/** Días seguidos con sobra para sugerir bajar. */
export const DIAS_SOBRA = 2;
/** Cuánto subir de una vez (UNL: 4 a 6 %). */
export const PCT_SUBIR = 5;
/** Cuánto bajar: lo que sobró, entre estos dos (OSU: más de 10 % solo a veces). */
export const PCT_BAJAR_MIN = 5;
export const PCT_BAJAR_MAX = 10;
/** Cuántos días se muestran por defecto (OSU: al menos 4). */
export const DIAS_A_MOSTRAR = 10;

export const LECTURA_LEGIBLE: Record<Lectura, string> = { vacio: 'vacío', justo: 'justo', sobra: 'con sobra' };
/** El puntaje de SDSU que corresponde a cada palabra. */
export const PUNTAJE_SDSU: Record<Lectura, string> = { vacio: '0', justo: '½ a 1', sobra: '2 a 4' };

export interface LecturaComedero {
  fecha: string;
  zona: string;
  lectura: Lectura;
  sobraPct: number | null;
}

/** Cómo quedó el estabulado un día: si todas las zonas leídas coinciden, esa; si no, mixto. */
export type LecturaDia = Lectura | 'mixto';

export interface Dia {
  fecha: string;
  lectura: LecturaDia;
  zonas: string[];
  /** Promedio de lo que dijeron que sobró ese día (null si nadie lo dijo). */
  sobraPct: number | null;
}

export type TipoSugerencia = 'subir' | 'bajar' | 'mantener' | 'sin_lecturas';

export interface Sugerencia {
  tipo: TipoSugerencia;
  /** Porcentaje a subir (+) o bajar (−); 0 si se mantiene. */
  pct: number;
  /** Cuántos días seguidos iguales lleva (los que cuentan con la receta de ahora). */
  diasSeguidos: number;
  /** La lectura de esos días seguidos. */
  lectura: LecturaDia | null;
  /** Por qué, en palabras de la finca. */
  motivo: string;
}

/** Junta las lecturas por día (de la más nueva a la más vieja). */
export function porDia(lecturas: LecturaComedero[]): Dia[] {
  const dias = new Map<string, LecturaComedero[]>();
  for (const l of lecturas) dias.set(l.fecha, [...(dias.get(l.fecha) ?? []), l]);
  return [...dias.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([fecha, ls]) => {
    const distintas = new Set(ls.map((l) => l.lectura));
    const conPct = ls.filter((l) => l.sobraPct !== null);
    return {
      fecha,
      lectura: distintas.size === 1 ? ls[0].lectura : 'mixto',
      zonas: ls.map((l) => l.zona).sort(),
      sobraPct: conPct.length ? redondear2(conPct.reduce((s, l) => s + (l.sobraPct ?? 0), 0) / conPct.length) : null,
    };
  });
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/**
 * La sugerencia para la receta. Solo cuentan las lecturas de después del día en que empezó la receta de ahora: la
 * lectura de la mañana dice cómo comieron el día anterior. La última lectura tiene que ser de hoy o de ayer.
 */
export function sugerirAjuste(lecturas: LecturaComedero[], recetaDesde: string, hoy: string): Sugerencia {
  const todos = porDia(lecturas.filter((l) => l.fecha <= hoy));
  if (!todos.length) {
    return { tipo: 'sin_lecturas', pct: 0, diasSeguidos: 0, lectura: null, motivo: 'Todavía no hay lecturas del comedero.' };
  }
  if (todos[0].fecha < sumarDias(hoy, -1)) {
    return {
      tipo: 'sin_lecturas', pct: 0, diasSeguidos: 0, lectura: null,
      motivo: `La última lectura es del ${fechaCR(todos[0].fecha)}: anote la de hoy para poder sugerir.`,
    };
  }
  const dias = todos.filter((d) => d.fecha > recetaDesde);
  if (!dias.length) {
    return {
      tipo: 'mantener', pct: 0, diasSeguidos: 0, lectura: todos[0].lectura,
      motivo: `La receta empezó el ${fechaCR(recetaDesde)}: las lecturas de ese día para atrás son de la receta anterior. Espere a ver cómo comen con la nueva.`,
    };
  }
  // Días seguidos (sin saltarse ninguno) con la misma lectura que el último.
  const ultima = dias[0].lectura;
  let seguidos = 1;
  while (seguidos < dias.length && dias[seguidos].lectura === ultima && dias[seguidos].fecha === sumarDias(dias[seguidos - 1].fecha, -1)) seguidos++;
  const conRecetaNueva = dias.length < todos.length && seguidos === dias.length ? ` (desde que empezó la receta del ${fechaCR(recetaDesde)})` : '';

  if (ultima === 'vacio' && seguidos >= DIAS_VACIO) {
    return {
      tipo: 'subir', pct: PCT_SUBIR, diasSeguidos: seguidos, lectura: ultima,
      motivo: `El comedero quedó vacío ${seguidos} días seguidos${conRecetaNueva}, sin un solo día justo: se están quedando con hambre.`,
    };
  }
  if (ultima === 'sobra' && seguidos >= DIAS_SOBRA) {
    const conPct = dias.slice(0, seguidos).filter((d) => d.sobraPct !== null);
    const promedio = conPct.length ? conPct.reduce((s, d) => s + (d.sobraPct ?? 0), 0) / conPct.length : null;
    const pct = promedio === null ? PCT_BAJAR_MIN : Math.min(PCT_BAJAR_MAX, Math.max(PCT_BAJAR_MIN, Math.round(promedio)));
    return {
      tipo: 'bajar', pct: -pct, diasSeguidos: seguidos, lectura: ultima,
      motivo: `Sobró comida ${seguidos} días seguidos${conRecetaNueva}`
        + (promedio === null ? '.' : ` (en promedio ${Math.round(promedio)} % de lo servido).`) + ' Eso es alimento que se bota.',
    };
  }
  const motivo: Record<LecturaDia, string> = {
    vacio: `Lleva ${plural(seguidos, 'día', 'días')} vacío${conRecetaNueva}. Si llega a ${DIAS_VACIO} seguidos sin un día justo, conviene subir.`,
    justo: 'El comedero quedó justo: así se quiere. No hay que cambiar la receta.',
    sobra: `Sobró ${seguidos === 1 ? 'un día' : `${seguidos} días`}${conRecetaNueva}. Un solo día puede ser el calor o la lluvia; si sobra mañana también, conviene bajar.`,
    mixto: 'Las zonas del estabulado no quedaron igual: en una sobra y en otra falta. Antes de tocar la receta, revise cómo se reparte el mixer entre los comederos.',
  };
  return { tipo: 'mantener', pct: 0, diasSeguidos: seguidos, lectura: ultima, motivo: motivo[ultima] };
}

export interface LineaReceta {
  insumo: string;
  unidad: string;
  cantidadDiaria: number;
}

export interface LineaSugerida extends LineaReceta {
  sugerida: number;
  diferencia: number;
}

/** La receta con el porcentaje aplicado, insumo por insumo (a 2 decimales). */
export function recetaAjustada(lineas: LineaReceta[], pct: number): LineaSugerida[] {
  return lineas.map((l) => {
    const sugerida = redondear2(l.cantidadDiaria * (1 + pct / 100));
    return { ...l, sugerida, diferencia: redondear2(sugerida - l.cantidadDiaria) };
  });
}
