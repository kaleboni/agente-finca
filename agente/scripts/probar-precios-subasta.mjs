// Prueba de punta a punta de los precios de subasta (Fase 6) contra el MCP de desarrollo, sin IA:
//   1. La tarea semanal pide el secreto de tareas.
//   2. Con el secreto, lee las subastas de verdad (Subastas Ganaderas, solo páginas públicas por GET, con pausas)
//      y guarda los precios en cada finca. Una segunda corrida no duplica nada.
//   3. precios_subasta: el resumen por categoría y rango; filtrada por macho cebú de 350 kg, solo trae ese rango.
//   4. Con el arete de un animal de la Finca Demo, dice su categoría y con qué precio se valora hoy.
//   5. El contador la ve; el peón ni la ve ni la puede llamar.
//   6. Si alguna subasta no se pudo leer, al dueño le llegó el aviso.
// Uso (con el MCP corriendo): node scripts/probar-precios-subasta.mjs
// Variables: MCP_URL (http://127.0.0.1:3100). El secreto de tareas se toma de TAREAS_SECRETO o, si no está, de
// ../mcp/.env (nunca se muestra). No gasta IA. Hace unas 10–20 consultas a las páginas públicas de las subastas
// y deja sus precios en la base de desarrollo. Sale con 1 si algún paso no se cumple.
import { readFileSync } from 'node:fs';

const MCP = (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');

let malos = 0;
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

async function entrar(correo) {
  const r = await fetch(`${MCP}/dev/entrar`, { method: 'POST', body: JSON.stringify({ email: correo }) });
  if (!r.ok) throw new Error(`Entrar ${correo}: ${r.status}`);
  const { token } = await r.json();
  const yo = await (await fetch(`${MCP}/yo`, { headers: { Authorization: `Bearer ${token}` } })).json();
  return { correo, cabeceras: { Authorization: `Bearer ${token}`, 'X-Empresa': yo.empresas[0].empresaId } };
}

let idRpc = 0;
async function rpc(quien, method, params) {
  const r = await fetch(`${MCP}/mcp`, {
    method: 'POST',
    headers: { ...quien.cabeceras, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++idRpc, method, params }),
  });
  const cuerpo = await r.json();
  if (cuerpo.error) return { error: cuerpo.error };
  return cuerpo.result;
}
const herramientas = async (quien) => (await rpc(quien, 'tools/list', {})).tools.map((t) => t.name);
async function llamar(quien, name, args = {}) {
  const r = await rpc(quien, 'tools/call', { name, arguments: args });
  if (r.error) return { texto: r.error.message, datos: null, error: true };
  return { texto: r.content.map((c) => c.text ?? '').join('\n'), datos: r.structuredContent, error: r.isError === true };
}

const tarea = (secreto) => fetch(`${MCP}/tareas/precios-subasta`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(secreto ? { Authorization: `Bearer ${secreto}` } : {}) }, body: '{}',
});

const secreto = secretoDeTareas();
if (!secreto) {
  console.log('Falta TAREAS_SECRETO (en el entorno o en mcp/.env).');
  process.exit(1);
}
const dueno = await entrar('dueno@demo.local');
const contador = await entrar('contador@demo.local');
const peon = await entrar('peon@demo.local');

console.log('\n1. La tarea pide el secreto');
revisar((await tarea()).status === 401, 'sin secreto: 401');
revisar((await tarea('otro')).status === 401, 'con otro secreto: 401');

console.log('\n2. Traer los precios de la semana (páginas reales de las subastas)');
const t0 = Date.now();
const r1 = await tarea(secreto);
const c1 = await r1.json();
console.log(`  → ${r1.status} en ${((Date.now() - t0) / 1000).toFixed(1)} s: desde ${c1.desde}, ${c1.precios} precios, ${c1.nuevos} nuevos, `
  + `${c1.actualizados} actualizados, ${c1.empresas} fincas, ${c1.fallas?.length ?? '?'} fallas`);
for (const f of c1.fallas ?? []) console.log(`    · ${f.donde}: ${f.error}`);
revisar(r1.status === 200 && c1.precios > 0, 'trae precios');
revisar(Date.now() - t0 < 55_000, 'termina antes del minuto que da Vercel');
const r2 = await (await tarea(secreto)).json();
revisar(r2.nuevos === 0, `otra vez el mismo día no duplica (${r2.nuevos} nuevos, ${r2.actualizados} actualizados)`);

console.log('\n3. precios_subasta');
const todos = await llamar(dueno, 'precios_subasta');
console.log(todos.texto.split('\n').slice(0, 14).map((l) => `    ${l}`).join('\n'));
revisar(!todos.error && todos.datos.resumen.length > 0, `resumen con ${todos.datos?.resumen.length} categorías y rangos`);
revisar(todos.datos.resumen.every((x) => x.precioMinKg <= x.precioKg && x.precioKg <= x.precioMaxKg), 'en cada fila, mínimo ≤ promedio ≤ máximo');
const cebu = await llamar(dueno, 'precios_subasta', { categoria: 'macho_cebu', pesoKg: 350 });
console.log(`    ${cebu.texto.split('\n')[0]}`);
revisar(!cebu.error && cebu.datos.precios.every((x) => x.categoria === 'macho_cebu' && x.pesoMinKg <= 350 && 350 <= x.pesoMaxKg),
  `macho cebú de 350 kg: solo ese rango (${cebu.datos?.precios.length} precios)`);

console.log('\n4. Con el arete de un animal');
const renta = await llamar(dueno, 'rentabilidad');
const animales = renta.datos?.animales ?? [];
const porSubasta = animales.filter((a) => a.fuentePrecio === 'subasta').length;
console.log(`  → ${animales.length} animales en finca; ${porSubasta} se valoran con el precio de subasta`);
if (animales.length) {
  const a = animales.find((x) => x.fuentePrecio === 'subasta') ?? animales[0];
  const r = await llamar(dueno, 'precios_subasta', { arete: a.arete });
  console.log(`    ${r.texto.split('\n')[0]}`);
  revisar(r.error ? /macho o hembra/.test(r.texto) : r.texto.startsWith(`El ${a.arete} es `), `el ${a.arete}: dice su categoría o pide el sexo`);
} else {
  console.log('  · La Finca Demo no tiene animales en finca: no se prueba con un arete.');
}

console.log('\n5. Quién la ve');
revisar((await herramientas(contador)).includes('precios_subasta'), 'el contador la ve');
revisar(!(await herramientas(peon)).includes('precios_subasta'), 'el peón no la ve');
revisar((await llamar(peon, 'precios_subasta')).error, 'y si el peón la llama, no le contesta precios');

console.log('\n6. Aviso al dueño');
const avisos = (await (await fetch(`${MCP}/notificaciones`, { headers: dueno.cabeceras })).json()).notificaciones ?? [];
const aviso = avisos.find((n) => n.tipo === 'precios_subasta');
if (c1.fallas?.length) revisar(Boolean(aviso), `le llegó el aviso: «${aviso?.texto ?? '(no llegó)'}»`);
else console.log('  · Esta vez se leyeron todas las subastas: no hay aviso que revisar (la falla se prueba en las pruebas del MCP).');

console.log(malos ? `\nFALLARON ${malos} revisiones.` : '\nTodo bien.');
process.exit(malos ? 1 : 0);
