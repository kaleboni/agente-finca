import { defineAgent, defineDynamic } from 'eve';
import { anthropic } from 'eve/models/anthropic';
import { modeloDelTurno, opcionesDelModelo } from './lib/modelo.js';

/**
 * El agente de la finca: Claude directo con la llave de Anthropic (ANTHROPIC_API_KEY), sin AI Gateway.
 * El modelo de cada turno lo decide el hook `turn.started` según el consumo del mes (Sonnet 5.5, o AGENTE_MODELO; Haiku 5.5 al llegar al tope).
 * Sin las herramientas por defecto de eve (bash, archivos): todo pasa por el MCP de la finca, y no hace falta Docker.
 */
export default defineAgent({
  model: defineDynamic(() => ({ model: anthropic(modeloDelTurno.get()), modelOptions: opcionesDelModelo() })),
  defaultTools: false,
});
