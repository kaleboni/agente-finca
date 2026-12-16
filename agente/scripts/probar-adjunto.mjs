// Prueba de punta a punta de los adjuntos: sube archivos como lo hace la app y revisa que el modelo de verdad los lea.
// Uso (con el MCP y el agente corriendo):
//   node scripts/probar-adjunto.mjs <archivo> [<archivo>...] -- "<texto esperado>" ["<otro>"...]
//   SESION=<id> PREGUNTA="..." node scripts/probar-adjunto.mjs -- "<texto esperado>"   (sigue una conversación, sin archivos)
// Variables: AGENTE_URL (http://127.0.0.1:2000), MCP_URL (http://127.0.0.1:3100), CORREO (dueno@demo.local, entrada de
// desarrollo) o TOKEN (un token real de la app) y EMPRESA (si la persona tiene más de una finca).
// Gasta unos centavos de IA. Sale con código 1 si la respuesta no trae los textos esperados.
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { Client } from 'eve/client';

const args = process.argv.slice(2);
const corte = args.indexOf('--');
const archivos = corte < 0 ? [] : args.slice(0, corte);
const esperados = corte < 0 ? args : args.slice(corte + 1);
const SESION = process.env.SESION;
if (!esperados.length || (!archivos.length && !SESION)) {
  console.error('Uso: node scripts/probar-adjunto.mjs <archivo>... -- "<texto esperado>"...  (o SESION=... PREGUNTA=... sin archivos)');
  process.exit(2);
}
const AGENTE = (process.env.AGENTE_URL ?? 'http://127.0.0.1:2000').replace(/\/$/, '');
const MCP = (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');
const TIPOS = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };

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

// 1. Como la app: cada archivo primero al catálogo de la finca, y luego en el mensaje (para el modelo) con su id en clientContext.
const partes = [{
  type: 'text',
  text: process.env.PREGUNTA ?? 'Prueba técnica: lea los documentos adjuntos y dígame el número de factura y el total de cada uno. No registre nada.',
}];
const documentos = [];
for (const archivo of archivos) {
  const mediaType = TIPOS[extname(archivo).toLowerCase()];
  if (!mediaType) throw new Error(`No sé qué tipo es ${archivo}.`);
  const bytes = await readFile(archivo);
  const nombre = basename(archivo);
  const fd = new FormData();
  fd.append('archivo', new Blob([bytes], { type: mediaType }), nombre);
  const doc = await json(await fetch(`${MCP}/documentos`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Empresa': empresaId }, body: fd,
  }), 'Subir al catálogo');
  console.log(`Guardado en el catálogo: ${nombre} → ${doc.id} (${(bytes.length / 1024).toFixed(0)} KB)`);
  documentos.push({ id: doc.id, nombre });
  partes.push({ type: 'file', data: `data:${mediaType};base64,${bytes.toString('base64')}`, mediaType, filename: nombre });
}

// 2. El mensaje: conversación nueva, o la misma de antes (SESION) para ver que los adjuntos de antes siguen ahí.
const client = new Client({ baseUrl: AGENTE, auth: { bearer: token }, headers: { 'X-Empresa': empresaId } });
const mensaje = partes.length === 1 ? partes[0].text : partes;
const extra = documentos.length ? { clientContext: { documentos } } : {};
const t0 = Date.now();
let delivery;
if (SESION) {
  delivery = await client.sessions.attach(SESION).send(mensaje, extra);
} else {
  ({ delivery } = await client.sessions.create({ message: mensaje, ...extra }));
}
const r = await delivery.result();
console.log(`Conversación: ${r.sessionId}`);
console.log(`\nEstado: ${r.status} (${((Date.now() - t0) / 1000).toFixed(1)} s)\n--- Respuesta ---\n${r.reply ?? ''}\n-----------------`);
if (r.error) console.log('Error:', r.error);

const limpio = (t) => t.replace(/[.,\s]/g, '');
const faltan = esperados.filter((e) => !limpio(r.reply ?? '').includes(limpio(e)));
if (r.status !== 'completed' || faltan.length) {
  console.log(`FALLÓ: ${faltan.length ? `no aparece ${faltan.map((f) => `«${f}»`).join(', ')}` : r.status}`);
  process.exit(1);
}
console.log('BIEN: el modelo leyó los documentos.');
