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
 * - La receta del mixer es el total del día, no por animal: si entran o salen animales, lo que come cada uno cambia aunque
 *   la receta no. Por eso, si el número de cabezas cambió 5 % o más desde que empezó la receta (PCT_CABEZAS), lo primero
 *   es ajustarla por cabeza; y la racha se corta el día en que el número de cabezas cambia en esa misma medida (como
 *   cuando cambia la receta). Un cambio menor (50 → 49 es 2 %) queda dentro de lo que ya se mueve el comedero de un día
 *   a otro: mandan las lecturas y el cambio se menciona de paso.
 * - Un día con la mezcla anulada no se sirvió la receta (o no quedó anotada): la lectura del día siguiente no dice cómo
 *   comen con ella, así que no cuenta y corta la racha.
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
/**
 * Desde qué cambio en el número de cabezas (en %) se ajusta primero por cabeza y se corta la racha. Igual que PCT_SUBIR:
 * si cambian menos animales que lo que se subiría de una vez, ajustar por cabeza movería la receta menos que la lectura,
 * y las lecturas (que ya miden a esos animales) dicen mejor si falta o sobra. Con 50 cabezas, desde 3 animales (6 %).
 */
export const PCT_CABEZAS = 5;
/** Cuánto cambió el número de cabezas, en % (de `desde` a `hasta`). */
export const pctCabezas = (desde: number, hasta: number) => redondear2((hasta / desde - 1) * 100);
/** Si de `desde` a `hasta` cambiaron bastantes cabezas para ajustar por cabeza (o cortar la racha). Sin dato en uno solo, sí. */
export function cambioDeCabezas(desde: number | undefined, hasta: number | undefined): boolean {
  if (desde === undefined || hasta === undefined) return desde !== hasta;
  if (desde === hasta) return false;
  return desde <= 0 || Math.abs(pctCabezas(desde, hasta)) >= PCT_CABEZAS;
}
/** Cuántos días se muestran por defecto (OSU: al menos 4). */
export const DIAS_A_MOSTRAR = 10;
/**
 * Lo mínimo para decir «sobra». En la escala de SDSU, una capa delgada (1) todavía es «justo»; menos de 5 % de lo
 * servido es eso, no sobra.
 */
export const PCT_SOBRA_MIN = 5;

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
  /** Cada zona con su lectura, por nombre (para decir cuál quedó cómo en un día mixto). */
  porZona: { zona: string; lectura: Lectura }[];
}

export type TipoSugerencia = 'subir' | 'bajar' | 'por_cabeza' | 'mantener' | 'sin_lecturas';

/** Lo que dice el mixer de esos días, para no comparar lecturas que no se pueden comparar. */
export interface ContextoMixer {
  /** Cuántas cabezas comieron lo que mide cada lectura: las del día anterior, el día en que se sirvió. Por fecha de lectura. */
  cabezasDeLectura?: Record<string, number>;
  /** Fechas de lectura cuyo día servido (el anterior) tuvo la mezcla anulada. */
  anuladas?: string[];
  /** Con cuántas cabezas empezó la receta de ahora (el primer día con animales desde que rige). */
  cabezasReceta?: number;
  /** Cuántas hay hoy (las que comen la mezcla de hoy). */
  cabezasHoy?: number;
}

export interface Sugerencia {
  tipo: TipoSugerencia;
  /** Porcentaje a subir (+) o bajar (−); 0 si se mantiene. */
  pct: number;
  /** Por cuánto se multiplica cada insumo de la receta (1 si se mantiene). */
  factor: number;
  /** Solo al ajustar por cabeza: con cuántas empezó la receta y cuántas hay hoy. */
  cabezas?: { receta: number; hoy: number };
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
      porZona: ls.map((l) => ({ zona: l.zona, lectura: l.lectura })).sort((a, b) => (a.zona < b.zona ? -1 : 1)),
    };
  });
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** Qué decir de un día en que las zonas no quedaron igual, según lo que haya en cada una. */
function motivoMixto(d: Dia): string {
  const cuales = d.porZona.map((z) => `${z.zona}: ${LECTURA_LEGIBLE[z.lectura]}`).join('; ');
  const hay = new Set(d.porZona.map((z) => z.lectura));
  const consejo = hay.has('vacio') && hay.has('sobra')
    ? 'En una falta y en otra sobra: antes de tocar la receta, revise cómo se reparte el mixer entre los comederos.'
    : hay.has('vacio')
      ? 'Ninguna sobró, pero en una no quedó nada: revise si a esa le toca menos del mixer o tiene más animales, antes de subir toda la receta.'
      : 'Ninguna quedó vacía, pero en una sobró: revise cómo se reparte el mixer antes de bajar toda la receta.';
  return `Las zonas del estabulado no quedaron igual (${cuales}). ${consejo}`;
}

const sinCambio = (o: Omit<Sugerencia, 'pct' | 'factor'>): Sugerencia => ({ ...o, pct: 0, factor: 1 });

/**
 * La sugerencia para la receta. Solo cuentan las lecturas de después del día en que empezó la receta de ahora: la
 * lectura de la mañana dice cómo comieron el día anterior. La última lectura tiene que ser de hoy o de ayer.
 * Con el contexto del mixer: si las cabezas cambiaron PCT_CABEZAS o más desde que empezó la receta, primero se ajusta por
 * cabeza; si cambiaron menos, mandan las lecturas y se menciona de paso. La racha se corta donde el número de cabezas
 * cambia en esa misma medida, y un día con la mezcla anulada no cuenta.
 */
export function sugerirAjuste(lecturas: LecturaComedero[], recetaDesde: string, hoy: string, mixer: ContextoMixer = {}): Sugerencia {
  const { cabezasReceta: antes, cabezasHoy: ahora } = mixer;
  if (!antes || !ahora || antes === ahora) return segunLecturas(lecturas, recetaDesde, hoy, mixer);
  const pct = pctCabezas(antes, ahora);
  if (cambioDeCabezas(antes, ahora)) {
    const factor = ahora / antes;
    return {
      tipo: 'por_cabeza', pct, factor, diasSeguidos: 0, lectura: null, cabezas: { receta: antes, hoy: ahora },
      motivo: `La receta del ${fechaCR(recetaDesde)} empezó con ${plural(antes, 'cabeza', 'cabezas')} y hoy hay ${ahora} en el estabulado: `
        + `la receta es para todo el estabulado, así que a cada animal le toca ${ahora > antes ? 'menos' : 'más'} que antes. `
        + `Para dar lo mismo por animal, primero hay que ajustarla por cabeza (× ${ahora} ÷ ${antes}). `
        + 'Después de ajustarla, las lecturas del comedero vuelven a contar.',
    };
  }
  // Cambio pequeño: no tapa las lecturas (con 49 en vez de 50 y el comedero vacío, falta comida, no sobra).
  const s = segunLecturas(lecturas, recetaDesde, hoy, mixer);
  return {
    ...s,
    motivo: `${s.motivo} De paso: la receta empezó con ${plural(antes, 'cabeza', 'cabezas')} y hoy hay ${ahora} `
      + `(${String(Math.abs(pct)).replace('.', ',')} % ${pct > 0 ? 'más' : 'menos'}); es menos de ${PCT_CABEZAS} %, así que no hace falta ajustarla por cabeza: `
      + 'mandan las lecturas.',
  };
}

/** La sugerencia solo por las lecturas (las cabezas solo cortan la racha si cambian PCT_CABEZAS o más). */
function segunLecturas(lecturas: LecturaComedero[], recetaDesde: string, hoy: string, mixer: ContextoMixer): Sugerencia {
  const todos = porDia(lecturas.filter((l) => l.fecha <= hoy));
  if (!todos.length) {
    return sinCambio({ tipo: 'sin_lecturas', diasSeguidos: 0, lectura: null, motivo: 'Todavía no hay lecturas del comedero.' });
  }
  if (todos[0].fecha < sumarDias(hoy, -1)) {
    return sinCambio({
      tipo: 'sin_lecturas', diasSeguidos: 0, lectura: null,
      motivo: `La última lectura es del ${fechaCR(todos[0].fecha)}: anote la de hoy para poder sugerir.`,
    });
  }
  const dias = todos.filter((d) => d.fecha > recetaDesde);
  if (!dias.length) {
    return sinCambio({
      tipo: 'mantener', diasSeguidos: 0, lectura: todos[0].lectura,
      motivo: `La receta empezó el ${fechaCR(recetaDesde)}: las lecturas de ese día para atrás son de la receta anterior. Espere a ver cómo comen con la nueva.`,
    });
  }
  const anuladas = new Set(mixer.anuladas ?? []);
  if (anuladas.has(dias[0].fecha)) {
    return sinCambio({
      tipo: 'mantener', diasSeguidos: 0, lectura: dias[0].lectura,
      motivo: `La mezcla del ${fechaCR(sumarDias(dias[0].fecha, -1))} está anulada: la lectura del ${fechaCR(dias[0].fecha)} no dice cómo comen `
        + 'con la receta, así que no cuenta. Anote la de mañana.',
    });
  }
  const cabezas = (f: string) => mixer.cabezasDeLectura?.[f];
  // Días seguidos (sin saltarse ninguno) con la misma lectura que el último, sin mezcla anulada y sin un cambio de cabezas
  // de PCT_CABEZAS o más respecto del último (comparar con el último también corta si salen de a poco: 50, 49, 48, 47).
  const ultima = dias[0].lectura;
  const mismaRacha = (i: number) => dias[i].lectura === ultima && dias[i].fecha === sumarDias(dias[i - 1].fecha, -1);
  let seguidos = 1;
  while (seguidos < dias.length && mismaRacha(seguidos) && !anuladas.has(dias[seguidos].fecha)
    && !cambioDeCabezas(cabezas(dias[seguidos].fecha), cabezas(dias[0].fecha))) seguidos++;
  const cortoCabezas = seguidos < dias.length && mismaRacha(seguidos) && !anuladas.has(dias[seguidos].fecha);
  const desde = cortoCabezas
    ? ' (desde que cambió el número de animales)'
    : dias.length < todos.length && seguidos === dias.length ? ` (desde que empezó la receta del ${fechaCR(recetaDesde)})` : '';

  if (ultima === 'vacio' && seguidos >= DIAS_VACIO) {
    return {
      tipo: 'subir', pct: PCT_SUBIR, factor: 1 + PCT_SUBIR / 100, diasSeguidos: seguidos, lectura: ultima,
      motivo: `El comedero quedó vacío ${seguidos} días seguidos${desde}, sin un solo día justo: se están quedando con hambre.`,
    };
  }
  if (ultima === 'sobra' && seguidos >= DIAS_SOBRA) {
    const conPct = dias.slice(0, seguidos).filter((d) => d.sobraPct !== null);
    const promedio = conPct.length ? conPct.reduce((s, d) => s + (d.sobraPct ?? 0), 0) / conPct.length : null;
    const pct = promedio === null ? PCT_BAJAR_MIN : Math.min(PCT_BAJAR_MAX, Math.max(PCT_BAJAR_MIN, Math.round(promedio)));
    return {
      tipo: 'bajar', pct: -pct, factor: 1 - pct / 100, diasSeguidos: seguidos, lectura: ultima,
      motivo: `Sobró comida ${seguidos} días seguidos${desde}`
        + (promedio === null ? '.' : ` (en promedio ${Math.round(promedio)} % de lo servido).`) + ' Eso es alimento que se bota.',
    };
  }
  const motivo: Record<LecturaDia, string> = {
    vacio: `Lleva ${plural(seguidos, 'día', 'días')} vacío${desde}. Si llega a ${DIAS_VACIO} seguidos sin un día justo, conviene subir.`,
    justo: 'El comedero quedó justo: así se quiere. No hay que cambiar la receta.',
    sobra: `Sobró ${seguidos === 1 ? 'un día' : `${seguidos} días`}${desde}. Un solo día puede ser el calor o la lluvia; si sobra mañana también, conviene bajar.`,
    mixto: motivoMixto(dias[0]),
  };
  return sinCambio({ tipo: 'mantener', diasSeguidos: seguidos, lectura: ultima, motivo: motivo[ultima] });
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
  return recetaPorFactor(lineas, 1 + pct / 100);
}

/** La receta multiplicada por un factor (por ejemplo, cabezas de hoy ÷ cabezas con que empezó), insumo por insumo. */
export function recetaPorFactor(lineas: LineaReceta[], factor: number): LineaSugerida[] {
  return lineas.map((l) => {
    const sugerida = redondear2(l.cantidadDiaria * factor);
    return { ...l, sugerida, diferencia: redondear2(sugerida - l.cantidadDiaria) };
  });
}
