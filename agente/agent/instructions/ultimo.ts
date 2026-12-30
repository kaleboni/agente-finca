import { defineDynamic } from 'eve';
import { defineInstructions } from 'eve/instructions';
import { textoUltimo } from '../lib/perfil.js';
import { perfilDeLaSesion } from '../lib/perfil-sesion.js';

/**
 * La dieta, la última tanda, la bitácora y los temas hablados. Con rol de usuario: entra una sola vez a la conversación,
 * como dato. Lo escriben otros miembros de la finca, así que no puede tener el peso de una instrucción.
 */
export default defineDynamic(async (ctx) => {
  const perfil = await perfilDeLaSesion(ctx);
  const content = perfil ? textoUltimo(perfil) : '';
  return content ? defineInstructions({ role: 'user', content }) : null;
});
