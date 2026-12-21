import { colones, kg, numero } from '../herramientas/formato.js';
import type { Rol } from '../tipos.js';
import type { Aviso, TipoAviso } from './avisos.js';
import { diasEntre, epoca, type Region } from './ganado.js';
import { redondear2 } from './numeros.js';

export type TipoRecordatorio = TipoAviso | 'pesa' | 'resumen_semanal' | 'consumo_ia' | 'pago_planilla' | 'pago_ccss' | 'precios_subasta' | 'ndvi_falla';

export interface ZonaParaPesa {
  zonaId: string;
  nombre: string;
  animales: { ingreso: string; ultimaPesa: string | null }[];
}

/**
 * Zonas donde toca pesar: la pesa más reciente de sus animales (o su ingreso, si nunca se pesaron)
 * fue hace `cadaDias` (15) o más. Una zona sin animales no cuenta.
 */
export function pesasPendientes(zonas: ZonaParaPesa[], hoy: string, cadaDias = 15) {
  const salida: { zonaId: string; nombre: string; cabezas: number; desde: string; dias: number }[] = [];
  for (const z of zonas) {
    if (!z.animales.length) continue;
    const desde = z.animales.map((a) => a.ultimaPesa ?? a.ingreso).sort().at(-1)!;
    const dias = diasEntre(desde, hoy);
    if (dias >= cadaDias) salida.push({ zonaId: z.zonaId, nombre: z.nombre, cabezas: z.animales.length, desde, dias });
  }
  return salida;
}

const VEN_DINERO: readonly Rol[] = ['dueno', 'administrador', 'contador'];
const CAMPO: readonly Rol[] = ['dueno', 'administrador', 'peon'];
const MANDO: readonly Rol[] = ['dueno', 'administrador'];
const SOLO_DUENO: readonly Rol[] = ['dueno'];

const PUESTOS: Partial<Record<TipoRecordatorio, readonly Rol[]>> = {
  pesa: CAMPO, zona_lista: CAMPO, rotar_zona: CAMPO, insumo_bajo: CAMPO, sin_ubicacion: CAMPO,
  mas_90_dias: MANDO, sugerir_potrero: MANDO,
  tratamiento_pendiente: CAMPO, hallazgo_abierto: CAMPO, sale_de_retiro: CAMPO, lote_en_retiro: MANDO, llega_al_peso: MANDO, perdio_peso: MANDO, engorda_poco: MANDO, sin_pesar: MANDO,
  resumen_semanal: SOLO_DUENO, consumo_ia: SOLO_DUENO, precios_subasta: SOLO_DUENO,
  // Índice verde: el potrero que pierde verde le sirve a quien anda en el campo; lo de toda la finca, a quien decide.
  ndvi_bajo: CAMPO, ndvi_finca: MANDO, ndvi_falla: SOLO_DUENO,
};

/** A quién le llega cada recordatorio. Un aviso de plata solo a quien ve dinero, sea del tipo que sea. */
export function destinatarios(tipo: TipoRecordatorio, dinero: boolean, miembros: { usuarioId: string; rol: Rol }[]): string[] {
  const base = PUESTOS[tipo] ?? (dinero ? VEN_DINERO : MANDO);
  const puestos = dinero ? base.filter((r) => VEN_DINERO.includes(r)) : base;
  return miembros.filter((m) => puestos.includes(m.rol)).map((m) => m.usuarioId);
}

/** Clave única de un recordatorio: el mismo episodio no se avisa dos veces. */
export function claveRecordatorio(tipo: TipoRecordatorio, refId: string, episodio: string): string {
  return `${tipo}:${refId}:${episodio}`;
}

/** Semana ISO 8601 de una fecha: "2026-W48". */
export function semanaIso(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  const dia = (d.getUTCDay() + 6) % 7; // lunes = 0
  d.setUTCDate(d.getUTCDate() - dia + 3); // el jueves de esa semana decide el año
  const anio = d.getUTCFullYear();
  const primerJueves = new Date(Date.UTC(anio, 0, 4));
  primerJueves.setUTCDate(primerJueves.getUTCDate() - ((primerJueves.getUTCDay() + 6) % 7) + 3);
  const semana = 1 + Math.round((d.getTime() - primerJueves.getTime()) / (7 * 86_400_000));
  return `${anio}-W${String(semana).padStart(2, '0')}`;
}

export function textoPesa(p: { nombre: string; cabezas: number; dias: number }): string {
  return `Toca pesar en ${p.nombre}: la última pesa fue hace ${p.dias} días (${p.cabezas} ${p.cabezas === 1 ? 'animal' : 'animales'}).`;
}

export function textoResumenSemanal(r: {
  enFinca: number; kgTotal: number; avisos: number; inversionTotal?: number; valorMercado?: number; gastosMes?: number;
  /** Cómo van los precios de subasta de lo que hay en la finca (textoPreciosResumen); va antes de la actividad. */
  precios?: string;
  /** Quién anotó qué en la semana (textoActividadSemanal); va al final. */
  actividad?: string;
}): string {
  const plata = [
    r.inversionTotal !== undefined ? `Inversión ${colones(r.inversionTotal)}` : null,
    r.valorMercado !== undefined ? `valor de mercado ${colones(r.valorMercado)}` : null,
    r.gastosMes !== undefined ? `gastos del mes ${colones(r.gastosMes)}` : null,
  ].filter(Boolean);
  return `Resumen de la semana: ${r.enFinca} animales en finca (${kg(r.kgTotal)}).`
    + (plata.length ? ` ${plata.join(' · ')}.` : '')
    + ` Avisos abiertos: ${r.avisos}.`
    + (r.precios ? ` ${r.precios}` : '')
    + (r.actividad ? ` ${r.actividad}` : '');
}

/**
 * Sugerencias de la sección 10 del diseño:
 * - el estabulado cuesta por cabeza más de lo que cada animal gana en peso al precio de mercado (de dinero);
 * - en época lluviosa, con animales en el estabulado y algún potrero listo, sugerir pasarlos al potrero.
 */
export function sugerencias(e: {
  region: Region;
  hoy: string;
  estabulado: { cabezas: number; costoCabezaDia: number | null; gananciaKgDia: number | null; precioKg: number | null } | null;
  potrerosListos: string[];
}): Aviso[] {
  const avisos: Aviso[] = [];
  const est = e.estabulado;
  if (est && est.cabezas > 0 && est.costoCabezaDia !== null && est.gananciaKgDia !== null && est.precioKg !== null) {
    const valorGanado = redondear2(est.gananciaKgDia * est.precioKg);
    if (est.costoCabezaDia > valorGanado) {
      avisos.push({
        tipo: 'estabulado_no_rinde', refId: 'estabulado', dinero: true,
        texto: `El estabulado cuesta ${colones(est.costoCabezaDia)} por cabeza al día y cada animal gana unos ${colones(valorGanado)} al día en peso `
          + `(${numero(est.gananciaKgDia)} kg × ${colones(est.precioKg)}): está saliendo más caro de lo que engordan.`,
      });
    }
  }
  if (est && est.cabezas > 0 && e.potrerosListos.length && epoca(e.region, e.hoy) === 'lluviosa') {
    avisos.push({
      tipo: 'sugerir_potrero', refId: e.potrerosListos[0], dinero: false,
      texto: `Es época lluviosa y ${e.potrerosListos.join(', ')} ${e.potrerosListos.length === 1 ? 'está lista' : 'están listas'}: `
        + `considere pasar animales del estabulado al potrero.`,
    });
  }
  return avisos;
}

const FRASE_GRUPO: Partial<Record<TipoAviso, string>> = {
  mas_90_dias: 'llevan más de 90 días en la finca',
  en_perdida: 'están en pérdida al precio de hoy',
  sin_precio: 'no tienen precio de mercado actualizado',
  sin_ubicacion: 'no tienen ubicación',
  perdio_peso: 'bajaron de peso en la última pesa',
  engorda_poco: 'engordan poco (menos de medio kilo al día pasado el primer mes)',
};

const listaAretes = (aretes: string[]): string => {
  const vistos = aretes.slice(0, 8);
  if (aretes.length > 8) return `${vistos.join(', ')} y ${aretes.length - 8} más`;
  return vistos.length === 1 ? vistos[0] : `${vistos.slice(0, -1).join(', ')} y ${vistos[vistos.length - 1]}`;
};

/**
 * Para las notificaciones: los avisos de un mismo tipo sobre varios animales se juntan en uno solo
 * (un hato grande no debe sonar 100 veces el lunes). Con referencia `refId` (la finca) se repiten por semana.
 * Un solo animal queda como estaba. Los demás avisos (zonas, insumos) no cambian.
 */
export function agruparPorAnimal(avisos: Aviso[], refId = 'finca'): Aviso[] {
  const otros: Aviso[] = [];
  const grupos = new Map<TipoAviso, Aviso[]>();
  for (const a of avisos) {
    if (a.arete !== undefined && FRASE_GRUPO[a.tipo]) grupos.set(a.tipo, [...(grupos.get(a.tipo) ?? []), a]);
    else otros.push(a);
  }
  for (const [tipo, lista] of grupos) {
    if (lista.length === 1) {
      otros.push(lista[0]);
      continue;
    }
    otros.push({
      tipo, refId, dinero: lista.some((a) => a.dinero),
      texto: `${lista.length} animales ${FRASE_GRUPO[tipo]}: ${listaAretes(lista.map((a) => a.arete!))}.`,
    });
  }
  return otros;
}

const ultimoDiaDelMes = (hoy: string) => {
  const [y, m] = hoy.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/**
 * Recordatorios de planilla del día según las frecuencias de pago de los empleados activos:
 * semanal los viernes, quincenal el 15 y el último día del mes, mensual el último día; y el pago de la CCSS el día 10
 * (verificar la fecha límite con la CCSS). Sin empleados, nada. `clave` es el episodio (la fecha o el mes).
 */
export function recordatoriosPlanilla(frecuencias: string[], hoy: string): { tipo: 'pago_planilla' | 'pago_ccss'; episodio: string; texto: string }[] {
  if (!frecuencias.length) return [];
  const [y, m, d] = hoy.split('-').map(Number);
  const viernes = new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 5;
  const ultimo = d === ultimoDiaDelMes(hoy);
  const toca = frecuencias.filter((f) => (f === 'semanal' && viernes) || (f === 'quincenal' && (d === 15 || ultimo)) || (f === 'mensual' && ultimo));
  const salida: { tipo: 'pago_planilla' | 'pago_ccss'; episodio: string; texto: string }[] = [];
  if (toca.length) {
    salida.push({ tipo: 'pago_planilla', episodio: hoy, texto: `Hoy toca pagar la planilla (${[...new Set(toca)].join(', ')}): pídale al agente que la prepare con los días y horas del periodo.` });
  }
  if (d === 10) {
    salida.push({ tipo: 'pago_ccss', episodio: hoy.slice(0, 7), texto: 'Recuerde pagar la planilla de la CCSS del mes anterior (verifique la fecha límite con la CCSS).' });
  }
  return salida;
}
