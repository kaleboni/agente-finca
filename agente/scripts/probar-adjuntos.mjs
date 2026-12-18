// Prueba de punta a punta de los adjuntos (capturas, fotos de facturas, PDF) por el MISMO camino que la app:
// sube cada archivo al catálogo de la finca (POST /documentos del MCP) y lo manda al agente dentro del mensaje,
// con clientContext.documentos = [{ id, nombre }] (Compositor.tsx). Sale con 1 si algún turno falla.
// Uso (con el MCP y el agente corriendo):
//   node scripts/probar-adjuntos.mjs <archivo> "<pregunta>" [<archivo|-> "<pregunta>" ...]
// Cada archivo abre una conversación nueva; "-" sigue la misma conversación sin adjunto (¿se acuerda del archivo?).
// Variables: AGENTE_URL (http://127.0.0.1:2000), MCP_URL (http://127.0.0.1:3100), CORREO (admin@demo.local).
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { Client } from 'eve/client';

const args = process.argv.slice(2);
if (!args.length || args.length % 2) {
  console.error('Uso: node scripts/probar-adjuntos.mjs <archivo|-> "<pregunta>" ...');
  process.exit(2);
}
const AGENTE = (process.env.AGENTE_URL ?? 'http://127.0.0.1:2000').replace(/\/$/, '');
const MCP = (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');
const TIPOS = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };

async function json(r, que) {
  if (!r.ok) throw new Error(`${que}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

const correo = process.env.CORREO ?? 'admin@demo.local';
const { token } = await json(await fetch(`${MCP}/dev/entrar`, { method: 'POST', body: JSON.stringify({ email: correo }) }), 'Entrar');
const yo = await json(await fetch(`${MCP}/yo`, { headers: { Authorization: `Bearer ${token}` } }), 'Quién soy');
const empresaId = yo.empresas[0]?.empresaId;
if (!empresaId) throw new Error('La persona no tiene finca.');
const cabeceras = { Authorization: `Bearer ${token}`, 'X-Empresa': empresaId };
const client = new Client({ baseUrl: AGENTE, auth: { bearer: token }, headers: { 'X-Empresa': empresaId } });

let sesion;
let malos = 0;
for (let i = 0; i < args.length; i += 2) {
  const [ruta, pregunta] = [args[i], args[i + 1]];
  let mensaje = pregunta;
  let opciones;
  if (ruta !== '-') {
    sesion = undefined;
    const bytes = await readFile(ruta);
    const mediaType = TIPOS[extname(ruta).toLowerCase()];
    if (!mediaType) throw new Error(`Tipo no admitido: ${ruta}`);
    const nombre = basename(ruta);
    const fd = new FormData();
    fd.append('archivo', new Blob([bytes], { type: mediaType }), nombre);
    if (mediaType.startsWith('image/')) fd.append('tipo', 'foto');
    const doc = await json(await fetch(`${MCP}/documentos`, { method: 'POST', headers: cabeceras, body: fd }), 'Subir');
    mensaje = [
      { type: 'text', text: pregunta },
      { type: 'file', data: `data:${mediaType};base64,${bytes.toString('base64')}`, mediaType, filename: doc.nombre },
    ];
    opciones = { clientContext: { documentos: [{ id: doc.id, nombre: doc.nombre }] } };
  }
  const t0 = Date.now();
  let delivery;
  if (sesion) delivery = await client.sessions.attach(sesion).send(mensaje, opciones);
  else ({ delivery } = await client.sessions.create({ message: mensaje, ...opciones }));
  const r = await delivery.result();
  sesion = r.sessionId;
  // Un registro se detiene a pedir confirmación en la app (tarjeta): eso también es un turno bien.
  const bien = (r.status === 'completed' && Boolean(r.reply?.trim())) || r.status === 'awaiting-input';
  if (!bien) malos++;
  console.log(`\n[${i / 2 + 1}/${args.length / 2}] ${bien ? 'BIEN' : 'FALLÓ'} · ${r.status} · ${((Date.now() - t0) / 1000).toFixed(1)} s · ${ruta === '-' ? '(sigue)' : basename(ruta)}`);
  console.log(`» ${pregunta}\n${(r.reply ?? '').trim()}`);
  // Lo que el agente quiere registrar (la tarjeta de confirmación de la app), completo para revisarlo contra el archivo.
  for (const it of r.interactions ?? []) console.log(`  ⏸ ${it.call?.name ?? it.request?.kind}`, JSON.stringify(it.call?.input ?? it.request));
  if (r.error) console.log('Error:', r.error);
}
console.log(malos ? `\nFALLARON ${malos} de ${args.length / 2} turnos.` : `\nTodos los turnos bien (${args.length / 2}).`);
process.exit(malos ? 1 : 0);
