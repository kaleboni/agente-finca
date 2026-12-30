import type { IncomingMessage, ServerResponse } from 'node:http';
import { SignJWT } from 'jose';
import { comoUsuario } from '../db/sesion.js';
import { estadoConsumo } from '../dominio/consumo.js';
import { anotarContinuacion, conversacionesDe, loUltimo, mensajesDe, temasRecientes } from '../dominio/conversaciones.js';
import { ErrorAcceso, ErrorToken } from '../errores.js';
import { hoyCR } from '../fechas.js';
import { ErrorPedido, identidadDePedido, leerJson, responder, usuarioDePedido, type OpcionesApp } from './comun.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rutas que usa la app web (además de /mcp). Devuelve false si la ruta no es de aquí. */
export async function atenderApp(ruta: string, req: IncomingMessage, res: ServerResponse, o: OpcionesApp): Promise<boolean> {
  const metodo = req.method ?? 'GET';

  if (ruta === '/yo' && metodo === 'GET') {
    const { usuarioId } = await usuarioDePedido(req, o.verificar);
    const empresas = await comoUsuario(o.db, { usuarioId, canal: 'app' }, async (tx) => (await tx.query<{ empresaId: string; nombre: string; rol: string }>(
      `select m.empresa_id as "empresaId", e.nombre, m.rol from miembros m join empresas e on e.id = m.empresa_id
        where m.usuario_id = auth.uid() order by e.nombre`)).rows);
    responder(res, 200, { usuarioId, empresas });
    return true;
  }

  if (ruta === '/dev/entrar' && metodo === 'POST') {
    if (!o.devLogin) return false;
    const { email } = (await leerJson(req)) as { email?: string };
    if (!email) throw new ErrorPedido(400, 'Falta el correo.');
    const usuario = await o.db.transaccion(async (tx) => (await tx.query<{ id: string }>(
      `select id from auth.users where lower(email) = lower($1)`, [email.trim()])).rows[0]);
    if (!usuario) throw new ErrorToken('No conozco ese correo.');
    const token = await new SignJWT({ role: 'authenticated', email }).setProtectedHeader({ alg: 'HS256' })
      .setSubject(usuario.id).setAudience('authenticated').setIssuedAt().setExpirationTime('7d')
      .sign(new TextEncoder().encode(o.devLogin.secreto));
    responder(res, 200, { token, usuarioId: usuario.id });
    return true;
  }

  if (ruta === '/perfil' && metodo === 'GET') {
    const yo = await identidadDePedido(req, o);
    const perfil = await comoUsuario(o.db, yo, async (tx) => {
      const e = (await tx.query<{ nombre: string; region: string; canton: string | null; perfil: string }>(
        `select nombre, region, canton, perfil from empresas where id = $1`, [yo.empresaId])).rows[0];
      const conteo = (await tx.query<{ zonas: number; animales: number; insumos: number }>(
        `select (select count(*) from zonas where empresa_id = $1 and activa)::int as zonas,
                (select count(*) from animales where empresa_id = $1 and estado = 'en_finca')::int as animales,
                (select count(*) from insumos where empresa_id = $1)::int as insumos`, [yo.empresaId])).rows[0];
      return { empresaId: yo.empresaId, ...e, rol: yo.rol, zonas: conteo.zonas, animalesEnFinca: conteo.animales, insumos: conteo.insumos,
        ultimo: await loUltimo(tx, yo.empresaId, (o.hoy ?? hoyCR)()) };
    });
    const temas = await o.db.transaccion((tx) => temasRecientes(tx, yo));
    if (temas) perfil.ultimo.push(temas);
    responder(res, 200, perfil);
    return true;
  }

  // Las conversaciones de quien pregunta, en esta finca: se guardan en la base, no en el teléfono.
  if (ruta === '/conversaciones' && metodo === 'GET') {
    const yo = await identidadDePedido(req, o);
    responder(res, 200, { conversaciones: await o.db.transaccion((tx) => conversacionesDe(tx, yo)) });
    return true;
  }

  const conversacion = /^\/conversaciones\/([A-Za-z0-9_-]{1,200})(\/continua)?$/.exec(ruta);
  if (conversacion && !conversacion[2] && metodo === 'GET') {
    const yo = await identidadDePedido(req, o);
    const r = await o.db.transaccion((tx) => mensajesDe(tx, yo, conversacion[1]));
    if (!r) throw new ErrorPedido(404, 'No encontré esa conversación.');
    responder(res, 200, r);
    return true;
  }
  if (conversacion?.[2] && metodo === 'POST') {
    const yo = await identidadDePedido(req, o);
    const { de } = (await leerJson(req)) as { de?: unknown };
    if (typeof de !== 'string' || !de || de.length > 200) throw new ErrorPedido(400, 'Falta la conversación anterior.');
    if (!(await o.db.transaccion((tx) => anotarContinuacion(tx, yo, conversacion[1], de)))) throw new ErrorPedido(404, 'No encontré esa conversación.');
    responder(res, 204);
    return true;
  }

  if (ruta === '/notificaciones' && metodo === 'GET') {
    const yo = await identidadDePedido(req, o);
    const notificaciones = await comoUsuario(o.db, yo, async (tx) => (await tx.query<{ id: string; tipo: string; texto: string; creadoEn: string; leida: boolean }>(
      `select id, tipo, texto, creado_en as "creadoEn", leida_en is not null as leida from notificaciones
        where empresa_id = $1 order by (leida_en is null) desc, creado_en desc limit 50`, [yo.empresaId])).rows);
    responder(res, 200, { notificaciones });
    return true;
  }

  if (ruta === '/consumo/mio' && metodo === 'GET') {
    const yo = await identidadDePedido(req, o);
    if (yo.rol !== 'dueno') throw new ErrorAcceso('Solo el dueño ve el consumo de IA.');
    const estado = await comoUsuario(o.db, yo, (tx) => estadoConsumo(tx, yo.empresaId, (o.hoy ?? hoyCR)().slice(0, 7), true));
    responder(res, 200, estado);
    return true;
  }

  const leida = /^\/notificaciones\/([^/]+)\/leida$/.exec(ruta);
  if (leida && metodo === 'POST') {
    const yo = await identidadDePedido(req, o);
    if (!UUID.test(leida[1])) throw new ErrorPedido(404, 'No encontré esa notificación.');
    const cambiadas = await comoUsuario(o.db, yo, async (tx) => (await tx.query(
      `update notificaciones set leida_en = coalesce(leida_en, now()) where id = $1 and empresa_id = $2 returning id`,
      [leida[1], yo.empresaId])).rows.length);
    if (!cambiadas) throw new ErrorPedido(404, 'No encontré esa notificación.');
    responder(res, 204);
    return true;
  }

  return false;
}
