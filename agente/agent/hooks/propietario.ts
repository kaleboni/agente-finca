import { defineHook } from 'eve/hooks';
import { mismoPropietario, propietarioSesion } from '../lib/propietario.js';
import { registrarSesion } from '../lib/sesiones.js';

/**
 * Una conversación es de un usuario en una finca (eve no ata la sesión a su usuario):
 * - al crearse, se anota en el MCP quién la abrió; el canal rechaza los pedidos de cualquier otro (lib/identidad.ts);
 * - defensa extra: si otro usuario u otra finca llega a empezar un turno, se cancela antes del modelo.
 */
export default defineHook({
  events: {
    async 'session.started'(_event, ctx) {
      const quien = ctx.session.auth.current;
      const empresaId = quien?.attributes?.empresaId;
      if (!quien || typeof empresaId !== 'string') return;
      try {
        await registrarSesion(ctx.session.id, empresaId, quien.principalId);
      } catch (e) {
        // Sin registro, el canal rechaza los pedidos siguientes de esta conversación: la persona empieza otra.
        console.error('[sesiones] no se pudo anotar el dueño de la conversación:', (e as Error).message);
      }
    },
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
