// Reproduce la caída del 17-dic: una conversación que sigue al otro día.
// Turno 1 con "Hoy es 14/12", turno 2 con "Hoy es 17/12" y el razonamiento del turno 1 en el historial.
// Sin protección, la API responde 400 «bound to a different conversation». Con las opciones del agente, sigue.
// Uso (desde agente/): node --env-file=.env scripts/probar-cambio-de-dia.mjs
// Cuesta unos centavos de IA (dos o tres llamadas cortas a Sonnet).
import { generateText } from 'ai';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const proveedor = pathToFileURL(resolve('node_modules/eve/dist/src/compiled/@ai-sdk/anthropic/index.js')).href;
const { createAnthropic } = await import(proveedor);
const { opcionesDelModelo } = await import(pathToFileURL(resolve('agent/lib/modelo.ts')).href).catch(() => ({}));

const modelo = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY })('claude-sonnet-5-5');
const base = 'Usted es el agente de una finca ganadera. Responda en una línea.';
const pregunta1 = '¿Cuántos días hay entre el 3 de marzo y el 29 de junio de 2026? Piénselo con cuidado.';

async function turno(system, messages, providerOptions) {
  return generateText({ model: modelo, system, messages, providerOptions, maxOutputTokens: 4000 });
}

const r1 = await turno(`${base}\nHoy es 14/12/2026.`, [{ role: 'user', content: pregunta1 }], {
  anthropic: { thinking: { type: 'adaptive' } },
});
const historial = [{ role: 'user', content: pregunta1 }, ...r1.response.messages, { role: 'user', content: '¿Y cuántas semanas son?' }];
const conRazonamiento = r1.response.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'reasoning'));
console.log('Turno 1:', r1.text.trim(), '| trae razonamiento:', conRazonamiento);
if (!conRazonamiento) {
  console.log('El modelo no pensó en el turno 1: la prueba no demuestra nada. Corra de nuevo.');
  process.exit(2);
}

let fallo = false;
try {
  await turno(`${base}\nHoy es 17/12/2026.`, historial, { anthropic: { thinking: { type: 'adaptive' } } });
  console.log('Sin protección y con la fecha cambiada: NO falló (se esperaba el 400).');
} catch (e) {
  fallo = /bound to a different conversation/.test(String(e?.message ?? e));
  console.log('Sin protección y con la fecha cambiada: falla como en producción =', fallo);
}

const opciones = opcionesDelModelo ? opcionesDelModelo().providerOptions : { anthropic: { thinking: { type: 'adaptive', blockBinding: { prefixMismatchBehavior: 'drop_block' } } } };
const r3 = await turno(`${base}\nHoy es 17/12/2026.`, historial, opciones);
console.log('Con las opciones del agente: responde =', r3.text.trim());
process.exit(fallo && r3.text.trim() ? 0 : 1);
