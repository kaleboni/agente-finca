import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ejecutarResumenSemanal, ejecutarTareasDiarias } from '../dominio/tareas.js';
import { ErrorToken } from '../errores.js';
import { esFecha, hoyCR } from '../fechas.js';
import { encabezado, ErrorPedido, leerJson, responder, type OpcionesApp } from './comun.js';

/** Compara el Bearer con el secreto de tareas sin filtrar por cuánto tarda la comparación. */
function exigirSecreto(req: IncomingMessage, secreto: string): void {
  const dado = /^Bearer\s+(.+)$/i.exec(encabezado(req, 'authorization') ?? '')?.[1]?.trim() ?? '';
  const a = createHash('sha256').update(dado).digest();
  const b = createHash('sha256').update(secreto).digest();
  if (!dado || !timingSafeEqual(a, b)) throw new ErrorToken('Falta o no sirve el secreto de servicio.');
}

/** La fecha del cuerpo (`{ hoy }`, para pruebas o para ponerse al día) o la de hoy en Costa Rica. */
async function fechaDelPedido(req: IncomingMessage, o: OpcionesApp): Promise<string> {
  const { hoy } = (await leerJson(req, true)) as { hoy?: string };
  if (hoy !== undefined && !esFecha(hoy)) throw new ErrorPedido(400, 'La fecha debe ser AAAA-MM-DD.');
  return hoy ?? (o.hoy ?? hoyCR)();
}

/** Rutas de servicio (las llama el agente: tareas programadas y consumo de IA). Sin secreto configurado, no existen. */
export async function atenderServicio(ruta: string, req: IncomingMessage, res: ServerResponse, o: OpcionesApp): Promise<boolean> {
  if (!o.tareasSecreto) return false;
  const metodo = req.method ?? 'GET';

  if (ruta === '/tareas/diarias' && metodo === 'POST') {
    exigirSecreto(req, o.tareasSecreto);
    responder(res, 200, await ejecutarTareasDiarias(o.db, await fechaDelPedido(req, o)));
    return true;
  }
  if (ruta === '/tareas/resumen-semanal' && metodo === 'POST') {
    exigirSecreto(req, o.tareasSecreto);
    responder(res, 200, await ejecutarResumenSemanal(o.db, await fechaDelPedido(req, o)));
    return true;
  }
  return false;
}
