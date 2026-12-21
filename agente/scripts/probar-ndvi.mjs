// Prueba de punta a punta del mapa de potreros y el índice verde (Fase 7) contra el MCP de desarrollo, sin IA:
//   1. El peón ve el mapa pero no dibuja; el dueño dibuja un potrero y le salen las hectáreas.
//   2. Un dibujo en forma de 8 o fuera de Costa Rica se rechaza diciendo por qué y que no se guardó nada.
//   3. La tarea pide el secreto de tareas; con él busca las fotos de Sentinel-2 de verdad (Earth Search, sin cuenta),
//      enmascara nubes y sombras y guarda el verde del potrero. Una segunda corrida no repite fotos.
//   4. ndvi_potreros y estado_zonas traen el verde (o "sin dato" si las nubes lo taparon); /mapa lo pinta. Guardar el
//      mismo dibujo no borra el verde (cambiarlo sí: lo prueban las pruebas del MCP).
//   5. /mapa/fondo devuelve la foto en color real de la finca, con su caja, para dibujar sin llave de Esri.
// Uso (con el MCP corriendo y la Finca Demo sembrada): node scripts/probar-ndvi.mjs
// Variables: MCP_URL (http://127.0.0.1:3100). El secreto de tareas se toma de TAREAS_SECRETO o, si no está, de
// ../mcp/.env (nunca se muestra). No gasta IA. Baja pedacitos de unas pocas fotos públicas del satélite (algunos MB)
// y deja el dibujo de "Bajo 1" y sus lecturas en la base de desarrollo. Sale con 1 si algún paso no se cumple.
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
async function llamar(quien, name, args = {}) {
  const r = await rpc(quien, 'tools/call', { name, arguments: args });
  if (r.error) return { texto: r.error.message, datos: null, error: true };
  return { texto: r.content.map((c) => c.text ?? '').join('\n'), datos: r.structuredContent, error: r.isError === true };
}

const pedir = (quien, ruta, o = {}) => fetch(`${MCP}${ruta}`, {
  method: o.method ?? 'GET',
  headers: { ...quien.cabeceras, ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
  body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
});
const tarea = (secreto) => fetch(`${MCP}/tareas/ndvi`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(secreto ? { Authorization: `Bearer ${secreto}` } : {}) }, body: '{}',
});

// Un potrero de prueba de unas 4 ha en las bajuras de Cañas (Guanacaste), en lon/lat, y uno en forma de 8.
const lon = -85.062, lat = 10.401, d = 0.0009;
const POTRERO = { type: 'Polygon', coordinates: [[[lon, lat], [lon + 2 * d, lat], [lon + 2 * d, lat + 2 * d], [lon, lat + 2 * d], [lon, lat]]] };
const OCHO = { type: 'Polygon', coordinates: [[[lon, lat], [lon + d, lat + d], [lon + d, lat], [lon, lat + d], [lon, lat]]] };
const PANAMA = { type: 'Polygon', coordinates: [[[-79.5, 9.0], [-79.49, 9.0], [-79.49, 9.01], [-79.5, 9.01], [-79.5, 9.0]]] };

const secreto = secretoDeTareas();
if (!secreto) {
  console.error('Falta TAREAS_SECRETO (en el entorno o en mcp/.env).');
  process.exit(1);
}
const [dueno, peon] = await Promise.all([entrar('dueno@demo.local'), entrar('peon@demo.local')]);

console.log('1. Quién dibuja');
const mapaPeon = await (await pedir(peon, '/mapa')).json();
const bajo1 = mapaPeon.zonas.find((z) => z.nombre === 'Bajo 1');
revisar(mapaPeon.puedeDibujar === false && Boolean(bajo1), 'el peón ve el mapa con sus zonas, sin poder dibujar');
const intentoPeon = await pedir(peon, `/zonas/${bajo1.id}/geometria`, { method: 'PUT', body: { geometria: POTRERO } });
revisar(intentoPeon.status === 403 && /Solo el dueño y el administrador.*No se guardó nada/.test((await intentoPeon.json()).error), 'el peón no puede guardar un dibujo (403, dice que no se guardó)');
const guardado = await pedir(dueno, `/zonas/${bajo1.id}/geometria`, { method: 'PUT', body: { geometria: POTRERO } });
const g = await guardado.json();
revisar(guardado.status === 200 && g.areaHa > 3.5 && g.areaHa < 4.5, `el dueño dibuja Bajo 1: ${g.areaHa} ha`);

console.log('2. Dibujos que no sirven');
const ocho = await pedir(dueno, `/zonas/${bajo1.id}/geometria`, { method: 'PUT', body: { geometria: OCHO } });
revisar(ocho.status === 400 && /se cruzan.*No se guardó nada/.test((await ocho.json()).error), 'un dibujo en forma de 8 se rechaza');
const fuera = await pedir(dueno, `/zonas/${bajo1.id}/geometria`, { method: 'PUT', body: { geometria: PANAMA } });
revisar(fuera.status === 400 && /fuera de Costa Rica/.test((await fuera.json()).error), 'un dibujo en Panamá se rechaza');
const sigue = (await (await pedir(dueno, '/mapa')).json()).zonas.find((z) => z.id === bajo1.id);
revisar(JSON.stringify(sigue.geometria.coordinates[0][0]) === JSON.stringify(POTRERO.coordinates[0][0]), 'el dibujo bueno sigue guardado');

console.log('3. La tarea con fotos reales del satélite');
revisar((await tarea(null)).status === 401, 'sin el secreto de tareas, 401');
// Se puede correr las veces que sea: si Bajo 1 ya tenía lecturas de otra corrida, no hacen falta nuevas.
const antes = sigue.verde?.lecturas ?? 0;
const inicio = Date.now();
const r1 = await tarea(secreto);
const c1 = await r1.json();
// lecturas cuenta todas las lecturas nuevas; sinDato es la parte de ellas que las nubes taparon.
console.log(`     (${((Date.now() - inicio) / 1000).toFixed(1)} s: ${c1.escenas} fotos, ${c1.lecturas} lecturas nuevas, de ellas ${c1.sinDato} sin dato por nubes; ${c1.pendientes} pendientes, ${c1.fallas.length} fallas)`);
revisar(r1.status === 200 && (c1.lecturas > 0 || antes > 0), antes ? `Bajo 1 ya tenía ${antes} lecturas; esta corrida sumó ${c1.lecturas}` : 'leyó al menos una foto del potrero');
revisar(c1.fallas.length === 0, `sin fallas${c1.fallas.length ? `: ${JSON.stringify(c1.fallas)}` : ''}`);
const r2 = await (await tarea(secreto)).json();
revisar(r2.lecturas <= c1.pendientes, `la segunda corrida no repite fotos ya leídas (${r2.lecturas} nuevas)`);

console.log('4. El verde en las herramientas y el mapa');
const ndvi = await llamar(peon, 'ndvi_potreros');
revisar(!ndvi.error && /Bajo 1/.test(ndvi.texto), 'ndvi_potreros (el peón también) trae Bajo 1');
console.log(`     ${ndvi.texto.split('\n').find((l) => l.includes('Bajo 1'))?.trim()}`);
const historia = await llamar(dueno, 'ndvi_potreros', { zona: 'Bajo 1' });
revisar(!historia.error && /Día/.test(historia.texto), 'con la zona, trae su historia');
const estado = await llamar(dueno, 'estado_zonas');
const filaB1 = estado.datos?.zonas?.find((z) => z.zona === 'Bajo 1');
console.log(`     ${estado.texto.split('\n').find((l) => l.includes('Bajo 1'))?.trim()}`);
revisar(Boolean(filaB1?.verde) && typeof filaB1?.paraEntrar?.motivo === 'string', `estado_zonas trae el verde y si está listo (${filaB1?.paraEntrar?.motivo})`);
const mapa = await (await pedir(dueno, '/mapa')).json();
const pintado = mapa.zonas.find((z) => z.id === bajo1.id);
revisar(Boolean(pintado.verde?.ultimaImagen), `el mapa lo pinta: ${pintado.nivel ?? 'sin dato (nubes)'} (${pintado.verde?.ultimaImagen?.fecha})`);
const mismo = await (await pedir(dueno, `/zonas/${bajo1.id}/geometria`, { method: 'PUT', body: { geometria: POTRERO } })).json();
const sigueVerde = (await (await pedir(dueno, '/mapa')).json()).zonas.find((z) => z.id === bajo1.id).verde?.ultimaImagen;
revisar(mismo.verdeBorrado === false && Boolean(sigueVerde), 'guardar el mismo dibujo no borra su verde');
revisar(typeof mapa.epoca?.texto === 'string' && mapa.epoca.texto.length > 20, `explica la época: ${mapa.epoca?.momento}`);

console.log('5. La foto de fondo');
const fondo = await pedir(dueno, '/mapa/fondo');
const bytes = new Uint8Array(await fondo.arrayBuffer());
const caja = JSON.parse(fondo.headers.get('X-Caja') ?? 'null');
revisar(fondo.status === 200 && bytes[0] === 0xff && bytes[1] === 0xd8, `es un JPEG (${Math.round(bytes.length / 1024)} KB, foto del ${fondo.headers.get('X-Fecha')})`);
revisar(Array.isArray(caja) && caja[0] < lon && caja[2] > lon + 2 * d && caja[1] < lat && caja[3] > lat + 2 * d, 'su caja cubre el potrero dibujado');

console.log(malos ? `\n${malos} paso(s) no se cumplieron.` : '\nTodo bien.');
process.exit(malos ? 1 : 0);
