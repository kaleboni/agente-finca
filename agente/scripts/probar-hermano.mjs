// Prueba con el modelo real lo que escribe el administrador de la finca, como lo escribe en el teléfono, y revisa en la base lo que quedó.
// Cada caso usa su propia finca vacía (mcp/scripts/semilla-pruebas.ts), así corren a la vez. Gasta IA.
// Uso (con el MCP y el agente corriendo): node scripts/probar-hermano.mjs [filtro de casos] ; DESDE=<n> cambia la primera finca.
import { Client } from 'eve/client';

const AGENTE = process.env.AGENTE_URL ?? 'http://127.0.0.1:2000';
const MCP = process.env.MCP_URL ?? 'http://127.0.0.1:3100';
const LARGO = Number(process.env.LARGO ?? 700);

const llamada = (it) => it.call ?? it.request ?? {};
const nombreDe = (it) => {
  const c = llamada(it);
  const n = c.name ?? c.toolName ?? '';
  return (n === 'eve__tool' ? c.input?.name ?? n : n).replace(/^.*__/, '');
};
const datosDe = (it) => {
  const c = llamada(it);
  return (c.name ?? c.toolName) === 'eve__tool' ? (c.input?.input ?? c.input?.arguments) : c.input;
};

async function abrir(correo) {
  const log = [];
  const fallas = [];
  const e = await fetch(`${MCP}/dev/entrar`, { method: 'POST', body: JSON.stringify({ email: correo }) });
  if (!e.ok) throw new Error(`entrar ${correo}: ${e.status} ${await e.text()}`);
  const { token } = await e.json();
  const yo = await (await fetch(`${MCP}/yo`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const empresaId = yo.empresas[0].empresaId;
  const cliente = new Client({ baseUrl: AGENTE, auth: { bearer: token }, headers: { 'X-Empresa': empresaId } });
  let sesion;
  let sigueA;
  let abierto = null;

  /** Espera el resultado, contesta las tarjetas y anota la conversación. */
  const seguir = async (promesa, texto, aprobar) => {
    const t0 = Date.now();
    let r = await promesa;
    sesion = r.sessionId ?? sesion;
    const tarjetas = [];
    while (r.status === 'awaiting-input') {
      const its = (r.interactions ?? []).filter((i) => i.status === undefined || i.status === 'open');
      for (const it of its) {
        tarjetas.push({ nombre: nombreDe(it), datos: datosDe(it) });
        log.push(`  [tarjeta] ${nombreDe(it)} ${JSON.stringify(datosDe(it) ?? {}).slice(0, 420)}`);
      }
      if (aprobar === 'dejar') { abierto = its; break; }
      if (!its.length || tarjetas.length > 40) { fallas.push('espera algo que no es una tarjeta, o más de 40 tarjetas'); break; }
      const respuestas = its.map((it) => (aprobar === true
        ? { interactionId: it.interactionId, optionId: 'approve' }
        : { interactionId: it.interactionId, optionId: 'deny', text: aprobar || 'No lo guarde. No hace falta corregir nada.' }));
      if (typeof aprobar === 'string') aprobar = true; // la corrección se manda una vez; la tarjeta corregida se confirma
      r = await (await cliente.sessions.attach(sesion).respond(respuestas)).result();
    }
    const respuesta = (r.reply ?? '').trim();
    log.push(`» ${texto.slice(0, 260)}`, `  (${((Date.now() - t0) / 1000).toFixed(0)} s, ${r.status}, ${tarjetas.length} tarjetas) ${respuesta.slice(0, LARGO).replace(/\n/g, '\n  ')}`);
    if (r.error) fallas.push(`error del agente en «${texto.slice(0, 50)}»: ${JSON.stringify(r.error).slice(0, 300)}`);
    if (!respuesta && r.status !== 'awaiting-input') fallas.push(`sin respuesta en «${texto.slice(0, 50)}» (${r.status})`);
    return { respuesta, tarjetas };
  };

  return {
    log, fallas,
    /** Manda un mensaje. aprobar: true confirma las tarjetas, false las rechaza, un texto las corrige una vez, 'dejar' las deja abiertas. */
    async di(texto, aprobar = true) {
      const entrega = sesion ? await cliente.sessions.attach(sesion).send(texto) : (await cliente.sessions.create({ message: texto, ...(sigueA ? { clientContext: { continuarDe: sigueA } } : {}) })).delivery;
      sigueA = undefined;
      return seguir(entrega.result(), texto, aprobar);
    },
    async confirmarAbiertas() {
      const its = abierto;
      abierto = null;
      const entrega = await cliente.sessions.attach(sesion).respond(its.map((i) => ({ interactionId: i.interactionId, optionId: 'approve' })));
      return seguir(entrega.result(), '(toca Guardar)', true);
    },
    /** La conversación se cierra en el servidor, como cuando se acabó el saldo. La próxima la sigue (como hace la app) o empieza de cero. */
    async cerrar({ seguir: sigue }) {
      await cliente.sessions.attach(sesion).end();
      log.push(`  (se cerró la conversación; la próxima ${sigue ? 'la sigue' : 'empieza de cero'})`);
      sigueA = sigue ? sesion : undefined;
      sesion = undefined;
    },
    quedan: () => Boolean(abierto?.length),
    /** Toca «Guardar» en una sola tarjeta y deja las demás abiertas, como en el teléfono. */
    async confirmarUna() {
      const [una, ...resto] = abierto;
      abierto = resto;
      const entrega = await cliente.sessions.attach(sesion).respond([{ interactionId: una.interactionId, optionId: 'approve' }]);
      // Con otras tarjetas abiertas el turno sigue en pausa: no se espera a que termine.
      if (resto.length) { log.push(`  (toca Guardar en ${nombreDe(una)}; quedan ${resto.length})`); return null; }
      return seguir(entrega.result(), '(toca Guardar en la última)', 'dejar');
    },
    /** Una ruta de la app, como la llama el teléfono. */
    app: async (ruta) => (await fetch(MCP + ruta, { headers: { Authorization: 'Bearer ' + token, 'X-Empresa': empresaId } })).json(),
    /** Llama una herramienta del MCP directo, para ver qué hay de verdad en la base. */
    async base(name, args = {}) {
      const r = await fetch(`${MCP}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'X-Empresa': empresaId, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      const t = await r.text();
      const j = JSON.parse(t.startsWith('{') ? t : t.split('\n').find((l) => l.startsWith('data:')).slice(5));
      if (j.error || j.result.isError) throw new Error(`${name}: ${JSON.stringify(j.error ?? j.result.content).slice(0, 300)}`);
      return j.result.structuredContent;
    },
    ok(bien, que) { log.push(`  ${bien ? 'BIEN ' : 'FALLA'} ${que}`); if (!bien) fallas.push(que); },
  };
}

const { CASOS, CORREOS = {} } = await import(new URL(process.env.CASOS ?? './casos-hermano.mjs', import.meta.url));
const filtro = process.argv[2] ? new RegExp(process.argv[2]) : /./;
const desde = Number(process.env.DESDE ?? 1);
const lista = Object.entries(CASOS).filter(([k]) => filtro.test(k));
let malos = 0;
const t0 = Date.now();
await Promise.all(lista.map(async ([nombre, caso], i) => {
  let c;
  try {
    c = await abrir(CORREOS[nombre] ?? `prueba${String(desde + i).padStart(2, '0')}@demo.local`);
    await caso(c);
  } catch (e) {
    c ??= { log: [], fallas: [] };
    c.fallas.push(`se cayó: ${e.message}`);
  }
  if (c.fallas.length) malos++;
  console.log(`\n===== ${nombre}: ${c.fallas.length ? 'FALLÓ' : 'BIEN'}\n${c.log.join('\n')}${c.fallas.length ? `\n  FALLAS:\n   - ${c.fallas.join('\n   - ')}` : ''}`);
}));
console.log(`\n${lista.length - malos} de ${lista.length} casos bien (${((Date.now() - t0) / 1000).toFixed(0)} s).`);
process.exit(malos ? 1 : 0);
