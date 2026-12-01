import type { Aviso } from './avisos.js';
import { fechaCR } from './numeros.js';
import { diasEntre } from './ganado.js';

/**
 * Reglas del campo (entrevista con el administrador de BIV, 2026-12-01):
 * - En potrero con suplemento lo normal es cerca de 1 kg al día; depende de la dieta, la raza y la genética.
 * - A un animal recién comprado se le da un mes antes de juzgarlo: el primer mes cuesta ver el cambio.
 */
export const DIAS_GRACIA = 30;
/** Por debajo de esto (kg/día desde el ingreso), pasado el mes de gracia, el animal engorda poco. */
export const KG_DIA_BAJO = 0.5;
/** Sin pesarse en este tiempo, la finca no sabe cómo van engordando. */
export const DIAS_SIN_PESAR = 45;

/** Sin tildes, minúsculas y espacios simples. */
export const normalizarTexto = (s: string): string =>
  s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');

/** ¿Este tratamiento cuenta para la regla del plan? ("desparasit" reconoce "Desparasitante Ivomec"). */
export const cuentaParaPlan = (producto: string, clave: string): boolean => normalizarTexto(producto).includes(normalizarTexto(clave));

export interface PlanSanitario {
  id: string;
  nombre: string;
  producto: string;
  cadaDias: number;
}

export interface AnimalParaPlan {
  id: string;
  arete: string;
  fechaIngreso: string;
}

export interface EstadoPlan {
  plan: PlanSanitario;
  /** Animales en finca a los que ya les toca (o se les pasó): nunca lo recibieron en la finca o hace más de cadaDias. */
  pendientes: { id: string; arete: string; ultima: string | null; dias: number }[];
  alDia: number;
}

/**
 * Para cada plan, qué animales en finca están pendientes. Un animal recién llegado cuenta desde su ingreso
 * (no se le exige el tratamiento el mismo día que entra).
 */
export function estadoPlanes(
  planes: PlanSanitario[],
  animales: AnimalParaPlan[],
  tratamientos: { animalId: string; fecha: string; producto: string }[],
  hoy: string,
): EstadoPlan[] {
  return planes.map((plan) => {
    const ultima = new Map<string, string>();
    for (const t of tratamientos) {
      if (t.fecha > hoy || !cuentaParaPlan(t.producto, plan.producto)) continue;
      const u = ultima.get(t.animalId);
      if (!u || t.fecha > u) ultima.set(t.animalId, t.fecha);
    }
    const pendientes: EstadoPlan['pendientes'] = [];
    let alDia = 0;
    for (const a of animales) {
      const u = ultima.get(a.id) ?? null;
      const dias = diasEntre(u ?? a.fechaIngreso, hoy);
      if (dias >= plan.cadaDias) pendientes.push({ id: a.id, arete: a.arete, ultima: u, dias });
      else alDia++;
    }
    pendientes.sort((x, y) => y.dias - x.dias);
    return { plan, pendientes, alDia };
  });
}

export const TIPOS_HALLAZGO = ['falta', 'vampiro', 'gusanera', 'cojera', 'herida', 'enfermo', 'flaco', 'otro'] as const;
export type TipoHallazgo = (typeof TIPOS_HALLAZGO)[number];

export const HALLAZGO_LEGIBLE: Record<TipoHallazgo, string> = {
  falta: 'falta ganado', vampiro: 'picado de vampiro', gusanera: 'gusanera', cojera: 'cojo', herida: 'herida o golpe',
  enfermo: 'enfermo', flaco: 'flaco', otro: 'otro',
};


export interface EntradaCampo {
  animales: { id: string; arete: string; diasEnFinca: number; kgDiaTotal: number | null; gananciaUltimaKg: number | null; pesoActualKg: number }[];
  sinPesar: number;
  planes: EstadoPlan[];
  hallazgos: { id: string; fecha: string; tipo: string; detalle: string | null; arete: string | null; zona: string | null }[];
}

const kg1 = (n: number) => new Intl.NumberFormat('es-CR', { maximumFractionDigits: 1 }).format(n);

/** Avisos del campo: engorde, pesas, calendario sanitario y lo que se vio en las rondas. */
export function avisosCampo(e: EntradaCampo): Aviso[] {
  const avisos: Aviso[] = [];
  for (const a of e.animales) {
    const nombre = a.arete || 'sin arete';
    if (a.gananciaUltimaKg !== null && a.gananciaUltimaKg < 0) {
      avisos.push({ tipo: 'perdio_peso', refId: a.id, arete: nombre, dinero: false,
        texto: `El animal ${nombre} bajó ${kg1(-a.gananciaUltimaKg)} kg en la última pesa (de ${kg1(a.pesoActualKg - a.gananciaUltimaKg)} a ${kg1(a.pesoActualKg)} kg): revise parásitos, patas y comida.` });
    } else if (a.diasEnFinca >= DIAS_GRACIA && a.kgDiaTotal !== null && a.kgDiaTotal < KG_DIA_BAJO) {
      avisos.push({ tipo: 'engorda_poco', refId: a.id, arete: nombre, dinero: false,
        texto: `El animal ${nombre} gana ${kg1(a.kgDiaTotal)} kg al día desde que entró (en potrero con suplemento lo normal ronda 1 kg).` });
    }
  }
  if (e.sinPesar > 0) {
    avisos.push({ tipo: 'sin_pesar', refId: 'finca', dinero: false,
      texto: `${e.sinPesar} ${e.sinPesar === 1 ? 'animal lleva' : 'animales llevan'} más de ${DIAS_SIN_PESAR} días sin pesarse: sin pesas no se sabe cuáles engordan.` });
  }
  for (const p of e.planes) {
    if (!p.pendientes.length) continue;
    const n = p.pendientes.length;
    avisos.push({ tipo: 'tratamiento_pendiente', refId: p.plan.id, dinero: false,
      texto: `${p.plan.nombre}: ${n === 1 ? `al ${p.pendientes[0].arete || 'animal sin arete'} le toca` : `a ${n} animales les toca`} (cada ${p.plan.cadaDias} días).` });
  }
  for (const h of e.hallazgos) {
    const que = HALLAZGO_LEGIBLE[h.tipo as TipoHallazgo] ?? h.tipo;
    const quien = h.arete ? `El ${h.arete}` : h.zona ?? 'En la finca';
    const texto = h.tipo === 'falta'
      ? `${h.zona ?? 'Un potrero'}: ${h.detalle ?? 'falta ganado'} (desde el ${fechaCR(h.fecha)}).`
      : `${quien}${h.arete && h.zona ? ` (${h.zona})` : ''}: ${que}${h.detalle ? `, ${h.detalle}` : ''}. Sin atender desde el ${fechaCR(h.fecha)}.`;
    avisos.push({ tipo: 'hallazgo_abierto', refId: h.id, arete: undefined, dinero: false, texto });
  }
  return avisos;
}
