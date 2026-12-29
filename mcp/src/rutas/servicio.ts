import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Uso } from '../calculos/consumo.js';
import { guardarMensaje, mensajesDe, textoParaSeguir, type RolMensaje } from '../dominio/conversaciones.js';
import { estadoConsumo, registrarConsumo, resumenConsumo } from '../dominio/consumo.js';
import { ejecutarNdvi, ejecutarPreciosSubasta, ejecutarResumenSemanal, ejecutarTareasDiarias } from '../dominio/tareas.js';
import { ErrorToken } from '../errores.js';
import { esFecha, hoyCR } from '../fechas.js';
import { encabezado, ErrorPedido, leerJson, responder, type OpcionesApp } from './comun.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const entero = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : 0);

/** Compara el Bearer con el secreto de tareas sin filtrar por cuánto tarda la comparación. */
export function exigirSecreto(req: IncomingMessage, secreto: string): void {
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

  if (ruta === '/tareas/precios-subasta' && metodo === 'POST') {
    exigirSecreto(req, o.tareasSecreto);
    responder(res, 200, await ejecutarPreciosSubasta(o.db, await fechaDelPedido(req, o), { pedir: o.pedirPagina }));
    return true;
  }

  if (ruta === '/tareas/ndvi' && metodo === 'POST') {
    exigirSecreto(req, o.tareasSecreto);
    responder(res, 200, await ejecutarNdvi(o.db, await fechaDelPedido(req, o), { satelite: o.satelite }));
    return true;
  }

  if (ruta === '/consumo' && metodo === 'POST') {
    exigirSecreto(req, o.tareasSecreto);
    const b = (await leerJson(req)) as Partial<{ empresaId: string; usuarioId: string; sesionId: string; modelo: string; uso: Partial<Uso>; clave: string }>;
    if (!b.empresaId || !UUID.test(b.empresaId) || !b.modelo || !b.clave || !b.uso) throw new ErrorPedido(400, 'Faltan datos del consumo.');
    const uso: Uso = {
      inputTokens: entero(b.uso.inputTokens), outputTokens: entero(b.uso.outputTokens),
      cacheReadTokens: entero(b.uso.cacheReadTokens), cacheWriteTokens: entero(b.uso.cacheWriteTokens),
    };
    const usuarioId = b.usuarioId && UUID.test(b.usuarioId) ? b.usuarioId : null;
    const r = await registrarConsumo(o.db, { empresaId: b.empresaId, usuarioId, sesionId: b.sesionId ?? null, modelo: b.modelo, uso, clave: b.clave.slice(0, 300) },
      (o.hoy ?? hoyCR)().slice(0, 7));
    responder(res, 200, { nuevo: r.nuevo, ...r.estado });
    return true;
  }

  if (ruta === '/consumo/estado' && metodo === 'GET') {
    exigirSecreto(req, o.tareasSecreto);
    const empresa = new URL(req.url ?? '/', 'http://localhost').searchParams.get('empresa') ?? '';
    if (!UUID.test(empresa)) throw new ErrorPedido(400, 'Falta la finca.');
    responder(res, 200, await o.db.transaccion((tx) => estadoConsumo(tx, empresa, (o.hoy ?? hoyCR)().slice(0, 7), false)));
    return true;
  }

  if (ruta === '/sesiones' && metodo === 'POST') {
    exigirSecreto(req, o.tareasSecreto);
    const b = (await leerJson(req)) as Partial<{ sesionId: string; empresaId: string; usuarioId: string }>;
    if (typeof b.sesionId !== 'string' || !b.sesionId || b.sesionId.length > 200 || !UUID.test(b.empresaId ?? '') || !UUID.test(b.usuarioId ?? '')) {
      throw new ErrorPedido(400, 'Faltan datos de la conversación.');
    }
    responder(res, 200, await o.db.transaccion(async (tx) => {
      await tx.query(
        `insert into sesiones_agente (sesion_id, empresa_id, usuario_id) values ($1, $2, $3) on conflict (sesion_id) do nothing`,
        [b.sesionId, b.empresaId, b.usuarioId]);
      return (await tx.query<{ sesionId: string; empresaId: string; usuarioId: string }>(
        `select sesion_id as "sesionId", empresa_id as "empresaId", usuario_id as "usuarioId" from sesiones_agente where sesion_id = $1`,
        [b.sesionId])).rows[0];
    }));
    return true;
  }

  // Cada mensaje de una conversación, en el momento: cuando la conversación se cierra, eve borra su texto.
  if (ruta === '/sesiones/mensajes' && metodo === 'POST') {
    exigirSecreto(req, o.tareasSecreto);
    const b = (await leerJson(req)) as Partial<{ sesionId: string; clave: string; rol: RolMensaje; texto: string }>;
    if (typeof b.sesionId !== 'string' || !b.sesionId || typeof b.clave !== 'string' || !b.clave || typeof b.texto !== 'string'
      || !['persona', 'agente', 'registro'].includes(b.rol ?? '')) throw new ErrorPedido(400, 'Faltan datos del mensaje.');
    const m = { sesionId: b.sesionId, clave: b.clave, rol: b.rol!, texto: b.texto };
    if (!(await o.db.transaccion((tx) => guardarMensaje(tx, m)))) throw new ErrorPedido(404, 'No existe esa conversación.');
    responder(res, 204);
    return true;
  }

  // Lo que se habló en una conversación que se cerró, para seguirla en otra: solo si es de esa persona en esa finca.
  if (ruta === '/sesiones/para-seguir' && metodo === 'POST') {
    exigirSecreto(req, o.tareasSecreto);
    const b = (await leerJson(req)) as Partial<{ sesionId: string; empresaId: string; usuarioId: string }>;
    if (typeof b.sesionId !== 'string' || !b.sesionId || b.sesionId.length > 200 || !UUID.test(b.empresaId ?? '') || !UUID.test(b.usuarioId ?? '')) {
      throw new ErrorPedido(400, 'Faltan datos de la conversación.');
    }
    const r = await o.db.transaccion((tx) => mensajesDe(tx, { empresaId: b.empresaId!, usuarioId: b.usuarioId! }, b.sesionId!));
    if (!r) throw new ErrorPedido(404, 'No existe esa conversación.');
    responder(res, 200, { texto: textoParaSeguir([...r.anteriores, ...r.mensajes]) });
    return true;
  }

  const sesion = /^\/sesiones\/([^/]{1,200})$/.exec(ruta);
  if (sesion && metodo === 'GET') {
    exigirSecreto(req, o.tareasSecreto);
    const fila = await o.db.transaccion(async (tx) => (await tx.query<{ sesionId: string; empresaId: string; usuarioId: string }>(
      `select sesion_id as "sesionId", empresa_id as "empresaId", usuario_id as "usuarioId" from sesiones_agente where sesion_id = $1`,
      [decodeURIComponent(sesion[1])])).rows[0]);
    if (!fila) throw new ErrorPedido(404, 'No existe esa conversación.');
    responder(res, 200, fila);
    return true;
  }

  if (ruta === '/consumo/resumen' && metodo === 'GET') {
    exigirSecreto(req, o.tareasSecreto);
    const mes = new URL(req.url ?? '/', 'http://localhost').searchParams.get('mes') ?? (o.hoy ?? hoyCR)().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mes)) throw new ErrorPedido(400, 'El mes debe ser AAAA-MM.');
    responder(res, 200, { mes, empresas: await resumenConsumo(o.db, mes) });
    return true;
  }
  return false;
}
