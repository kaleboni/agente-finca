import { defineDynamic } from 'eve';
import { defineInstructions } from 'eve/instructions';
import { llamarComoUsuario } from '../lib/mcp.js';
import { nivelDelTurno } from '../lib/modelo.js';
import { textoPerfil, textoTope, type PerfilFinca } from '../lib/perfil.js';
import { firmarTokenAgente } from '../lib/token.js';

/**
 * Lo que el agente sabe de la finca en cada conversación: el perfil y el puesto de quien escribe (una vez por
 * sesión, para que las instrucciones no cambien a mitad de la conversación) y, si se llegó al tope de IA del mes,
 * la frase del tope. La fecha de hoy NO va aquí: va en cada mensaje (channels/eve.ts).
 */
export default defineDynamic(async (ctx) => {
  const auth = ctx.session.auth.current;
  const empresaId = auth?.attributes?.empresaId;
  if (!auth || typeof empresaId !== 'string') return null;
  const perfil = await ctx.memo(`perfil:${ctx.session.id}:${empresaId}`, async () => {
    const { token } = await firmarTokenAgente(auth.principalId);
    return llamarComoUsuario<PerfilFinca>('/perfil', token, empresaId);
  });
  const tope = textoTope(nivelDelTurno.get());
  return defineInstructions({ content: [textoPerfil(perfil), tope].filter(Boolean).join('\n') });
});
