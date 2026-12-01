import { defineState } from 'eve/context';

export type NivelConsumo = 'normal' | 'aviso' | 'tope';

/** Sonnet 5.5: la mitad del precio de Opus 5.5. Si las evaluaciones piden más, AGENTE_MODELO=claude-opus-5-5 en agente/.env. */
export const MODELO_BASE = 'claude-sonnet-5-5';
export const MODELO_TOPE = 'claude-haiku-5-5';

/** Modelo para un turno según cómo va el consumo del mes: al tope, Haiku; si no, el base (AGENTE_MODELO o Sonnet 5.5). */
export function modeloPara(nivel: NivelConsumo, base?: string): string {
  if (nivel === 'tope') return MODELO_TOPE;
  return base ?? (process.env.AGENTE_MODELO?.trim() || MODELO_BASE);
}

/** El modelo y el nivel de consumo del turno: los decide el hook `turn.started` (hooks/modelo.ts). */
export const modeloDelTurno = defineState<string>('finca.modelo', () => modeloPara('normal'));
export const nivelDelTurno = defineState<NivelConsumo>('finca.nivel', () => 'normal');
