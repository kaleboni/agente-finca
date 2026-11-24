/**
 * Precios en dólares por millón de tokens (referencia oficial de la API de Claude, noviembre de 2026).
 * Escritura de caché = 1,25 × entrada (ventana de 5 minutos). Haiku: prompts de hasta 100 mil tokens.
 */
export const PRECIOS: Record<string, { entrada: number; salida: number; cacheLectura: number; cacheEscritura: number }> = {
  'claude-opus-5-5': { entrada: 4, salida: 20, cacheLectura: 0.2, cacheEscritura: 5 },
  'claude-sonnet-5-5': { entrada: 2, salida: 10, cacheLectura: 0.1, cacheEscritura: 2.5 },
  'claude-haiku-5-5': { entrada: 0.1, salida: 0.5, cacheLectura: 0.01, cacheEscritura: 0.125 },
};

/** Un modelo que no está en la tabla se cobra como Opus 5.5 (el más caro de los que usa el agente). */
export const MODELO_POR_DEFECTO = 'claude-opus-5-5';

/** Tokens de una llamada, como los cuenta la API de Anthropic: inputTokens es solo la entrada SIN caché (la caché va aparte). */
export interface Uso {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export function costoUsd(modelo: string, uso: Uso): number {
  const p = PRECIOS[modelo] ?? PRECIOS[MODELO_POR_DEFECTO];
  const total = (uso.inputTokens * p.entrada + uso.outputTokens * p.salida
    + uso.cacheReadTokens * p.cacheLectura + uso.cacheWriteTokens * p.cacheEscritura) / 1_000_000;
  return Math.round(total * 1_000_000) / 1_000_000;
}

export type NivelConsumo = 'normal' | 'aviso' | 'tope';

/** Cómo va el mes contra el tope: aviso desde el 80 %, tope desde el 100 %. Sin tope (o tope 0), siempre normal. */
export function nivelConsumo(costoMes: number, tope: number | null): { porcentaje: number | null; nivel: NivelConsumo } {
  if (tope === null || tope <= 0) return { porcentaje: null, nivel: 'normal' };
  const porcentaje = Math.round((costoMes / tope) * 1000) / 10;
  return { porcentaje, nivel: porcentaje >= 100 ? 'tope' : porcentaje >= 80 ? 'aviso' : 'normal' };
}
