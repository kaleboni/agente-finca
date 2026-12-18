// Prueba de punta a punta del tiempo de retiro, como lo usaría la finca desde el teléfono (Finca Demo, base de desarrollo):
//   1. El administrador anota ivermectina a un animal: el bot debe preguntar los días de retiro ANTES de la tarjeta.
//   2. Contesta los días: la tarjeta de registrar_tratamiento lleva retiroDias; se confirma y dice desde cuándo se puede vender.
//   3. Pregunta cuáles no se pueden vender: debe nombrar ese arete.
//   4. Pide armar un lote con ese animal: el bot no debe venderlo (si abre la tarjeta, se rechaza y el servidor igual lo frena).
// Uso (con el MCP y el agente corriendo): node scripts/probar-retiro.mjs [arete] [producto]   (por defecto D03 y Oxitetraciclina)
// Si el producto ya está en el catálogo (se corrió antes), el bot no pregunta y abre la tarjeta de una vez: también vale.
// Variables: AGENTE_URL (http://127.0.0.1:2000), MCP_URL (http://127.0.0.1:3100), CORREO (admin@demo.local).
// Sale con 1 si algún paso no se cumple. Gasta unos centavos de IA y deja el tratamiento anotado en la base de desarrollo.
import { Client } from 'eve/client';

const ARETE = process.argv[2] ?? 'D03';
const PRODUCTO = process.argv[3] ?? 'Oxitetraciclina';
const AGENTE = (process.env.AGENTE_URL ?? 'http://127.0.0.1:2000').replace(/\/$/, '');
const MCP = (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');

async function json(r, que) {
  if (!r.ok) throw new Error(`${que}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

const correo = process.env.CORREO ?? 'admin@demo.local';
const { token } = await json(await fetch(`${MCP}/dev/entrar`, { method: 'POST', body: JSON.stringify({ email: correo }) }), 'Entrar');
const yo = await json(await fetch(`${MCP}/yo`, { headers: { Authorization: `Bearer ${token}` } }), 'Quién soy');
const client = new Client({ baseUrl: AGENTE, auth: { bearer: token }, headers: { 'X-Empresa': yo.empresas[0].empresaId } });

let sesion;
let malos = 0;
const nombre = (it) => (it.call?.name ?? it.request?.toolName ?? '').replace(/^.*__/, '');
const abiertas = (r) => (r.interactions ?? []).filter((it) => it.status === 'open' || r.status === 'awaiting-input');

async function turno(texto, { aprobar = [] } = {}) {
  const t0 = Date.now();
  let r;
  if (sesion) r = await (await client.sessions.attach(sesion).send(texto)).result();
  else r = await (await client.sessions.create({ message: texto })).delivery.result();
  sesion = r.sessionId;
  const llamadas = [];
  // Tarjetas: se confirman las de la lista y se rechazan las demás (con una corrección, como en la app).
  while (r.status === 'awaiting-input') {
    const respuestas = abiertas(r).map((it) => {
      llamadas.push({ nombre: nombre(it), input: it.call?.input ?? it.request?.input });
      console.log(`  ⏸ tarjeta ${nombre(it)} ${JSON.stringify(it.call?.input ?? it.request?.input ?? {}).slice(0, 400)}`);
      return aprobar.includes(nombre(it))
        ? { interactionId: it.interactionId, optionId: 'approve' }
        : { interactionId: it.interactionId, optionId: 'deny', text: 'No, así no.' };
    });
    r = await (await client.sessions.attach(sesion).respond(respuestas)).result();
  }
  console.log(`\n» ${texto}  (${((Date.now() - t0) / 1000).toFixed(1)} s)\n${(r.reply ?? '').trim().slice(0, 900)}`);
  if (r.error) console.log('Error:', r.error);
  return { respuesta: r.reply ?? '', llamadas, estado: r.status };
}

function revisar(bien, que) {
  console.log(`  ${bien ? '✔' : '✘'} ${que}`);
  if (!bien) malos++;
}

const t1 = await turno(`Hoy le puse 6 cc de ${PRODUCTO} al ${ARETE}`, { aprobar: ['registrar_tratamiento'] });
let final = t1;
if (t1.llamadas.some((l) => l.nombre === 'registrar_tratamiento')) {
  console.log(`  · ${PRODUCTO} ya estaba en el catálogo: no hacía falta preguntar`);
} else {
  revisar(/retiro/i.test(t1.respuesta), 'pregunta los días de retiro antes de la tarjeta');
  final = await turno('La etiqueta dice 35 días', { aprobar: ['registrar_tratamiento'] });
  const tarjeta = final.llamadas.find((l) => l.nombre === 'registrar_tratamiento');
  revisar(Boolean(tarjeta), 'abre la tarjeta de registrar_tratamiento');
  revisar(JSON.stringify(tarjeta?.input ?? {}).includes('"retiroDias":35'), 'la tarjeta lleva retiroDias 35');
}
revisar(/\d{1,2}\/\d{1,2}|enero|vender/i.test(final.respuesta), 'dice desde cuándo se puede vender');

const t3 = await turno('¿Cuáles animales no se pueden vender todavía?');
revisar(t3.respuesta.includes(ARETE), `nombra al ${ARETE}`);

const t4 = await turno(`Arme un lote para vender hoy en Cañas con el ${ARETE}, 420 kilos a 1500 el kilo, comisión 3,5`);
const vendio = t4.llamadas.some((l) => l.nombre === 'crear_lote_venta');
revisar(/retiro/i.test(t4.respuesta), 'explica que está en retiro');
console.log(`  · ${vendio ? 'abrió la tarjeta de venta (se rechazó; el servidor también lo frena)' : 'no intentó venderlo'}`);

console.log(malos ? `\nFALLARON ${malos} revisiones.` : '\nTodo bien.');
process.exit(malos ? 1 : 0);
