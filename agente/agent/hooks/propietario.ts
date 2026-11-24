import { defineHook } from 'eve/hooks';
import { mismoPropietario, propietarioSesion } from '../lib/propietario.js';

/**
 * Defensa extra: una conversación es de un usuario en una finca. Si otro usuario (u otra finca) intenta
 * seguirla con el id de la sesión, el turno se cancela antes de llamar al modelo o a la finca.
 */
export default defineHook({
  events: {
    'turn.started'(_event, ctx) {
      const quien = ctx.session.auth.current;
      const empresaId = quien?.attributes?.empresaId;
      const actual = quien && typeof empresaId === 'string' ? { principalId: quien.principalId, empresaId } : null;
      const guardado = propietarioSesion.get();
      if (!mismoPropietario(guardado, actual)) {
        ctx.cancel('Esta conversación es de otro usuario o de otra finca.');
        return;
      }
      if (!guardado && actual) propietarioSesion.update(() => actual);
    },
  },
});
