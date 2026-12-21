import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ErrorAcceso, ErrorToken } from './errores.js';
import { hoyCR } from './fechas.js';
import { atenderApp } from './rutas/app.js';
import { atenderDocumentos } from './rutas/documentos.js';
import { atenderManga } from './rutas/manga.js';
import { atenderMapa } from './rutas/mapa.js';
import { atenderSandbox } from './rutas/sandbox.js';
import { atenderSinSenal } from './rutas/sin-senal.js';
import { atenderServicio } from './rutas/servicio.js';
import { ErrorPedido, identidadDePedido, leerJson, responder, type OpcionesApp } from './rutas/comun.js';
import { crearServidor } from './servidor.js';

export type { OpcionesApp } from './rutas/comun.js';

/**
 * Servidor HTTP del MCP, sin sesiones. `POST /mcp`: verifica el token, resuelve quién es el usuario en la finca
 * (X-Empresa), por qué canal llega (X-Canal) y de qué conversación (X-Conversacion), y atiende el mensaje con un
 * servidor MCP hecho para ese usuario. Además, las rutas de la app (`rutas/app.ts`).
 */
export function crearApp(o: OpcionesApp): Server {
  return createServer(crearManejador(o));
}

/** El manejador de pedidos, sin servidor: lo usan `crearApp` (servidor propio) y la función de Vercel (`api/`). */
export function crearManejador(o: OpcionesApp): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    try {
      const ruta = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (ruta === '/salud' && req.method === 'GET') return responder(res, 200, { ok: true });
      if (ruta === '/mcp') {
        if (req.method !== 'POST') return responder(res, 405, { error: 'Use POST.' }, { Allow: 'POST' });
        const identidad = await identidadDePedido(req, o);
        const cuerpo = await leerJson(req);
        const servidor = crearServidor({ db: o.db, identidad, hoy: o.hoy ?? hoyCR, almacen: o.almacen });
        const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on('close', () => {
          void transporte.close();
          void servidor.close();
        });
        await servidor.connect(transporte);
        await transporte.handleRequest(req, res, cuerpo);
        return;
      }
      if (await atenderServicio(ruta, req, res, o)) return;
      if (await atenderSandbox(ruta, req, res, o)) return;
      if (await atenderDocumentos(ruta, req, res, o)) return;
      if (await atenderManga(ruta, req, res, o)) return;
      if (await atenderSinSenal(ruta, req, res, o)) return;
      if (await atenderMapa(ruta, req, res, o)) return;
      if (await atenderApp(ruta, req, res, o)) return;
      return responder(res, 404, { error: 'No existe.' });
    } catch (e) {
      if (res.headersSent) return;
      if (e instanceof ErrorToken) return responder(res, 401, { error: e.message });
      if (e instanceof ErrorAcceso) return responder(res, 403, { error: e.message });
      if (e instanceof ErrorPedido) return responder(res, e.estado, { error: e.message });
      console.error(e);
      return responder(res, 500, { error: 'Error interno.' });
    }
  };
}
