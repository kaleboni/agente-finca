import type { IncomingMessage, ServerResponse } from 'node:http';
import { comoUsuario } from '../db/sesion.js';
import { reconocerArchivo } from '../documentos/tipos-archivo.js';
import {
  borrarDocumento, detalleDocumento, documentoVisible, enviarDocumento, guardarDocumento, listarDocumentos, miembrosParaEnviar,
  TIPOS_SUBIDA, type Pestana,
} from '../dominio/documentos.js';
import { ErrorAcceso, ErrorFinca } from '../errores.js';
import { encabezado, ErrorPedido, identidadDePedido, leerJson, responder, type OpcionesApp } from './comun.js';

export const MAXIMO_BYTES = 20 * 1024 * 1024;
const PESTANAS: Pestana[] = ['documentos', 'fotos', 'generados', 'recibidos'];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const noExiste = () => new ErrorPedido(404, 'No existe ese documento.');

/** Lee el cuerpo multipart sin pasar de 20 MB (cuenta los bytes mientras llegan, no confía en Content-Length). */
async function leerFormulario(req: IncomingMessage): Promise<FormData> {
  const largo = Number(encabezado(req, 'content-length') ?? 0);
  if (largo > MAXIMO_BYTES + 64 * 1024) throw new ErrorPedido(413, 'El archivo pasa de 20 MB.');
  let total = 0;
  const cuerpo = new ReadableStream<Uint8Array>({
    async start(c) {
      try {
        for await (const parte of req) {
          total += (parte as Buffer).length;
          if (total > MAXIMO_BYTES + 64 * 1024) {
            c.error(new ErrorPedido(413, 'El archivo pasa de 20 MB.'));
            req.destroy();
            return;
          }
          c.enqueue(new Uint8Array(parte as Buffer));
        }
        c.close();
      } catch (e) {
        c.error(e);
      }
    },
  });
  const tipo = encabezado(req, 'content-type') ?? '';
  if (!tipo.startsWith('multipart/form-data')) throw new ErrorPedido(400, 'Mande el archivo como formulario (multipart/form-data).');
  try {
    return await new Request('http://localhost/documentos', { method: 'POST', headers: { 'content-type': tipo }, body: cuerpo, duplex: 'half' } as RequestInit).formData();
  } catch (e) {
    if (e instanceof ErrorPedido) throw e;
    if ((e as { cause?: unknown }).cause instanceof ErrorPedido) throw (e as { cause: ErrorPedido }).cause;
    if (total > MAXIMO_BYTES) throw new ErrorPedido(413, 'El archivo pasa de 20 MB.');
    throw new ErrorPedido(400, 'No se pudo leer el archivo.');
  }
}

function enviarBytes(res: ServerResponse, bytes: Uint8Array, mime: string, nombre: string): void {
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': String(bytes.length),
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`,
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(Buffer.from(bytes));
}

/** Rutas de documentos de la app. Devuelve false si la ruta no es de aquí. */
export async function atenderDocumentos(ruta: string, req: IncomingMessage, res: ServerResponse, o: OpcionesApp): Promise<boolean> {
  const metodo = req.method ?? 'GET';
  const conId = /^\/documentos\/([^/]+)(\/archivo|\/miniatura|\/enviar)?$/.exec(ruta);
  if (ruta !== '/documentos' && ruta !== '/miembros' && !conId) return false;
  const quien = await identidadDePedido(req, o);
  const almacen = o.almacen;
  if (!almacen && ruta !== '/miembros') throw new ErrorPedido(503, 'No hay dónde guardar archivos en este servidor.');

  if (ruta === '/miembros' && metodo === 'GET') {
    responder(res, 200, { miembros: await comoUsuario(o.db, quien, (tx) => miembrosParaEnviar(tx, quien)) });
    return true;
  }

  if (ruta === '/documentos' && metodo === 'POST') {
    const fd = await leerFormulario(req);
    const archivo = fd.get('archivo');
    if (!(archivo instanceof Blob)) throw new ErrorPedido(400, 'Falta el archivo.');
    const bytes = new Uint8Array(await archivo.arrayBuffer());
    if (bytes.length > MAXIMO_BYTES) throw new ErrorPedido(413, 'El archivo pasa de 20 MB.');
    const tipoArchivo = reconocerArchivo(bytes);
    if (!tipoArchivo) throw new ErrorPedido(415, 'Solo se aceptan fotos (JPG, PNG, WebP) y PDF.');
    const mini = fd.get('miniatura');
    const miniatura = mini instanceof Blob ? new Uint8Array(await mini.arrayBuffer()) : undefined;
    if (miniatura && (miniatura.length > 512 * 1024 || reconocerArchivo(miniatura)?.mime !== 'image/jpeg')) {
      throw new ErrorPedido(415, 'La miniatura debe ser un JPG pequeño.');
    }
    const pedido = String(fd.get('tipo') ?? '');
    const esImagen = tipoArchivo.mime.startsWith('image/');
    const tipo = (TIPOS_SUBIDA as readonly string[]).includes(pedido) ? pedido : esImagen ? 'foto' : 'otro';
    // La extensión la pone el servidor según el tipo detectado: un PDF llamado "factura.hta" no se abre como programa en la PC de nadie.
    const original = (archivo instanceof File && archivo.name ? archivo.name : 'documento').replace(/[\\/\r\n]/g, '_');
    const base = original.replace(/\.[^.]*$/, '').slice(0, 190) || 'documento';
    const nombre = `${base}.${tipoArchivo.extension}`;
    const d = await comoUsuario(o.db, quien, (tx) => guardarDocumento(tx, almacen!, {
      empresaId: quien.empresaId, origen: 'subido', tipo, nombre, bytes, mime: tipoArchivo.mime, miniatura, dinero: false,
      conversacion: encabezado(req, 'x-conversacion') ?? null,
      // Qué es la foto, por ejemplo la de una muerte anotada sin señal: se ve en el catálogo y se puede buscar.
      nota: typeof fd.get('nota') === 'string' ? String(fd.get('nota')) : null,
    }));
    responder(res, 201, d);
    return true;
  }

  if (ruta === '/documentos' && metodo === 'GET') {
    const q = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const pestana = q.get('pestana') as Pestana | null;
    const desde = q.get('desde') ?? undefined;
    const hasta = q.get('hasta') ?? undefined;
    if ((desde && !FECHA.test(desde)) || (hasta && !FECHA.test(hasta))) throw new ErrorPedido(400, 'Las fechas van como AAAA-MM-DD.');
    const documentos = await comoUsuario(o.db, quien, (tx) => listarDocumentos(tx, quien.empresaId, {
      pestana: pestana && PESTANAS.includes(pestana) ? pestana : undefined,
      tipo: q.get('tipo') ?? undefined, desde, hasta, texto: q.get('texto')?.slice(0, 100) ?? undefined,
    }));
    responder(res, 200, { documentos });
    return true;
  }

  if (!conId) return false;
  const id = decodeURIComponent(conId[1]);
  const accion = conId[2];

  if (!accion && metodo === 'GET') {
    const d = await comoUsuario(o.db, quien, (tx) => detalleDocumento(tx, quien, id));
    if (!d) throw noExiste();
    responder(res, 200, d);
    return true;
  }

  if ((accion === '/archivo' || accion === '/miniatura') && metodo === 'GET') {
    const d = await comoUsuario(o.db, quien, (tx) => documentoVisible(tx, quien.empresaId, id));
    const ruta2 = accion === '/archivo' ? d?.ruta : d?.rutaMiniatura;
    if (!d || !ruta2) throw noExiste();
    try {
      enviarBytes(res, await almacen!.leer(ruta2), accion === '/archivo' ? d.mime : 'image/jpeg', d.nombre);
    } catch (e) {
      if (e instanceof ErrorFinca) throw noExiste();
      throw e;
    }
    return true;
  }

  if (accion === '/enviar' && metodo === 'POST') {
    const { usuarioId } = (await leerJson(req)) as { usuarioId?: string };
    if (!usuarioId || !/^[0-9a-f-]{36}$/i.test(usuarioId)) throw new ErrorPedido(400, 'Falta a quién mandarlo.');
    try {
      const r = await comoUsuario(o.db, quien, (tx) => enviarDocumento(tx, quien, id, usuarioId));
      if (r === 'no_existe') throw noExiste();
    } catch (e) {
      if (e instanceof ErrorFinca) throw new ErrorAcceso(e.message);
      throw e;
    }
    responder(res, 204);
    return true;
  }

  if (!accion && metodo === 'DELETE') {
    const r = await comoUsuario(o.db, quien, (tx) => borrarDocumento(tx, quien, id));
    if (r === 'no_existe') throw noExiste();
    if (r === 'sin_permiso') throw new ErrorAcceso('No puede borrar ese documento (está vinculado a un registro o no es suyo).');
    for (const rutaArchivo of r.rutas) await almacen!.borrar(rutaArchivo).catch(() => undefined);
    responder(res, 204);
    return true;
  }
  return false;
}
