import { createHash } from 'node:crypto';
import { defineSandboxProvider, SandboxSessionGoneError, type SandboxConnection } from 'eve/sandbox/provider';
import { mcpUrl } from './mcp.js';

/**
 * Sandbox de la finca: solo guarda los adjuntos que eve le muestra al modelo (fotos y PDF de facturas), en el almacén de la
 * finca a través del MCP (Supabase Storage en producción).
 *
 * Por qué no just-bash ni la de Vercel: en Vercel cada paso de la conversación puede correr en otra máquina y el disco no
 * dura; just-bash además deja su plantilla en la máquina que construye, y en producción no existe (los adjuntos le
 * llegaban al modelo como «could not be stored»). Una sandbox de Vercel prendería una máquina por conversación solo para
 * guardar archivos. El modelo no tiene bash ni archivos (`defaultTools: false`), así que aquí no se corre nada.
 */

const RAIZ = '/workspace';
const hash = (texto: string) => createHash('sha256').update(texto).digest('hex');

/** La carpeta de una conversación en el almacén: hash del id (el id no queda en la ruta). */
export function clavesDeSesion(sesionId: string): { sesion: string } {
  return { sesion: hash(sesionId).slice(0, 32) };
}

function secreto(): string {
  const s = process.env.TAREAS_SECRETO;
  if (!s) throw new Error('Falta TAREAS_SECRETO: sin él, el agente no puede guardar los adjuntos.');
  return s;
}

async function pedir(ruta: string, init: { method: string; body?: Uint8Array; signal?: AbortSignal }): Promise<Response> {
  return fetch(`${mcpUrl()}${ruta}`, {
    method: init.method,
    headers: { Authorization: `Bearer ${secreto()}`, ...(init.body ? { 'Content-Type': 'application/octet-stream' } : {}) },
    body: init.body ? Buffer.from(init.body) : undefined,
    signal: init.signal,
  });
}

async function revisar(r: Response, que: string): Promise<Response> {
  if (!r.ok) throw new Error(`El MCP respondió ${r.status} al ${que} un adjunto: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r;
}

/** La conexión de una conversación: cada ruta de la sandbox es un archivo del almacén (`eve/<sesión>/<hash de la ruta>`). */
export function conexionAlmacen(sesion: string): SandboxConnection {
  const archivo = (path: string) => `/sandbox/${sesion}/${hash(path)}`;
  return {
    workspaceRoot: RAIZ,
    async spawn() {
      throw new Error('Esta sandbox solo guarda adjuntos: no corre comandos.');
    },
    async readFile({ path, signal }) {
      const r = await pedir(archivo(path), { method: 'GET', signal });
      if (r.status === 404) return null;
      return new Uint8Array(await (await revisar(r, 'leer')).arrayBuffer());
    },
    async writeFiles({ files, signal }) {
      for (const f of files) await revisar(await pedir(archivo(f.path), { method: 'PUT', body: f.content, signal }), 'guardar');
    },
    async removePath({ path, recursive, signal }) {
      // Las rutas son hash: no hay carpetas que recorrer. Borrar la raíz (o una carpeta) borra toda la conversación.
      const ruta = recursive ? `/sandbox/${sesion}` : archivo(path);
      await revisar(await pedir(ruta, { method: 'DELETE', signal }), 'borrar');
    },
    async stop() {
      // No hay máquina que apagar.
    },
  };
}

export const AlmacenSandbox = defineSandboxProvider({
  name: 'almacen-finca',
  environment() {
    return {
      // Sin plantilla: los skills se cargan sin sandbox, y aquí no hay archivos que copiar.
      async prepare() {
        return { version: 1 };
      },
      async start(ctx) {
        const { sesion } = clavesDeSesion(ctx.session.id);
        return { connection: conexionAlmacen(sesion), state: { sesion } };
      },
      async resume(_ctx, _artifact, state) {
        const sesion = (state as { sesion?: unknown } | null)?.sesion;
        if (typeof sesion !== 'string' || !/^[0-9a-f]{32}$/.test(sesion)) throw new SandboxSessionGoneError('Estado de sandbox no válido.');
        return conexionAlmacen(sesion);
      },
      async onSessionEnd(ctx, state, { signal }) {
        const sesion = (state as { sesion?: string } | null)?.sesion ?? clavesDeSesion(ctx.session.id).sesion;
        await revisar(await pedir(`/sandbox/${sesion}`, { method: 'DELETE', signal }), 'borrar');
      },
    };
  },
});
