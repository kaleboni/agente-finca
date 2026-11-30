/**
 * El MCP como función de Vercel: el mismo manejador que el servidor propio (`src/http.ts`).
 * vercel.json manda todas las rutas aquí con la original en `__ruta`; se restaura antes de atender.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { opcionesDesdeEntorno } from '../src/entorno.js';
import { crearManejador } from '../src/http.js';

// Se arma una vez por instancia y se reusa entre pedidos (el pool de Postgres incluido).
let manejador: Promise<ReturnType<typeof crearManejador>> | undefined;

export function rutaOriginal(url: string): string {
  const u = new URL(url, 'http://localhost');
  const ruta = u.searchParams.get('__ruta');
  if (ruta === null) return url;
  u.searchParams.delete('__ruta');
  const resto = u.searchParams.toString();
  return `/${ruta.replace(/^\/+/, '')}${resto ? `?${resto}` : ''}`;
}

/** En Vercel el disco de la función se borra: los documentos tienen que ir a Supabase Storage. */
export async function revisarVercel(env: NodeJS.ProcessEnv): Promise<void> {
  const faltan = ['DATABASE_URL', 'SUPABASE_JWKS_URL', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'AGENTE_MCP_SECRETO', 'TAREAS_SECRETO']
    .filter((k) => !env[k]?.trim());
  if (env.ALMACEN !== 'supabase') faltan.push('ALMACEN=supabase');
  if (faltan.length) throw new Error(`Faltan en Vercel (Settings → Environment Variables): ${faltan.join(', ')}`);
}

export default async function entrada(req: IncomingMessage, res: ServerResponse): Promise<void> {
  req.url = rutaOriginal(req.url ?? '/');
  manejador ??= revisarVercel(process.env).then(() => opcionesDesdeEntorno(process.env)).then(crearManejador).catch((e) => {
    manejador = undefined; // que el próximo pedido lo intente de nuevo
    throw e;
  });
  try {
    await (await manejador)(req, res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
    }
    res.end(JSON.stringify({ error: 'El MCP no pudo arrancar: revise las variables de entorno en Vercel.' }));
  }
}
