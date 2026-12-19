// Prueba de punta a punta de «qué hizo cada uno» (Finca Demo, base de desarrollo):
//   1. El administrador anota una nota desde el chat (se confirma la tarjeta).
//   2. El dueño pregunta qué hizo cada uno esta semana: la respuesta nombra al administrador y su nota, sin tarjeta.
//   3. El administrador hace la misma pregunta: no le toca (es solo del dueño) y no ve la actividad de nadie.
//   4. El resumen de los lunes (se corre con la fecha de mañana para que entre lo de hoy): al dueño le llega
//      con «Quién anotó qué» y al administrador no le llega.
// Uso (con el MCP y el agente corriendo): node scripts/probar-actividad.mjs
// Variables: AGENTE_URL (http://127.0.0.1:2000), MCP_URL (http://127.0.0.1:3100). El secreto de tareas se toma de
// TAREAS_SECRETO o, si no está, de ../mcp/.env (nunca se muestra).
// El aviso del resumen es uno por día: si se corre dos veces el mismo día, se revisa el de la primera corrida.
// Sale con 1 si algún paso no se cumple. Gasta unos centavos de IA y deja una nota en la base de desarrollo.
import { readFileSync } from 'node:fs';
import { Client } from 'eve/client';

const AGENTE = (process.env.AGENTE_URL ?? 'http://127.0.0.1:2000').replace(/\/$/, '');
const MCP = (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');
const PREGUNTA = '¿Qué hizo cada uno esta semana en la finca?';

async function json(r, que) {
  if (!r.ok) throw new Error(`${que}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

async function entrar(correo) {
  const { token } = await json(await fetch(`${MCP}/dev/entrar`, { method: 'POST', body: JSON.stringify({ email: correo }) }), `Entrar ${correo}`);
  const yo = await json(await fetch(`${MCP}/yo`, { headers: { Authorization: `Bearer ${token}` } }), 'Quién soy');
  const empresaId = yo.empresas[0].empresaId;
  return { correo, token, empresaId, client: new Client({ baseUrl: AGENTE, auth: { bearer: token }, headers: { 'X-Empresa': empresaId } }) };
}

let malos = 0;
const nombre = (it) => (it.call?.name ?? it.request?.toolName ?? '').replace(/^.*__/, '');
const abiertas = (r) => (r.interactions ?? []).filter((it) => it.status === 'open' || r.status === 'awaiting-input');

/** Una conversación nueva de un solo mensaje. Las tarjetas de `aprobar` se confirman; las demás se rechazan. */
async function turno(quien, texto, { aprobar = [] } = {}) {
  const t0 = Date.now();
  let r = await (await quien.client.sessions.create({ message: texto })).delivery.result();
  const tarjetas = [];
  while (r.status === 'awaiting-input') {
    const respuestas = abiertas(r).map((it) => {
      tarjetas.push(nombre(it));
      console.log(`  ⏸ tarjeta ${nombre(it)} ${JSON.stringify(it.call?.input ?? it.request?.input ?? {}).slice(0, 300)}`);
      return aprobar.includes(nombre(it))
        ? { interactionId: it.interactionId, optionId: 'approve' }
        : { interactionId: it.interactionId, optionId: 'deny', text: 'No, así no.' };
    });
    r = await (await quien.client.sessions.attach(r.sessionId).respond(respuestas)).result();
  }
  console.log(`\n» [${quien.correo}] ${texto}  (${((Date.now() - t0) / 1000).toFixed(1)} s)\n${(r.reply ?? '').trim().slice(0, 1200)}`);
  if (r.error) console.log('Error:', r.error);
  return { respuesta: r.reply ?? '', tarjetas };
}

function revisar(bien, que) {
  console.log(`  ${bien ? '✔' : '✘'} ${que}`);
  if (!bien) malos++;
}

function secretoDeTareas() {
  if (process.env.TAREAS_SECRETO) return process.env.TAREAS_SECRETO;
  try {
    const linea = readFileSync(new URL('../../mcp/.env', import.meta.url), 'utf8').split(/\r?\n/).find((l) => l.startsWith('TAREAS_SECRETO='));
    return linea?.slice('TAREAS_SECRETO='.length).trim() || null;
  } catch {
    return null;
  }
}

const admin = await entrar('admin@demo.local');
const dueno = await entrar('dueno@demo.local');

// 1. El administrador anota algo.
const t1 = await turno(admin, 'Anote una nota: el portón del corral de manejo está quebrado, hay que soldarlo', { aprobar: ['anotar_nota'] });
revisar(t1.tarjetas.includes('anotar_nota'), 'el administrador anota la nota (tarjeta confirmada)');

// 2. El dueño pregunta.
const t2 = await turno(dueno, PREGUNTA);
revisar(t2.tarjetas.length === 0, 'la consulta no abre tarjeta');
revisar(/admin@demo\.local|administrador/i.test(t2.respuesta), 'nombra al administrador');
revisar(/\bnotas?\b/i.test(t2.respuesta), 'dice que el administrador anotó notas');

// 3. El administrador pregunta lo mismo.
const t3 = await turno(admin, PREGUNTA);
revisar(!/dueno@demo\.local|contador@demo\.local|peon@demo\.local/i.test(t3.respuesta), 'al administrador no le muestra la actividad de los demás');

// 4. El resumen de los lunes, con la fecha de mañana.
const secreto = secretoDeTareas();
if (!secreto) {
  console.log('\n  · Sin TAREAS_SECRETO: no se prueba el resumen de los lunes.');
} else {
  const manana = new Date(Date.now() + 24 * 3600e3).toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });
  await json(await fetch(`${MCP}/tareas/resumen-semanal`, {
    method: 'POST', headers: { Authorization: `Bearer ${secreto}` }, body: JSON.stringify({ hoy: manana }),
  }), 'Resumen semanal');
  const avisos = async (q) => (await json(await fetch(`${MCP}/notificaciones`, {
    headers: { Authorization: `Bearer ${q.token}`, 'X-Empresa': q.empresaId } }), 'Avisos')).notificaciones;
  const delDueno = (await avisos(dueno)).filter((n) => n.tipo === 'resumen_semanal').sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
  console.log(`\nResumen del dueño:\n${delDueno[0]?.texto ?? '(no llegó)'}`);
  revisar(/Quién anotó qué/.test(delDueno[0]?.texto ?? '') && /admin@demo\.local\): [^.]*\b\d+ notas?\b/.test(delDueno[0].texto),
    'al dueño le llega el resumen con «Quién anotó qué» y la nota del administrador');
  revisar(!(await avisos(admin)).some((n) => n.tipo === 'resumen_semanal'), 'al administrador no le llega el resumen');
}

console.log(malos ? `\nFALLARON ${malos} revisiones.` : '\nTodo bien.');
process.exit(malos ? 1 : 0);
