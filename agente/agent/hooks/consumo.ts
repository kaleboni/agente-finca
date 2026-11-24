import { defineHook } from 'eve/hooks';
import { registroDeUso } from '../lib/consumo.js';
import { llamarServicio } from '../lib/mcp.js';
import { modeloDelTurno } from '../lib/modelo.js';

/** Cada llamada al modelo queda en el consumo de IA de la finca (la misma ocurrencia cuenta una sola vez). */
export default defineHook({
  events: {
    async 'usage.recorded'(event, ctx) {
      if (event.data.kind !== 'model') return;
      const cuerpo = registroDeUso(event.data, ctx, modeloDelTurno.get());
      if (!cuerpo) return;
      try {
        await llamarServicio('/consumo', { method: 'POST', body: cuerpo });
      } catch (e) {
        console.error('[consumo] no se pudo registrar el consumo:', (e as Error).message);
      }
    },
  },
});
