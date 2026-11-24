// Prepara mcp/.env y agente/.env para desarrollo local: genera los secretos compartidos si faltan
// (AGENTE_MCP_SECRETO, TAREAS_SECRETO, JWT_SECRET) y deja el mismo valor en los dos archivos.
// Nunca imprime un valor: solo dice qué claves agregó. No toca lo que ya existe (ni la llave de Anthropic).
// Uso: node scripts/preparar-env.mjs
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const secreto = () => randomBytes(32).toString('base64url');

const deEjemplo = (v) => v.startsWith('cambie-este');

/** Quita del archivo las líneas de secretos de ejemplo ("cambie-este-…"), para que se generen de nuevo. */
function quitarEjemplos(ruta) {
  if (!existsSync(ruta)) return [];
  const quitadas = [];
  const lineas = readFileSync(ruta, 'utf8').split(/\r?\n/).filter((l) => {
    const m = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(l);
    if (m && deEjemplo(m[2].trim())) {
      quitadas.push(m[1]);
      return false;
    }
    return true;
  });
  if (quitadas.length) writeFileSync(ruta, lineas.join('\n'));
  return quitadas;
}

function leer(ruta) {
  const mapa = new Map();
  if (!existsSync(ruta)) return mapa;
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(linea);
    if (m) mapa.set(m[1], m[2].trim());
  }
  return mapa;
}

function completar(ruta, valores) {
  const actual = leer(ruta);
  const nuevas = Object.entries(valores).filter(([k]) => !actual.has(k));
  if (!nuevas.length) return [];
  const previo = existsSync(ruta) ? readFileSync(ruta, 'utf8') : '';
  const sep = previo && !previo.endsWith('\n') ? '\n' : '';
  writeFileSync(ruta, previo + sep + nuevas.map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  return nuevas.map(([k]) => k);
}

const rutaMcp = join(raiz, 'mcp', '.env');
const rutaAgente = join(raiz, 'agente', '.env');
for (const [nombre, ruta] of [['mcp/.env', rutaMcp], ['agente/.env', rutaAgente]]) {
  const quitadas = quitarEjemplos(ruta);
  if (quitadas.length) console.log(`${nombre}: ${quitadas.join(', ')} tenían el valor de ejemplo; se generan nuevos.`);
}
const mcp = leer(rutaMcp);
const agente = leer(rutaAgente);

// Si uno de los dos ya tiene un secreto compartido, el otro usa el mismo.
const compartido = (k) => mcp.get(k) || agente.get(k) || secreto();
const agenteMcp = compartido('AGENTE_MCP_SECRETO');
const tareas = compartido('TAREAS_SECRETO');
const puerto = mcp.get('PORT') || '3100';

const enMcp = completar(rutaMcp, {
  PORT: puerto,
  JWT_SECRET: secreto(),
  DEV_LOGIN: '1',
  AGENTE_MCP_SECRETO: agenteMcp,
  TAREAS_SECRETO: tareas,
});
const enAgente = completar(rutaAgente, {
  ANTHROPIC_API_KEY: '',
  MCP_URL: `http://127.0.0.1:${puerto}`,
  AGENTE_MCP_SECRETO: agenteMcp,
  TAREAS_SECRETO: tareas,
});

const despues = { mcp: leer(rutaMcp), agente: leer(rutaAgente) };
const distintos = ['AGENTE_MCP_SECRETO', 'TAREAS_SECRETO'].filter((k) => despues.mcp.get(k) !== despues.agente.get(k));
console.log(`mcp/.env: ${enMcp.length ? `agregué ${enMcp.join(', ')}` : 'ya estaba completo'}`);
console.log(`agente/.env: ${enAgente.length ? `agregué ${enAgente.join(', ')}` : 'ya estaba completo'}`);
if (distintos.length) {
  console.log(`OJO: ${distintos.join(' y ')} no coinciden entre mcp/.env y agente/.env; borre la línea de uno y vuelva a correr esto.`);
  process.exitCode = 1;
}
if (!despues.agente.get('ANTHROPIC_API_KEY')) console.log('Falta pegar la llave de Anthropic (ANTHROPIC_API_KEY) en agente/.env con el Bloc de notas.');
