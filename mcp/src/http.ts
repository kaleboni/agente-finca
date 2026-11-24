import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { resolverIdentidad } from './auth/identidad.js';
import type { Verificador } from './auth/token.js';
import { ErrorAcceso, ErrorToken } from './errores.js';
import { hoyCR } from './fechas.js';
import { crearServidor } from './servidor.js';
import type { Canal, Db } from './tipos.js';

const CANALES: readonly Canal[] = ['app', 'whatsapp', 'prueba', 'sistema'];
const MAX_CUERPO = 1_000_000;

class ErrorPedido extends Error {
  constructor(public estado: number, mensaje: string) {
    super(mensaje);
  }
}

function responder(res: ServerResponse, estado: number, cuerpo: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', ...extra });
  res.end(JSON.stringify(cuerpo));
}

async function leerJson(req: IncomingMessage): Promise<unknown> {
  const partes: Buffer[] = [];
  let largo = 0;
  for await (const parte of req) {
    largo += (parte as Buffer).length;
    if (largo > MAX_CUERPO) throw new ErrorPedido(413, 'El mensaje es demasiado grande.');
    partes.push(parte as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    throw new ErrorPedido(400, 'El cuerpo no es JSON válido.');
  }
}

const encabezado = (req: IncomingMessage, nombre: string): string | undefined => {
  const v = req.headers[nombre];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * Servidor HTTP del MCP, sin sesiones: cada POST /mcp verifica el token, resuelve quién es el usuario en la finca
 * (X-Empresa) y por qué canal llega (X-Canal), y atiende el mensaje con un servidor MCP hecho para ese usuario.
 */
export function crearApp(o: { db: Db; verificar: Verificador; hoy?: () => string }): Server {
  return createServer(async (req, res) => {
    try {
      const ruta = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (ruta === '/salud' && req.method === 'GET') return responder(res, 200, { ok: true });
      if (ruta !== '/mcp') return responder(res, 404, { error: 'No existe.' });
      if (req.method !== 'POST') return responder(res, 405, { error: 'Use POST.' }, { Allow: 'POST' });

      const auth = /^Bearer\s+(.+)$/i.exec(encabezado(req, 'authorization') ?? '');
      if (!auth) throw new ErrorToken('Falta el token de sesión.');
      const { usuarioId } = await o.verificar(auth[1].trim());
      const empresa = encabezado(req, 'x-empresa');
      if (!empresa) throw new ErrorPedido(400, 'Falta la finca (encabezado X-Empresa).');
      const canal = (encabezado(req, 'x-canal') ?? 'app') as Canal;
      if (!CANALES.includes(canal)) throw new ErrorPedido(400, `Canal no válido: ${canal}.`);
      const identidad = await resolverIdentidad(o.db, usuarioId, empresa, canal);
      const conversacion = encabezado(req, 'x-conversacion')?.trim().slice(0, 200);
      if (conversacion) identidad.conversacion = conversacion;
      const cuerpo = await leerJson(req);

      const servidor = crearServidor({ db: o.db, identidad, hoy: o.hoy ?? hoyCR });
      const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        void transporte.close();
        void servidor.close();
      });
      await servidor.connect(transporte);
      await transporte.handleRequest(req, res, cuerpo);
    } catch (e) {
      if (res.headersSent) return;
      if (e instanceof ErrorToken) return responder(res, 401, { error: e.message });
      if (e instanceof ErrorAcceso) return responder(res, 403, { error: e.message });
      if (e instanceof ErrorPedido) return responder(res, e.estado, { error: e.message });
      console.error(e);
      return responder(res, 500, { error: 'Error interno.' });
    }
  });
}
