// Prueba de punta a punta de «anotar sin señal» (Fase 4) contra el MCP de desarrollo, sin IA:
//   1. El administrador baja la lista del campo (zonas, medicamentos y animales) que el teléfono guarda para cuando no hay señal.
//   2. Manda un movimiento anotado hace 40 minutos: entra con su hora; reenviarlo (la señal se cayó antes de la respuesta)
//      no lo duplica.
//   3. La foto de ese registro sube al catálogo con su nota y se encuentra buscando «sin señal».
//   4. Un movimiento con un arete que no existe se rechaza con el mismo texto del chat; corregido con la misma clave entra.
//   5. Una hora futura y un día que no coincide con la hora se rechazan sin guardar nada.
//   6. El peón y el contador no bajan la lista ni anotan.
// Uso (con el MCP corriendo): node scripts/probar-sin-senal.mjs
// Variable: MCP_URL (http://127.0.0.1:3100). No gasta IA. Deja dos movimientos y una foto en la base de desarrollo.
// Sale con 1 si algún paso no se cumple.
import { randomUUID } from 'node:crypto';

const MCP = (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');
// Un JPG de 1×1: el servidor reconoce el archivo por sus primeros bytes.
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

let malos = 0;
function revisar(bien, que) {
  console.log(`  ${bien ? '✔' : '✘'} ${que}`);
  if (!bien) malos++;
}

async function entrar(correo) {
  const r = await fetch(`${MCP}/dev/entrar`, { method: 'POST', body: JSON.stringify({ email: correo }) });
  if (!r.ok) throw new Error(`Entrar ${correo}: ${r.status}`);
  const { token } = await r.json();
  const yo = await (await fetch(`${MCP}/yo`, { headers: { Authorization: `Bearer ${token}` } })).json();
  return { correo, cabeceras: { Authorization: `Bearer ${token}`, 'X-Empresa': yo.empresas[0].empresaId } };
}

/** La fecha y la hora de Costa Rica de hace `minutos`, como las arma el teléfono. */
function haceMinutos(minutos) {
  const iso = new Date(Date.now() - minutos * 60_000 - 6 * 3_600_000).toISOString();
  return { fecha: iso.slice(0, 10), ocurridoEn: `${iso.slice(0, 16)}:00-06:00` };
}

async function registrar(quien, cuerpo) {
  const r = await fetch(`${MCP}/sin-senal/registro`, {
    method: 'POST', headers: { ...quien.cabeceras, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
  });
  return { estado: r.status, cuerpo: await r.json().catch(() => ({})) };
}

const admin = await entrar('admin@demo.local');

console.log('\n1. La lista del campo');
const datos = await (await fetch(`${MCP}/sin-senal/datos`, { headers: admin.cabeceras })).json();
revisar(datos.zonas?.length > 1 && datos.animales?.length > 1 && Array.isArray(datos.medicamentos), `${datos.zonas?.length} zonas, ${datos.animales?.length} animales, ${datos.medicamentos?.length} medicamentos`);
const [a1, a2] = datos.animales.filter((a) => a.zonaId);
const otraZona = (a) => datos.zonas.find((z) => z.id !== a.zonaId);

console.log('\n2. Un movimiento anotado hace 40 minutos');
const cuando = haceMinutos(40);
const movimiento = { clave: randomUUID(), tipo: 'movimiento', ocurridoEn: cuando.ocurridoEn, datos: { aretes: [a1.arete], zona: otraZona(a1).nombre, fecha: cuando.fecha } };
const r1 = await registrar(admin, movimiento);
console.log(`  → ${r1.estado} ${r1.cuerpo.texto ?? r1.cuerpo.error}`);
revisar(r1.estado === 201 && r1.cuerpo.repetido === false, `entra (${a1.arete} a ${otraZona(a1).nombre})`);
const r2 = await registrar(admin, movimiento);
revisar(r2.estado === 200 && r2.cuerpo.repetido === true && r2.cuerpo.texto === r1.cuerpo.texto, 'reenviado con la misma clave: contesta lo mismo y no lo duplica');

console.log('\n3. La foto del registro, al catálogo');
const nota = `Movimiento del ${cuando.fecha}, anotado sin señal: ${a1.arete} pasa a ${otraZona(a1).nombre}.`;
const fd = new FormData();
fd.append('archivo', new Blob([JPG], { type: 'image/jpeg' }), 'movimiento.jpg');
fd.append('tipo', 'foto');
fd.append('nota', nota);
const foto = await fetch(`${MCP}/documentos`, { method: 'POST', headers: admin.cabeceras, body: fd });
const subida = await foto.json();
revisar(foto.status === 201, `sube (${foto.status})`);
const { documentos } = await (await fetch(`${MCP}/documentos?texto=${encodeURIComponent('sin señal')}`, { headers: admin.cabeceras })).json();
revisar(documentos?.some((d) => d.id === subida.id), 'se encuentra en el catálogo buscando «sin señal»');
const ficha = await (await fetch(`${MCP}/documentos/${subida.id}`, { headers: admin.cabeceras })).json();
revisar(ficha.nota === nota, `la ficha de la foto dice a qué registro pertenece: «${ficha.nota}»`);

console.log('\n4. Rechazado y corregido');
const malo = { clave: randomUUID(), tipo: 'movimiento', ocurridoEn: cuando.ocurridoEn, datos: { aretes: ['NO-EXISTE-77'], zona: otraZona(a2).nombre, fecha: cuando.fecha } };
const r3 = await registrar(admin, malo);
console.log(`  → ${r3.estado} ${r3.cuerpo.error}`);
revisar(r3.estado === 400 && /NO-EXISTE-77/.test(r3.cuerpo.error ?? ''), 'se rechaza nombrando el arete');
const r4 = await registrar(admin, { ...malo, datos: { ...malo.datos, aretes: [a2.arete] } });
console.log(`  → ${r4.estado} ${r4.cuerpo.texto ?? r4.cuerpo.error}`);
revisar(r4.estado === 201 && r4.cuerpo.repetido === false, 'corregido con la misma clave, entra');

console.log('\n5. Lo que no cuadra no se guarda');
const futuro = haceMinutos(-60);
const r5 = await registrar(admin, { clave: randomUUID(), tipo: 'nota', ocurridoEn: futuro.ocurridoEn, datos: { texto: 'prueba', fecha: futuro.fecha } });
revisar(r5.estado === 400 && /futura/.test(r5.cuerpo.error ?? ''), `hora futura: ${r5.cuerpo.error}`);
const r6 = await registrar(admin, { clave: randomUUID(), tipo: 'nota', ocurridoEn: cuando.ocurridoEn, datos: { texto: 'prueba', fecha: '2026-01-01' } });
revisar(r6.estado === 400, `día que no coincide: ${r6.cuerpo.error}`);

console.log('\n6. El peón y el contador');
for (const correo of ['peon@demo.local', 'contador@demo.local']) {
  const quien = await entrar(correo);
  const lista = await fetch(`${MCP}/sin-senal/datos`, { headers: quien.cabeceras });
  const anota = await registrar(quien, { ...movimiento, clave: randomUUID() });
  revisar(lista.status === 403 && anota.estado === 403, `${correo}: no baja la lista (${lista.status}) ni anota (${anota.estado}: ${anota.cuerpo.error})`);
}

console.log(malos ? `\n✘ ${malos} paso(s) no se cumplieron.` : '\n✔ Todo bien.');
process.exit(malos ? 1 : 0);
