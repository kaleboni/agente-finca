// Prueba de punta a punta de una conversación de varios turnos, como la usa el hermano en el teléfono.
// Abre una conversación y manda las preguntas una tras otra en la MISMA conversación; sale con 1 si algún turno falla.
// Uso (con el MCP y el agente corriendo):
//   node scripts/probar-conversacion.mjs "<pregunta 1>" "<pregunta 2>" ...
// Variables: AGENTE_URL (http://127.0.0.1:2000), MCP_URL (http://127.0.0.1:3100), CORREO (dueno@demo.local) o TOKEN,
// EMPRESA y SESION (seguir una conversación que ya existe). Gasta unos centavos de IA.
import { Client } from 'eve/client';

const preguntas = process.argv.slice(2);
if (!preguntas.length) {
  console.error('Uso: node scripts/probar-conversacion.mjs "<pregunta 1>" "<pregunta 2>" ...');
  process.exit(2);
}
const AGENTE = (process.env.AGENTE_URL ?? 'http://127.0.0.1:2000').replace(/\/$/, '');
const MCP = (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');

async function json(r, que) {
  if (!r.ok) throw new Error(`${que}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

let token = process.env.TOKEN;
if (!token) {
  const correo = process.env.CORREO ?? 'dueno@demo.local';
  token = (await json(await fetch(`${MCP}/dev/entrar`, { method: 'POST', body: JSON.stringify({ email: correo }) }), 'Entrar')).token;
}
const yo = await json(await fetch(`${MCP}/yo`, { headers: { Authorization: `Bearer ${token}` } }), 'Quién soy');
const empresaId = process.env.EMPRESA ?? yo.empresas[0]?.empresaId;
if (!empresaId) throw new Error('La persona no tiene finca.');

const client = new Client({ baseUrl: AGENTE, auth: { bearer: token }, headers: { 'X-Empresa': empresaId } });
let sesion = process.env.SESION;
let malos = 0;
for (const [i, pregunta] of preguntas.entries()) {
  const t0 = Date.now();
  let delivery;
  if (sesion) delivery = await client.sessions.attach(sesion).send(pregunta);
  else ({ delivery } = await client.sessions.create({ message: pregunta }));
  const r = await delivery.result();
  sesion = r.sessionId;
  // Un registro se detiene a pedir confirmación en la app (tarjeta): eso también es un turno bien.
  const bien = (r.status === 'completed' && Boolean(r.reply?.trim())) || r.status === 'awaiting-input';
  if (!bien) malos++;
  console.log(`\n[${i + 1}/${preguntas.length}] ${bien ? 'BIEN' : 'FALLÓ'} · ${r.status} · ${((Date.now() - t0) / 1000).toFixed(1)} s · conversación ${sesion}`);
  console.log(`» ${pregunta}\n${(r.reply ?? '').trim().slice(0, 600)}`);
  if (r.error) console.log('Error:', r.error);
}
console.log(malos ? `\nFALLARON ${malos} de ${preguntas.length} turnos.` : `\nTodos los turnos bien (${preguntas.length}).`);
process.exit(malos ? 1 : 0);
