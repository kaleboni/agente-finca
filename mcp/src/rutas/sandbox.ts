import type { IncomingMessage, ServerResponse } from 'node:http';
import { rutaSandbox } from '../documentos/almacen.js';
import { ErrorFinca } from '../errores.js';
import { encabezado, ErrorPedido, responder, type OpcionesApp } from './comun.js';
import { MAXIMO_BYTES } from './documentos.js';
import { exigirSecreto } from './servicio.js';

// La sandbox del agente: donde eve guarda los adjuntos que le muestra al modelo. En Vercel cada mensaje puede caer en
// otra máquina, así que no sirve el disco: los bytes van al almacén de la finca. Solo el agente (secreto de servicio).
const ARCHIVO = /^\/sandbox\/([0-9a-f]{32})\/([0-9a-f]{64})$/;
const CARPETA = /^\/sandbox\/([0-9a-f]{32})$/;

/** Lee el cuerpo crudo sin pasar de 20 MB (cuenta los bytes mientras llegan). */
async function leerBytes(req: IncomingMessage): Promise<Uint8Array> {
  if (Number(encabezado(req, 'content-length') ?? 0) > MAXIMO_BYTES) throw new ErrorPedido(413, 'El archivo pasa de 20 MB.');
  const partes: Buffer[] = [];
  let total = 0;
  for await (const parte of req) {
    total += (parte as Buffer).length;
    if (total > MAXIMO_BYTES) throw new ErrorPedido(413, 'El archivo pasa de 20 MB.');
    partes.push(parte as Buffer);
  }
  return new Uint8Array(Buffer.concat(partes));
}

/** Rutas de la sandbox del agente. Sin secreto de servicio o sin almacén, no existen. */
export async function atenderSandbox(ruta: string, req: IncomingMessage, res: ServerResponse, o: OpcionesApp): Promise<boolean> {
  if (!o.tareasSecreto || !o.almacen) return false;
  const archivo = ARCHIVO.exec(ruta);
  const carpeta = CARPETA.exec(ruta);
  if (!archivo && !carpeta) return false;
  exigirSecreto(req, o.tareasSecreto);
  const metodo = req.method ?? 'GET';

  if (carpeta) {
    if (metodo !== 'DELETE') return false;
    await o.almacen.borrarCarpeta(rutaSandbox(carpeta[1]));
    responder(res, 204);
    return true;
  }

  const clave = rutaSandbox(archivo![1], archivo![2]);
  if (metodo === 'GET') {
    let bytes: Uint8Array;
    try {
      bytes = await o.almacen.leer(clave);
    } catch (e) {
      if (e instanceof ErrorFinca) throw new ErrorPedido(404, 'No existe ese archivo.');
      throw e;
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store' });
    res.end(Buffer.from(bytes));
    return true;
  }
  if (metodo === 'PUT') {
    const bytes = await leerBytes(req);
    if (!bytes.length) throw new ErrorPedido(400, 'El archivo viene vacío.');
    await o.almacen.guardar(clave, bytes, 'application/octet-stream');
    responder(res, 204);
    return true;
  }
  if (metodo === 'DELETE') {
    await o.almacen.borrar(clave);
    responder(res, 204);
    return true;
  }
  return false;
}
