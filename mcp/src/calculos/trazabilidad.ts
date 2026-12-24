import { fechaCR } from './numeros.js';
import type { RetiroAnimal } from './retiro.js';
import { textoRetiro } from './retiro.js';
import { sexoDe } from './senas.js';

/**
 * Trazabilidad de SENASA: lo que la finca puede revisar antes de que un animal salga. SENASA no tiene API pública, así que
 * aquí no se manda nada: se avisa y se arman los datos para llenar la guía en Trazar-Agro. La autoridad es SENASA.
 *
 * Fuentes (consultadas el 21/12/2026):
 * - Decreto Ejecutivo 44336-MAG-S-SP-MOPT (identificación individual y rastreabilidad del ganado bovino), texto en el MAG.
 * - Protocolo de identificación individual y rastreabilidad del ganado bovino (MAG/SENASA).
 * - Preguntas frecuentes de trazabilidad (MAG).
 * - Decreto 37918-MAG-S-SP-MOPT (reglamento de la Ley de control de ganado bovino), La Gaceta 186 del 27/09/2013.
 * - SENASA, medida excepcional desde el 27/10/2026 (Resolución SENASA-DG-R00029-2026), en el MAG.
 */
export const FUENTES = {
  decreto44336: 'https://mag.go.cr/download/65/sistema-nacional-de-trazabilidad-bovina-y-bufalina-en-costa-rica/3513/decreto-ejecutivo-no-44336-mag-s-sp-mopt.pdf',
  protocolo: 'https://mag.go.cr/download/65/sistema-nacional-de-trazabilidad-bovina-y-bufalina-en-costa-rica/3518/protocolo-identificacion-individual-rastreabilidad-del-ganado-bovino.pdf',
  preguntas: 'https://www.mag.go.cr/trazabilidad-bovina-y-bufalina/Preguntas-frecuentes-TRAZABILIDAD.pdf',
  decreto37918: 'https://faolex.fao.org/docs/pdf/cos135967.pdf',
  sistema: 'https://mag.go.cr/sistema-nacional-de-trazabilidad-bovina-y-bufalina-en-costa-rica/',
  medidaExcepcional: 'https://mag.go.cr/senasa-emite-medida-excepcional-para-regularizar-animales-que-no-hayan-sido-identificados-en-el-sistema-nacional-de-trazabilidad/',
} as const;

/**
 * El arete visual de SENASA lleva los últimos nueve dígitos del código oficial del animal (CIIO), que la finca guarda como
 * 00-158-9413 (normalizarArete). Decreto 44336, art. 4 b) y art. 12 a): FUENTES.decreto44336.
 * Un arete vacío, un número de finca («D09») o un tiquete no son la identificación oficial.
 */
export function esAreteSenasa(arete: string): boolean {
  return /^\d{2}-\d{3}-\d{4}$/.test(arete);
}

/**
 * Línea de aviso (no bloquea) cuando salen animales sin arete de SENASA. Decreto 44336, art. 7: sin identificación oficial
 * se prohíbe moverlos por vía pública, venderlos, exhibirlos o sacrificarlos, salvo los terneros de descarte que van al
 * matadero (FUENTES.decreto44336). La finca decide; aquí solo se avisa.
 */
export function avisoSinArete(aretes: string[]): string | null {
  if (!aretes.length) return null;
  const lista = aretes.map((a) => a || '(sin arete)');
  return `Sin arete de SENASA: ${lista.slice(0, 10).join(', ')}${lista.length > 10 ? ` (y ${lista.length - 10} más)` : ''}. `
    + 'Sin identificación oficial no se pueden mover por vía pública ni vender (Decreto 44336, art. 7); '
    + 'revise el arete o regularícelo con SENASA antes de que salgan.';
}

export interface AnimalParaGuia {
  arete: string;
  sexo: string | null;
  tipo: string;
  estado: string;
  retiro: RetiroAnimal;
}

/**
 * Lo que le falta a un animal para ir en la guía. Lo que pide la guía sale del Decreto 44336 (art. 9 del reglamento, como lo
 * reforma el art. 26): el CIIO de cada animal (f), su sexo (g) y el cumplimiento del retiro de medicamentos (u).
 * `fueraDeFinca`: el animal ya no está (vendido o muerto) y no sale en esta movilización. `vendidoEl`: si se vendió, cuándo.
 */
export function faltaParaGuia(a: AnimalParaGuia, fueraDeFinca = false, vendidoEl: string | null = null): string[] {
  const falta: string[] = [];
  if (fueraDeFinca) falta.push(a.estado === 'muerto' ? 'murió' : `ya no está en finca${vendidoEl ? ` (se vendió el ${fechaCR(vendidoEl)})` : ''}`);
  if (!esAreteSenasa(a.arete)) falta.push(a.arete ? 'arete que no es de SENASA' : 'sin arete');
  if (!sexoDe({ sexo: a.sexo, tipo: a.tipo })) falta.push('sexo');
  if (a.retiro.estado !== 'libre') falta.push(textoRetiro(a.retiro));
  return falta;
}

/**
 * Un animal que salió en una venta va en la guía de esa salida (no es un faltante) si la venta cae a una semana o menos del día
 * de salida. La salida se notifica en Trazar-Agro hasta 5 días antes y la guía digital vence en 24 horas (protocolo,
 * FUENTES.protocolo): una semana cubre armar la guía antes o después de anotar el lote. Una venta más lejana es otra salida.
 */
export const DIAS_VENTA_DENTRO_DE_SALIDA = 7;

export function saleEnEstaVenta(vendidoEl: string, fechaSalida: string): boolean {
  const dias = Math.abs(Date.parse(`${vendidoEl}T00:00:00Z`) - Date.parse(`${fechaSalida}T00:00:00Z`)) / 86_400_000;
  return dias <= DIAS_VENTA_DENTRO_DE_SALIDA;
}

/** «Macho», «Hembra» o null si no se sabe (ni por el sexo anotado ni por el tipo). */
export function sexoParaGuia(a: { sexo: string | null; tipo: string }): 'Macho' | 'Hembra' | null {
  const s = sexoDe(a);
  return s === 'macho' ? 'Macho' : s === 'hembra' ? 'Hembra' : null;
}

/**
 * Lo que pide la guía y la finca no guarda: lo llena la persona en Trazar-Agro. Decreto 44336, art. 9 del reglamento
 * (reformado por el art. 26), incisos e, k, l, m, n, o, p, r, s y t: FUENTES.decreto44336.
 * La cédula del dueño y del transportista no se guardan aquí a propósito: son datos personales que van solo en la guía.
 */
export const LLENA_USTED = [
  'nombre y cédula del dueño de los animales',
  'fecha y hora de salida',
  'transportista, su cédula, la placa y el código del vehículo',
  'código del establecimiento de destino y nombre y cédula de su responsable',
  'si cambia de dueño (venta), quién es el nuevo dueño',
  'si es ganado puro registrado',
];

/**
 * Recordatorios cortos con su fuente. `enTexto`: «siempre» van en la respuesta; «sinCvo», solo si la finca no tiene el CVO
 * anotado; «no», solo en los datos (para que la respuesta sea corta en el teléfono).
 */
export const RECORDATORIOS: { texto: string; fuente: string; enTexto: 'siempre' | 'sinCvo' | 'no' }[] = [
  { texto: 'La guía se tramita antes de mover los animales y se le entrega al transportista al cargar (Decreto 44336, reglamento arts. 7 y 22).', fuente: FUENTES.decreto44336, enTexto: 'siempre' },
  { texto: 'La salida se notifica en Trazar-Agro (web, app o teléfono) hasta 5 días antes; la guía digital vence en 24 horas.', fuente: FUENTES.protocolo, enTexto: 'siempre' },
  { texto: 'Para dar guías, la finca necesita su CVO al día (Decreto 37918, art. 17); todo establecimiento con ganado debe tener CVO (Decreto 44336, art. 6).', fuente: FUENTES.decreto37918, enTexto: 'sinCvo' },
  { texto: 'Un animal que no está en la autorización de salida no puede salir; sin notificar la salida en el sistema hay sanción.', fuente: FUENTES.protocolo, enTexto: 'no' },
];

/** Cuántos animales salen en la tabla de la respuesta; el resto va en los datos. */
export const MAX_FILAS_GUIA = 30;

/** Datos de la finca que pide la guía (Decreto 44336, reglamento art. 9 c y h; protocolo: CUE) y si faltan. */
export function faltaFinca(f: { cue: string | null; cvo: string | null; marcaGanado: string | null }): string[] {
  return [
    ...(f.cue ? [] : ['código del establecimiento (CUE)']),
    ...(f.cvo ? [] : ['número de CVO']),
    ...(f.marcaGanado ? [] : ['marca de ganado (fierro)']),
  ];
}
