import { defineDynamic } from 'eve';
import { defineInstructions } from 'eve/instructions';
import { nivelDelTurno } from '../lib/modelo.js';
import { textoPerfil, textoTope } from '../lib/perfil.js';
import { perfilDeLaSesion } from '../lib/perfil-sesion.js';

/**
 * Lo que el agente sabe de la finca en cada conversación: el perfil y el puesto de quien escribe (una vez por
 * sesión, para que las instrucciones no cambien a mitad de la conversación) y, si se llegó al tope de IA del mes,
 * la frase del tope. La fecha de hoy NO va aquí: va en cada mensaje (channels/eve.ts).
 */
export default defineDynamic(async (ctx) => {
  const perfil = await perfilDeLaSesion(ctx);
  if (!perfil) return null;
  const tope = textoTope(nivelDelTurno.get());
  return defineInstructions({ content: [textoPerfil(perfil), tope].filter(Boolean).join('\n') });
});
