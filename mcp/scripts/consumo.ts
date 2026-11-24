/**
 * Para el proveedor: consumo de IA y tope de cada finca en un mes, sin sus datos de negocio.
 * Uso: npx tsx scripts/consumo.ts [AAAA-MM]   (con el MCP corriendo; lee MCP_URL y TAREAS_SECRETO de .env)
 */
import './demo.js';

const mes = process.argv[2] ?? '';
const base = process.env.MCP_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3100}`;
if (!process.env.TAREAS_SECRETO) {
  console.error('Falta TAREAS_SECRETO (en .env o en el entorno).');
  process.exit(1);
}
const r = await fetch(`${base}/consumo/resumen${mes ? `?mes=${mes}` : ''}`, { headers: { Authorization: `Bearer ${process.env.TAREAS_SECRETO}` } });
if (!r.ok) {
  console.error(`El MCP respondió ${r.status}: ${await r.text()}`);
  process.exit(1);
}
const datos = (await r.json()) as { mes: string; empresas: { nombre: string; costoUsd: number; topeUsd: number | null; porcentaje: number | null; nivel: string; conversaciones: number }[] };
console.log(`Consumo de IA de ${datos.mes}`);
console.table(datos.empresas.map((e) => ({
  Finca: e.nombre,
  'US$': e.costoUsd.toFixed(2),
  Tope: e.topeUsd === null ? '—' : e.topeUsd.toFixed(2),
  '%': e.porcentaje ?? '—',
  Nivel: e.nivel,
  Conversaciones: e.conversaciones,
})));
