/**
 * Encontrar un animal por cómo lo describe la gente ("la novilla gris de orejas rojas que compramos en Limonal,
 * como de 300 kilos"), filtrando como lo hace el administrador: primero lo seguro (sexo, tipo, subasta, fechas,
 * peso), después las palabras de la descripción, y si quedan varios, qué característica conviene preguntar.
 */

export interface AnimalConSenas {
  id: string;
  arete: string;
  tipo: string;
  sexo: string | null;
  raza: string | null;
  color: string | null;
  senas: string | null;
  obs: string | null;
  subasta: string | null;
  tiquete: string | null;
  fechaIngreso: string;
  pesoActualKg: number;
  /** El de la factura de compra: el dueño muchas veces se acuerda de ese. */
  pesoIngresoKg: number;
  zona: string | null;
}

export interface FiltroSenas {
  sexo?: 'macho' | 'hembra';
  tipo?: string;
  subasta?: string;
  compradoDesde?: string;
  compradoHasta?: string;
  pesoKg?: number;
  zona?: string;
  descripcion?: string;
}

export interface Candidato extends AnimalConSenas { coincide: string[] }

export interface ResultadoSenas {
  candidatos: Candidato[];
  /** Cuántos pasaron los filtros seguros, antes de mirar la descripción. */
  revisados: number;
  /** Si quedan varios: cómo se reparten, para preguntar lo que más separa. */
  reparto: { caracteristica: string; grupos: { valor: string; n: number }[] }[];
}

/** Margen al buscar por peso: la gente dice "como de 300" y el animal pesa 270 o 330. */
export const MARGEN_PESO = 0.12;

const PALABRAS_VACIAS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'que', 'con', 'en', 'y', 'o', 'a', 'al', 'se', 'le', 'lo',
  'tiene', 'trae', 'es', 'esta', 'aquel', 'aquella', 'ese', 'esa', 'animal', 'como', 'mas', 'muy', 'poco', 'uno',
]);

const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Raíz burda para que "rojas", "roja" y "rojo" coincidan. */
export function raiz(palabra: string): string {
  let p = sinTildes(palabra);
  if (p.length > 4 && p.endsWith('es')) p = p.slice(0, -2);
  else if (p.length > 3 && p.endsWith('s')) p = p.slice(0, -1);
  if (p.length > 3 && /[aoe]$/.test(p)) p = p.slice(0, -1);
  return p;
}

export function palabras(texto: string): string[] {
  return sinTildes(texto).split(/[^a-z0-9ñ]+/).filter((p) => p.length > 1 && !PALABRAS_VACIAS.has(p));
}

const MACHOS = ['toro', 'novillo', 'ternero', 'torete', 'toretillo', 'buey', 'macho'];
const HEMBRAS = ['vaca', 'novilla', 'ternera', 'vaquilla', 'hembra'];

export function sexoDe(a: Pick<AnimalConSenas, 'sexo' | 'tipo'>): 'macho' | 'hembra' | null {
  const s = sinTildes(a.sexo ?? '');
  if (s.startsWith('m')) return 'macho';
  if (s.startsWith('h')) return 'hembra';
  const t = sinTildes(a.tipo);
  if (MACHOS.some((m) => t.includes(m))) return 'macho';
  if (HEMBRAS.some((h) => t.includes(h))) return 'hembra';
  return null;
}

const rasgos = (a: AnimalConSenas) => [a.tipo, a.raza, a.color, a.senas, a.obs].filter(Boolean).join(' ');

function rangoPeso(kg: number): string {
  const base = Math.floor(kg / 50) * 50;
  return `${base}–${base + 50} kg`;
}

export function buscarPorSenas(animales: AnimalConSenas[], f: FiltroSenas): ResultadoSenas {
  const contiene = (valor: string | null, buscado?: string) => !buscado || sinTildes(valor ?? '').includes(sinTildes(buscado).trim());
  const seguros = animales.filter((a) =>
    (!f.sexo || sexoDe(a) === f.sexo)
    && (!f.tipo || sinTildes(a.tipo) === sinTildes(f.tipo).trim())
    && contiene(a.subasta, f.subasta)
    && contiene(a.zona, f.zona)
    && (!f.compradoDesde || a.fechaIngreso >= f.compradoDesde)
    && (!f.compradoHasta || a.fechaIngreso <= f.compradoHasta)
    && (!f.pesoKg || [a.pesoActualKg, a.pesoIngresoKg].some((p) => Math.abs(p - f.pesoKg!) <= f.pesoKg! * MARGEN_PESO)));

  const candidatos = puntuar(seguros, palabras(f.descripcion ?? ''));

  const reparto = candidatos.length > 1 ? repartir(candidatos) : [];
  return { candidatos, revisados: seguros.length, reparto };
}

/**
 * Ordena los animales según cuánto coinciden con las palabras de la descripción.
 * Recibe las palabras ya limpias (sin "la", "que", "tiene"...). Cada candidato lleva en `coincide` las palabras que le pegaron.
 */
function puntuar(animales: AnimalConSenas[], buscadas: string[]): Candidato[] {
  const raices = [...new Set(buscadas)].map((p) => ({ p, r: raiz(p) }));
  const todos = animales.map((a): Candidato => {
    const suyas = palabras(rasgos(a)).map(raiz);
    return { ...a, coincide: raices.filter(({ r }) => suyas.some((s) => s === r || (r.length >= 4 && s.startsWith(r)))).map(({ p }) => p) };
  });
  // Como el administrador: se queda con los que más coinciden. Si ninguna palabra pegó (las señas no se anotaron),
  // no descarta a nadie: devuelve todos los que pasaron los filtros seguros para preguntar otra cosa.
  const mejor = Math.max(0, ...todos.map((a) => a.coincide.length));
  return mejor === 0 ? todos : todos.filter((a) => a.coincide.length === mejor);
}

/** Para cada característica, cómo se reparten los candidatos; primero la que más los separa. */
function repartir(cands: Candidato[]): ResultadoSenas['reparto'] {
  const por: [string, (a: Candidato) => string | null][] = [
    ['color', (a) => a.color], ['sexo', (a) => sexoDe(a)], ['tipo', (a) => a.tipo], ['raza', (a) => a.raza],
    ['subasta', (a) => a.subasta], ['zona', (a) => a.zona], ['peso', (a) => rangoPeso(a.pesoActualKg)],
  ];
  return por
    .map(([caracteristica, valor]) => {
      const n = new Map<string, number>();
      for (const a of cands) {
        const v = valor(a)?.trim() || 'sin dato';
        n.set(v, (n.get(v) ?? 0) + 1);
      }
      return { caracteristica, grupos: [...n].map(([v, c]) => ({ valor: v, n: c })).sort((x, y) => y.n - x.n) };
    })
    // Sirve preguntar lo que parte el grupo: más valores conocidos y el grupo más grande lo más chico posible.
    .filter((r) => r.grupos.filter((g) => g.valor !== 'sin dato').length > 1)
    .sort((x, y) => x.grupos[0].n - y.grupos[0].n);
}
