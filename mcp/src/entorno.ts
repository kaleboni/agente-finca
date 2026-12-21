import { revisarSecretos } from './auth/secretos.js';
import { crearVerificador } from './auth/token.js';
import { crearDbPg } from './db/pg.js';
import { crearAlmacen } from './documentos/almacen.js';
import type { OpcionesApp } from './http.js';

/**
 * Las opciones del MCP a partir de las variables de entorno. Sin DATABASE_URL usa la base local de desarrollo
 * (`baseLocal`), que solo existe en el servidor propio: en Vercel siempre hay DATABASE_URL.
 */
export async function opcionesDesdeEntorno(
  env: NodeJS.ProcessEnv,
  baseLocal?: () => Promise<OpcionesApp['db']>,
): Promise<OpcionesApp> {
  const problemas = revisarSecretos(env);
  if (problemas.length) throw new Error(problemas.join('\n'));
  let db: OpcionesApp['db'];
  if (env.DATABASE_URL) db = crearDbPg(env.DATABASE_URL);
  else if (baseLocal) db = await baseLocal();
  else throw new Error('Falta DATABASE_URL.');
  const verificar = crearVerificador({ jwksUrl: env.SUPABASE_JWKS_URL, secreto: env.JWT_SECRET, agenteSecreto: env.AGENTE_MCP_SECRETO });
  // La entrada de desarrollo (sin clave) solo existe con la base local, DEV_LOGIN=1 y el secreto de desarrollo.
  const devLogin = env.DEV_LOGIN === '1' && !env.DATABASE_URL && env.JWT_SECRET ? { secreto: env.JWT_SECRET } : undefined;
  return { db, verificar, devLogin, tareasSecreto: env.TAREAS_SECRETO, almacen: crearAlmacen(env), llaveMapa: env.ARCGIS_LLAVE?.trim() || undefined };
}
