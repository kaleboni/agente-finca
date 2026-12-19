// Prueba de punta a punta de los pronósticos (Finca Demo, base de desarrollo):
//   1. El dueño pregunta cuándo llegan al peso: sin peso de venta, el agente lo pide (sin tarjeta, sin inventar fechas).
//   2. El administrador dice a cuánto venden (450 kg y las novillas a 380): se confirman las tarjetas.
//   3. La tarea de las 6 a. m. (aplica el mixer y manda avisos): al dueño y al administrador les llega «llegan al peso»;
//      al peón y al contador no.
//   4. El peón pregunta por el Estabulado: fechas por animal, sin tarjeta y sin montos.
//   5. El dueño pregunta cuánto cuesta alimentarlas hasta la venta: responde en colones.
//   6. El administrador pregunta para cuántos días alcanza la paca: días y fecha en que se acaba.
//   7. El administrador cambia el aviso de la miel a 10 días: se confirma la tarjeta.
// Uso (con el MCP y el agente corriendo): node scripts/probar-pronosticos.mjs
// Variables: AGENTE_URL (http://127.0.0.1:2000), MCP_URL (http://127.0.0.1:3100). El secreto de tareas se toma de
// TAREAS_SECRETO o, si no está, de ../mcp/.env (nunca se muestra).
// Si se corre otra vez, el peso de venta ya está: el paso 1 solo se muestra. Gasta unos centavos de IA y deja el peso
// de venta y el aviso de la miel en la base de desarrollo.
import { readFileSync } from 'node:fs';
import { Client } from 'eve/client';

const AGENTE = (process.env.AGENTE_URL ?? 'http://127.0.0.1:2000').replace(/\/$/, '');
const MCP = (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');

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
const entrada = (it) => it.call?.input ?? it.request?.input ?? {};
const abiertas = (r) => (r.interactions ?? []).filter((it) => it.status === 'open' || r.status === 'awaiting-input');

/** Una conversación nueva de un solo mensaje. Las tarjetas de `aprobar` se confirman; las demás se rechazan. */
async function turno(quien, texto, { aprobar = [] } = {}) {
  const t0 = Date.now();
  let r = await (await quien.client.sessions.create({ message: texto })).delivery.result();
  const tarjetas = [];
  while (r.status === 'awaiting-input') {
    const respuestas = abiertas(r).map((it) => {
      tarjetas.push({ nombre: nombre(it), entrada: entrada(it) });
      console.log(`  ⏸ tarjeta ${nombre(it)} ${JSON.stringify(entrada(it)).slice(0, 300)}`);
      return aprobar.includes(nombre(it))
        ? { interactionId: it.interactionId, optionId: 'approve' }
        : { interactionId: it.interactionId, optionId: 'deny', text: 'No, así no.' };
    });
    r = await (await quien.client.sessions.attach(r.sessionId).respond(respuestas)).result();
  }
  console.log(`\n» [${quien.correo}] ${texto}  (${((Date.now() - t0) / 1000).toFixed(1)} s)\n${(r.reply ?? '').trim().slice(0, 1500)}`);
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

const FECHA = /\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b|\b\d{1,2} de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|setiembre|septiembre|octubre|noviembre|diciembre)\b/i;
const dueno = await entrar('dueno@demo.local');
const admin = await entrar('admin@demo.local');
const peon = await entrar('peon@demo.local');
const contador = await entrar('contador@demo.local');

// 1. Sin peso de venta.
const t1 = await turno(dueno, '¿Cuándo llegan los animales al peso de venta?');
revisar(t1.tarjetas.length === 0, 'la consulta no abre tarjeta');
if (/kg|kilos/i.test(t1.respuesta) && FECHA.test(t1.respuesta) && !/no tiene peso de venta|a cu[aá]ntos kilos/i.test(t1.respuesta)) {
  console.log('  · Ya había peso de venta (corrida anterior): no se revisa que lo pida.');
} else {
  revisar(/a cu[aá]ntos kilos|peso de venta/i.test(t1.respuesta) && !FECHA.test(t1.respuesta), 'pide el peso de venta y no inventa fechas');
}

// 2. El administrador lo configura.
const t2 = await turno(admin, 'Vendemos a 450 kilos, y las novillas a 380.', { aprobar: ['configurar_peso_venta'] });
const pesos = t2.tarjetas.filter((t) => t.nombre === 'configurar_peso_venta').map((t) => t.entrada);
revisar(pesos.some((e) => e.pesoKg === 450 && !e.tipo), 'guarda 450 kg para la finca');
revisar(pesos.some((e) => e.pesoKg === 380 && /novilla/i.test(e.tipo ?? '')), 'guarda 380 kg para las novillas');

// 3. La tarea de las 6 a. m.
const secreto = secretoDeTareas();
if (!secreto) {
  console.log('\n  · Sin TAREAS_SECRETO: no se prueba el aviso de las 6 a. m.');
} else {
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });
  await json(await fetch(`${MCP}/tareas/diarias`, {
    method: 'POST', headers: { Authorization: `Bearer ${secreto}` }, body: JSON.stringify({ hoy }),
  }), 'Tareas diarias');
  const avisos = async (q) => (await json(await fetch(`${MCP}/notificaciones`, {
    headers: { Authorization: `Bearer ${q.token}`, 'X-Empresa': q.empresaId } }), 'Avisos')).notificaciones.filter((n) => n.tipo === 'llega_al_peso');
  const delDueno = await avisos(dueno);
  console.log(`\nAvisos «llegan al peso» del dueño:\n${delDueno.map((n) => `• ${n.texto}`).join('\n') || '(ninguno)'}`);
  revisar(delDueno.some((n) => /Estabulado: .*(ya est[aá]n? en el peso|llegan? al peso)/.test(n.texto)), 'al dueño le llega el aviso del Estabulado');
  revisar((await avisos(admin)).length === delDueno.length, 'al administrador le llegan los mismos');
  revisar((await avisos(peon)).length === 0 && (await avisos(contador)).length === 0, 'al peón y al contador no les llega');
}

// 4. El peón pregunta.
const t4 = await turno(peon, '¿Cuándo llegan al peso las del Estabulado?');
revisar(t4.tarjetas.length === 0, 'la consulta del peón no abre tarjeta');
revisar(/D1[6-9]|D20/.test(t4.respuesta) && (FECHA.test(t4.respuesta) || /ya est[aá]/i.test(t4.respuesta)), 'da los animales con fecha o «ya está»');
revisar(!/₡|colones/i.test(t4.respuesta), 'al peón no le da montos');

// 5. El dueño pregunta por la plata.
const t5 = await turno(dueno, '¿Cuánto me cuesta alimentar hasta la venta a las novillas del Estabulado?');
revisar(/₡\s?\d/.test(t5.respuesta), 'al dueño le responde en colones');

// 6. Días de inventario.
const t6 = await turno(admin, '¿Para cuántos días alcanza la paca?');
revisar(t6.tarjetas.length === 0, 'la consulta de insumos no abre tarjeta');
revisar(/\d+\s*d[ií]as?/i.test(t6.respuesta) && FECHA.test(t6.respuesta), 'dice para cuántos días alcanza y cuándo se acaba');

// 7. Umbral del aviso.
const t7 = await turno(admin, 'Avíseme de la miel cuando alcance para menos de 10 días.', { aprobar: ['configurar_aviso_insumo'] });
revisar(t7.tarjetas.some((t) => t.nombre === 'configurar_aviso_insumo' && t.entrada.avisoDias === 10 && /miel/i.test(t.entrada.insumo ?? '')),
  'cambia el aviso de la miel a 10 días (tarjeta confirmada)');

console.log(malos ? `\nFALLARON ${malos} revisiones.` : '\nTodo bien.');
process.exit(malos ? 1 : 0);
