import { diasEntre, type Pesada } from './ganado.js';
import { fechaCR, redondear2 } from './numeros.js';
import { sumarDias } from './retiro.js';
import { normalizarTexto } from './salud.js';

/**
 * Pronóstico de venta: a qué ritmo engorda cada animal y cuándo llega al peso al que vende la finca. Sin IA.
 *
 * El ritmo sale de las últimas pesas (el punto de partida cuenta como la primera: ver punto-de-partida.ts): con 3 o
 * más, la recta que mejor pasa por ellas (regresión lineal simple), que no se deja llevar por una sola pesa mala; con 2,
 * la diferencia entre las dos; con 1, todavía no hay ritmo. Se usan las últimas 4 porque lo que importa es cómo engorda ahora, no hace meses.
 */

const ULTIMAS = 4;
/** Una pesa de hace más de esto ya no dice cómo está engordando hoy. */
export const DIAS_PESA_VIEJA = 45;

export type Confianza = 'alta' | 'baja';

export interface Tendencia {
  /** Kilos por día; null si todavía no hay con qué calcular. */
  kgDia: number | null;
  /** Cuántas pesas (con la de ingreso) se usaron. */
  pesas: number;
  ultimaFecha: string;
  ultimoPesoKg: number;
  confianza: Confianza;
  /** Por qué la confianza es baja, en palabras de la finca. */
  motivo: string | null;
}

/** El ritmo de engorde con la pesa de ingreso y las demás (en cualquier orden). Dos pesas el mismo día: cuenta la última anotada. */
export function tendenciaPeso(serie: Pesada[], hoy: string): Tendencia {
  const porDia = new Map<string, number>();
  for (const p of [...serie].sort((a, b) => a.fecha.localeCompare(b.fecha))) porDia.set(p.fecha, p.pesoKg);
  const puntos = [...porDia].map(([fecha, pesoKg]) => ({ fecha, pesoKg })).slice(-ULTIMAS);
  const ultima = puntos[puntos.length - 1];
  const vieja = diasEntre(ultima.fecha, hoy) > DIAS_PESA_VIEJA;
  const base = { pesas: puntos.length, ultimaFecha: ultima.fecha, ultimoPesoKg: ultima.pesoKg };
  if (puntos.length < 2) return { ...base, kgDia: null, confianza: 'baja', motivo: 'solo tiene el peso de entrada: falta pesarlo' };

  const x = puntos.map((p) => diasEntre(puntos[0].fecha, p.fecha));
  const y = puntos.map((p) => p.pesoKg);
  let kgDia: number;
  if (puntos.length === 2) {
    kgDia = (y[1] - y[0]) / x[1];
  } else {
    const mx = x.reduce((s, v) => s + v, 0) / x.length;
    const my = y.reduce((s, v) => s + v, 0) / y.length;
    const sxy = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0);
    const sxx = x.reduce((s, v) => s + (v - mx) ** 2, 0);
    kgDia = sxy / sxx;
  }
  const motivo = puntos.length < 3 ? 'solo 2 pesas' : vieja ? `la última pesa es de hace ${diasEntre(ultima.fecha, hoy)} días` : null;
  return { ...base, kgDia: redondear2(kgDia), confianza: motivo ? 'baja' : 'alta', motivo };
}

export type EstadoVenta = 'listo' | 'en_camino' | 'sin_ritmo' | 'no_engorda';

export interface Pronostico {
  /** Peso estimado hoy: el último más lo que ha ganado desde entonces a su ritmo (si engorda). */
  pesoHoyKg: number;
  pesoVentaKg: number;
  estado: EstadoVenta;
  /** Día estimado en que llega al peso (hoy si ya llegó); null si no se puede saber. */
  fecha: string | null;
  /** Días que faltan (0 si ya llegó). */
  dias: number | null;
  tendencia: Tendencia;
}

/** Cuándo llega un animal al peso de venta. Si bajó de peso o no engorda, no se le pone fecha: hay que revisarlo. */
export function pronosticoAnimal(serie: Pesada[], pesoVentaKg: number, hoy: string): Pronostico {
  const t = tendenciaPeso(serie, hoy);
  const engorda = t.kgDia !== null && t.kgDia > 0;
  const pesoHoyKg = redondear2(t.ultimoPesoKg + (engorda ? t.kgDia! * diasEntre(t.ultimaFecha, hoy) : 0));
  const base = { pesoHoyKg, pesoVentaKg, tendencia: t };
  if (pesoHoyKg >= pesoVentaKg) return { ...base, estado: 'listo', fecha: hoy, dias: 0 };
  if (t.kgDia === null) return { ...base, estado: 'sin_ritmo', fecha: null, dias: null };
  if (!engorda) return { ...base, estado: 'no_engorda', fecha: null, dias: null };
  const dias = Math.ceil((pesoVentaKg - pesoHoyKg) / t.kgDia!);
  return { ...base, estado: 'en_camino', fecha: sumarDias(hoy, dias), dias };
}

export interface PesoVenta {
  /** null: el de toda la finca. */
  tipo: string | null;
  clave: string;
  pesoKg: number;
  avisoDias: number;
}

/** ¿Es el mismo tipo de animal? Sin tildes ni mayúsculas y en singular o plural: «novillas» es «Novilla», «bueyes» es «buey». */
export function mismoTipo(a: string, b: string): boolean {
  const x = normalizarTexto(a);
  const y = normalizarTexto(b);
  return x === y || `${x}s` === y || `${y}s` === x || `${x}es` === y || `${y}es` === x;
}

/** El peso de venta que le toca a un animal: el de su tipo si la finca lo puso, si no el de la finca; null si no hay. */
export function pesoVentaDe(tipo: string, pesos: PesoVenta[]): PesoVenta | null {
  return pesos.find((p) => p.tipo !== null && mismoTipo(p.tipo, tipo)) ?? pesos.find((p) => p.tipo === null) ?? null;
}

export interface AnimalPronostico {
  id: string;
  arete: string;
  tipo: string;
  zona: string | null;
  pronostico: Pronostico;
  avisoDias: number;
}

export interface Grupo {
  cabezas: number;
  listos: number;
  /** Llegan dentro de su ventana de aviso (sin contar los que ya llegaron). */
  pronto: number;
  sinRitmo: number;
  noEngordan: number;
  /** El día en que ya llegó la mitad del grupo; null si más de la mitad no tiene fecha (sin pesas o sin engordar). */
  mitad: string | null;
  /** Kilos por día: el promedio y el rango de los que tienen ritmo (null si nadie tiene 2 pesas). */
  kgDia: { promedio: number; minimo: number; maximo: number } | null;
  /** El último de los que tienen fecha; los que no tienen fecha van en sinRitmo y noEngordan. */
  ultimo: string | null;
}

/** Cuenta de un grupo (una zona): cuántos ya están, cuántos llegan pronto y para cuándo llega la mitad. */
export function resumenGrupo(animales: AnimalPronostico[]): Grupo {
  const conFecha = animales.map((a) => a.pronostico.fecha).filter((f): f is string => f !== null).sort();
  const mitad = Math.ceil(animales.length / 2) - 1;
  const ritmos = animales.map((a) => a.pronostico.tendencia.kgDia).filter((k): k is number => k !== null);
  return {
    cabezas: animales.length,
    listos: animales.filter((a) => a.pronostico.estado === 'listo').length,
    pronto: animales.filter((a) => a.pronostico.estado === 'en_camino' && a.pronostico.dias! <= a.avisoDias).length,
    sinRitmo: animales.filter((a) => a.pronostico.estado === 'sin_ritmo').length,
    noEngordan: animales.filter((a) => a.pronostico.estado === 'no_engorda').length,
    mitad: animales.length && mitad < conFecha.length ? conFecha[mitad] : null,
    kgDia: ritmos.length
      ? { promedio: redondear2(ritmos.reduce((s, k) => s + k, 0) / ritmos.length), minimo: Math.min(...ritmos), maximo: Math.max(...ritmos) } : null,
    ultimo: conFecha[conFecha.length - 1] ?? null,
  };
}

/** «Ya está», «22/12/2026 (en 5 días)», «falta pesarlo», «no engorda: revisar». */
export function textoLlegada(p: Pronostico): string {
  if (p.estado === 'listo') return 'ya está en el peso';
  if (p.estado === 'sin_ritmo') return 'falta pesarlo';
  if (p.estado === 'no_engorda') return 'no engorda: revisarlo';
  return `${fechaCR(p.fecha!)} (en ${p.dias} ${p.dias === 1 ? 'día' : 'días'})`;
}

const aretes = (lista: string[]): string => {
  const primeros = lista.slice(0, 3);
  const resto = lista.length - primeros.length;
  return resto > 0 ? `${primeros.join(', ')} y ${resto} más` : primeros.length > 1
    ? `${primeros.slice(0, -1).join(', ')} y ${primeros[primeros.length - 1]}` : primeros[0];
};

/**
 * Aviso de las 6 a. m., uno por zona: quiénes ya están en el peso y quiénes llegan dentro de su ventana de aviso.
 * Es de campo y de mando, no de plata. `refId` es la zona: con la semana como episodio no se repite todos los días.
 */
export function avisosLleganAlPeso(zonas: { zonaId: string; zona: string; animales: AnimalPronostico[] }[]):
  { tipo: 'llega_al_peso'; refId: string; dinero: false; texto: string }[] {
  const salida: { tipo: 'llega_al_peso'; refId: string; dinero: false; texto: string }[] = [];
  for (const z of zonas) {
    const listos = z.animales.filter((a) => a.pronostico.estado === 'listo');
    const pronto = z.animales.filter((a) => a.pronostico.estado === 'en_camino' && a.pronostico.dias! <= a.avisoDias)
      .sort((a, b) => a.pronostico.fecha!.localeCompare(b.pronostico.fecha!));
    if (!listos.length && !pronto.length) continue;
    const partes: string[] = [];
    if (listos.length === 1) partes.push(`${listos[0].arete} ya está en el peso de venta`);
    if (listos.length > 1) partes.push(`${listos.length} ya están en el peso de venta (${aretes(listos.map((a) => a.arete))})`);
    if (pronto.length === 1) partes.push(`${pronto[0].arete} llega al peso el ${fechaCR(pronto[0].pronostico.fecha!)}`);
    if (pronto.length > 1) {
      partes.push(`${pronto.length} llegan al peso desde el ${fechaCR(pronto[0].pronostico.fecha!)} (${aretes(pronto.map((a) => a.arete))})`);
    }
    const viejas = [...listos, ...pronto].some((a) => a.pronostico.tendencia.motivo?.startsWith('la última pesa'));
    const nota = viejas ? ` Es un cálculo con pesas de hace más de ${DIAS_PESA_VIEJA} días: conviene pesarlos.` : '';
    salida.push({ tipo: 'llega_al_peso', refId: z.zonaId, dinero: false, texto: `${z.zona}: ${partes.join('; ')}.${nota}` });
  }
  return salida;
}
