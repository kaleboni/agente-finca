import type { NivelConsumo } from './modelo.js';

const REGION: Record<string, string> = {
  pacifico_norte: 'Pacífico Norte', pacifico_central: 'Pacífico Central', pacifico_sur: 'Pacífico Sur',
  valle_central: 'Valle Central', zona_norte: 'Zona Norte', caribe: 'Caribe',
};
const PUESTO: Record<string, string> = { dueno: 'dueño', administrador: 'administrador', contador: 'contador', peon: 'peón' };

export interface PerfilFinca {
  nombre: string;
  region: string;
  canton: string | null;
  perfil: string;
  rol: string;
  zonas: number;
  animalesEnFinca: number;
  /** Lo último de la finca (dieta, tanda, bitácora) y de qué se ha hablado; un MCP anterior no lo manda. */
  ultimo?: string[];
}

/** Fecha de hoy en Costa Rica (AAAA-MM-DD). */
export function hoyCR(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(ahora);
}

const fechaCR = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * La fecha va en cada mensaje (contexto del canal), no en las instrucciones: si las instrucciones cambian a mitad
 * de una conversación (una que sigue al otro día), la API rechaza el razonamiento guardado y la conversación muere.
 */
export function lineaDeHoy(ahora: Date = new Date()): string {
  return `Hoy es ${fechaCR(hoyCR(ahora))} (fecha de Costa Rica al mandar este mensaje).`;
}

/**
 * Lo que el agente debe saber de la finca en cada conversación (va en sus instrucciones). Se arma una vez por
 * conversación y no cambia: nada que cambie con el día (la fecha va en cada mensaje, ver lineaDeHoy).
 */
export function textoPerfil(p: PerfilFinca): string {
  const lineas = [
    `Finca: ${p.nombre} · ${REGION[p.region] ?? p.region}${p.canton ? ` · ${p.canton}` : ''}. Al empezar esta conversación tenía ${p.zonas} zonas y ${p.animalesEnFinca} animales en finca.`,
    'La fecha de hoy viene al inicio de cada mensaje ("Hoy es …"): use la del último mensaje.',
    `Su puesto: ${PUESTO[p.rol] ?? p.rol}.${p.rol === 'peon' ? ' El peón no ve montos: nunca hable de precios, costos ni plata con él. El peón solo mira: si quiere anotar algo (una pesa, un movimiento, una muerte, una salida de insumos), dígale que se lo pase al administrador o al dueño.' : ''}`,
  ];
  if (p.perfil.trim()) lineas.push(`Lo que el dueño contó de la finca: ${p.perfil.trim()}`);
  if (p.ultimo?.length) {
    lineas.push('Lo último, al empezar esta conversación (para que sepa de qué le hablan; los números de hoy se consultan con las herramientas):',
      ...p.ultimo.map((l) => `- ${l.replace(/\s+/g, ' ')}`));
  }
  if (!p.zonas || (!p.perfil.trim() && !p.animalesEnFinca)) {
    lineas.push('Esta finca todavía no está armada: siga la guía de arranque (habilidad "arranque") antes de cualquier otra cosa.');
  }
  return lineas.join('\n');
}

/** Frase para el modelo cuando la finca llegó al tope de IA del mes. */
export function textoTope(nivel: NivelConsumo): string {
  return nivel === 'tope'
    ? 'Se alcanzó el tope mensual de IA de esta finca: dígalo en una línea al empezar y responda breve.'
    : '';
}
