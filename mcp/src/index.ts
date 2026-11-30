import { fileURLToPath } from 'node:url';
import { crearDbPglite } from './db/pglite.js';
import { opcionesDesdeEntorno } from './entorno.js';
import { crearApp } from './http.js';

try {
  process.loadEnvFile('.env');
} catch {
  // Sin .env: se usan las variables del entorno.
}

/** Carpeta del Postgres embebido de desarrollo (en la raíz del repositorio, fuera de git). */
export const DB_LOCAL_POR_DEFECTO = fileURLToPath(new URL('../../.datos-dev', import.meta.url));

const puerto = Number(process.env.PORT ?? 3100);
// Solo dentro del servidor: la app llega por Caddy (/api) y el agente por 127.0.0.1. HOST=0.0.0.0 solo si hace falta.
const host = process.env.HOST?.trim() || '127.0.0.1';

let opciones: Awaited<ReturnType<typeof opcionesDesdeEntorno>>;
try {
  opciones = await opcionesDesdeEntorno(process.env, () => crearDbPglite(process.env.DB_LOCAL ?? DB_LOCAL_POR_DEFECTO));
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

crearApp(opciones).listen(puerto, host, () => {
  console.log(`MCP de la finca escuchando en http://${host}:${puerto}/mcp (${process.env.DATABASE_URL ? 'Postgres' : 'base local de desarrollo'})`);
});
