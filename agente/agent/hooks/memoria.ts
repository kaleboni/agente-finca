import { call } from 'eve/events';
import { defineHook } from 'eve/hooks';
import { deLaPersona, delAgente, delRegistro, guardarEnMemoria } from '../lib/memoria.js';

/**
 * Cada mensaje queda en la base de la finca en el momento: lo que escribió la persona, lo que contestó el agente y lo que
 * se guardó con una tarjeta. La clave es el lugar del hecho en la conversación: un reintento no lo guarda dos veces.
 */
export default defineHook({
  events: {
    async 'delivery.consumed'(event, ctx) {
      await guardarEnMemoria(ctx.session.id, `${ctx.position.line}.${ctx.position.index}`, deLaPersona(event.data.parts));
    },
    async 'content.completed'(event, ctx) {
      await guardarEnMemoria(ctx.session.id, `${ctx.position.line}.${ctx.position.index}`, delAgente(event.data));
    },
    async 'call.settled'(event, ctx) {
      await guardarEnMemoria(ctx.session.id, `${ctx.position.line}.${ctx.position.index}`, delRegistro(call(ctx.view, event.data.callId)));
    },
  },
});
