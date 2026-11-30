import { fileURLToPath } from 'node:url';
import { revisarSecretos } from './auth/secretos.js';
import { crearVerificador } from './auth/token.js';
import { crearDbPg } from './db/pg.js';
import { crearDbPglite } from './db/pglite.js';
import { crearAlmacen } from './documentos/almacen.js';
import { crearApp } from './http.js';

try {
  process.loadEnvFile('.env');
} catch {
  // Sin .env: se usan las variables del entorno.
}

/** Carpeta del Postgres embebido de desarrollo (en la raíz del repositorio, fuera de git). */
export const DB_LOCAL_POR_DEFECTO = fileURLToPath(new URL('../../.datos-dev', import.meta.url));

const problemas = revisarSecretos(process.env);
if (problemas.length) {
  for (const p of problemas) console.error(p);
  process.exit(1);
}

const puerto = Number(process.env.PORT ?? 3100);
// Solo dentro del servidor: la app llega por Caddy (/api) y el agente por 127.0.0.1. HOST=0.0.0.0 solo si hace falta.
const host = process.env.HOST?.trim() || '127.0.0.1';
const db = process.env.DATABASE_URL
  ? crearDbPg(process.env.DATABASE_URL)
  : await crearDbPglite(process.env.DB_LOCAL ?? DB_LOCAL_POR_DEFECTO);
const verificar = crearVerificador({
  jwksUrl: process.env.SUPABASE_JWKS_URL,
  secreto: process.env.JWT_SECRET,
  agenteSecreto: process.env.AGENTE_MCP_SECRETO,
});

// La entrada de desarrollo (sin clave) solo existe con la base local, DEV_LOGIN=1 y el secreto de desarrollo.
const devLogin = process.env.DEV_LOGIN === '1' && !process.env.DATABASE_URL && process.env.JWT_SECRET
  ? { secreto: process.env.JWT_SECRET }
  : undefined;

crearApp({ db, verificar, devLogin, tareasSecreto: process.env.TAREAS_SECRETO, almacen: crearAlmacen(process.env) }).listen(puerto, host, () => {
  console.log(`MCP de la finca escuchando en http://${host}:${puerto}/mcp (${process.env.DATABASE_URL ? 'Postgres' : 'base local de desarrollo'})`);
});
