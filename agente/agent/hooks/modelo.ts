import { defineHook } from 'eve/hooks';
import { nivelDeEmpresa } from '../lib/consumo.js';
import { modeloDelTurno, modeloPara, nivelDelTurno } from '../lib/modelo.js';

/** Antes de cada turno: si la finca llegó al tope de IA del mes, el turno corre con Haiku y responde breve. */
export default defineHook({
  events: {
    async 'turn.started'(_event, ctx) {
      const empresaId = ctx.session.auth.current?.attributes?.empresaId;
      const nivel = typeof empresaId === 'string' && empresaId ? await nivelDeEmpresa(empresaId) : 'normal';
      nivelDelTurno.update(() => nivel);
      modeloDelTurno.update(() => modeloPara(nivel));
    },
  },
});
