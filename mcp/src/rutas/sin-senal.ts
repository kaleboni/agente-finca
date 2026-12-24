import type { IncomingMessage, ServerResponse } from 'node:http';
import { puede } from '../auth/permisos.js';
import { ubicacionActual } from '../calculos/ganado.js';
import { comoUsuario } from '../db/sesion.js';
import { cargarMovimientos } from '../dominio/cargar.js';
import { cargarMedicamentos } from '../dominio/retiro.js';
import { hoyCR } from '../fechas.js';
import { mensajeError } from '../herramientas/comun.js';
import { crearServidor, type Registrable } from '../servidor.js';
import type { Identidad } from '../tipos.js';
import { ErrorPedido, identidadDePedido, leerJson, responder, type OpcionesApp } from './comun.js';

/**
 * Lo que se anota en el campo sin señal y el teléfono manda al volver. Cada tipo corre la misma herramienta que el chat:
 * mismas reglas, mismos mensajes y mismos permisos (el peón y el contador no la tienen).
 */
export const HERRAMIENTA_DE = {
  tratamiento: 'registrar_tratamiento',
  movimiento: 'mover_animales',
  muerte: 'registrar_muerte',
  nota: 'anotar_nota',
  comedero: 'anotar_lectura_comedero',
} as const;
export type TipoSinSenal = keyof typeof HERRAMIENTA_DE;
const TIPOS = Object.keys(HERRAMIENTA_DE) as TipoSinSenal[];

/** Cuánto puede adelantarse el reloj del teléfono antes de que la hora cuente como futura. */
const TOLERANCIA_RELOJ_MS = 10 * 60_000;

interface Pedido { clave: string; tipo: TipoSinSenal; ocurridoEn: string; datos: Record<string, unknown> }

/** El día en Costa Rica de un instante: lo que se anotó a las 11 p. m. del 18 es del 18, aunque en UTC ya sea el 19. */
const diaCR = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(d);

function validar(c: unknown): Pedido {
  const p = c as Partial<Pedido>;
  const cuando = typeof p?.ocurridoEn === 'string' && /T\d{2}:\d{2}/.test(p.ocurridoEn) ? new Date(p.ocurridoEn) : null;
  const bien = typeof p?.clave === 'string' && p.clave.trim().length > 0 && p.clave.length <= 100
    && typeof p.tipo === 'string' && (TIPOS as string[]).includes(p.tipo)
    && cuando !== null && !Number.isNaN(cuando.getTime())
    && typeof p.datos === 'object' && p.datos !== null && !Array.isArray(p.datos);
  if (!bien) throw new ErrorPedido(400, 'No se guardó: el registro viene incompleto (clave, tipo, fecha y hora, y los datos).');
  if (cuando!.getTime() > Date.now() + TOLERANCIA_RELOJ_MS) throw new ErrorPedido(400, 'No se guardó: la hora en que pasó es futura. Revise la hora del teléfono.');
  const fecha = (p.datos as { fecha?: unknown }).fecha;
  if (fecha !== undefined && fecha !== diaCR(cuando!)) throw new ErrorPedido(400, 'No se guardó: la fecha no coincide con el día de la hora en que pasó.');
  return { clave: p.clave!.trim(), tipo: p.tipo as TipoSinSenal, ocurridoEn: cuando!.toISOString(), datos: p.datos as Record<string, unknown> };
}

/** La herramienta del chat para ese tipo, tal como la recibiría esta persona; null si su puesto no la tiene. */
function herramientaPara(o: OpcionesApp, identidad: Identidad, tipo: TipoSinSenal): Registrable | null {
  const recolector = new Map<string, Registrable>();
  crearServidor({ db: o.db, identidad, hoy: o.hoy ?? hoyCR, almacen: o.almacen, recolector });
  return recolector.get(HERRAMIENTA_DE[tipo]) ?? null;
}

const anotaEnCampo = (q: Identidad) => TIPOS.some((t) => puede(q.rol, HERRAMIENTA_DE[t]));

/** Rutas de lo anotado sin señal. Devuelve false si la ruta no es de aquí. */
export async function atenderSinSenal(ruta: string, req: IncomingMessage, res: ServerResponse, o: OpcionesApp): Promise<boolean> {
  if (!ruta.startsWith('/sin-senal/')) return false;
  const metodo = req.method ?? 'GET';
  const quien = await identidadDePedido(req, o);
  if (!anotaEnCampo(quien)) throw new ErrorPedido(403, 'Su puesto no anota en el campo.');
  const hoy = (o.hoy ?? hoyCR)();

  // Lo que el teléfono guarda para llenar los formularios sin señal: zonas, medicamentos con su retiro y aretes en finca.
  if (ruta === '/sin-senal/datos' && metodo === 'GET') {
    const datos = await comoUsuario(o.db, quien, async (tx) => {
      // El tipo dice cuáles son del estabulado (la lectura de comedero es solo para esas).
      const zonas = (await tx.query<{ id: string; nombre: string; tipo: string }>(
        `select id, nombre, tipo from zonas where empresa_id = $1 and activa order by nombre`, [quien.empresaId])).rows;
      const medicamentos = [...(await cargarMedicamentos(tx, quien.empresaId)).values()].map((m) => ({ nombre: m.nombre, retiroDias: m.retiroDias }));
      const donde = ubicacionActual(await cargarMovimientos(tx, quien.empresaId), hoy);
      const animales = (await tx.query<{ id: string; arete: string; tipo: string }>(
        `select id, arete, tipo from animales where empresa_id = $1 and estado = 'en_finca' and arete <> '' order by arete`, [quien.empresaId])).rows
        .map((a) => ({ arete: a.arete, tipo: a.tipo, zonaId: donde.get(a.id) ?? null }));
      return { zonas, medicamentos, animales, bajada: new Date().toISOString() };
    });
    responder(res, 200, datos);
    return true;
  }

  if (ruta === '/sin-senal/registro' && metodo === 'POST') {
    const p = validar(await leerJson(req));
    // Todo lo que esta ruta guarda queda con el canal sin_senal: en cada registro, en la auditoría y en el historial.
    const identidad: Identidad = { ...quien, canal: 'sin_senal' };
    const herramienta = herramientaPara(o, identidad, p.tipo);
    if (!herramienta) throw new ErrorPedido(403, 'Su puesto no anota eso.');
    const args = herramienta.esquema.safeParse(p.datos);
    if (!args.success) {
      const campo = args.error.issues[0]?.path.join('.') || 'datos';
      throw new ErrorPedido(400, `No se guardó: el registro viene incompleto o con un dato que no sirve (${campo}).`);
    }
    const guardar = () => comoUsuario(o.db, identidad, async (tx) => {
      await tx.query(`select set_config('app.hoy', $1, true), set_config('app.ocurrido_en', $2, true)`, [hoy, p.ocurridoEn]);
      const previo = (await tx.query<{ tipo: string; resultado: { texto: string; datos: Record<string, unknown> } }>(
        `select tipo, resultado from registros_sin_senal where empresa_id = $1 and clave = $2`, [quien.empresaId, p.clave])).rows[0];
      if (previo) {
        if (previo.tipo !== p.tipo) throw new ErrorPedido(409, 'Esa clave ya se usó para otro registro.');
        return { ...previo.resultado, repetido: true };
      }
      const r = await herramienta.correr(args.data, tx);
      await tx.query(
        `insert into registros_sin_senal (empresa_id, clave, tipo, ocurrido_en, resultado) values ($1, $2, $3, $4, $5)`,
        [quien.empresaId, p.clave, p.tipo, p.ocurridoEn, JSON.stringify({ texto: r.texto, datos: r.datos })]);
      return { ...r, repetido: false };
    });
    let r;
    try {
      r = await guardar();
    } catch (e) {
      if (e instanceof ErrorPedido) throw e;
      // Dos envíos del mismo registro a la vez: el segundo choca con la clave y devuelve lo que guardó el primero.
      if ((e as { code?: string }).code === '23505' && /registros_sin_senal/.test((e as Error).message ?? '')) r = await guardar();
      else if ((e as { code?: string }).code === '42501') throw new ErrorPedido(403, 'No tiene permiso para eso.');
      else if ((e as { code?: string }).code === '42P01') {
        // El servidor todavía no tiene la tabla (la migración no se ha aplicado). Con un 500 el teléfono pararía y todo lo
        // anotado después se quedaría esperando; con un rechazo este queda en «rechazados» y lo demás se sigue mandando.
        throw new ErrorPedido(400, 'No se guardó: el servidor todavía no tiene lista esta parte (falta actualizar la base de datos). '
          + 'Déjelo aquí y mándelo otra vez con Corregir cuando ya esté; lo demás se sigue mandando.');
      } else {
        // Reglas de la finca (animal que ya se movió, que murió, arete que no existe…): el teléfono lo deja en «rechazados».
        const m = mensajeError(e);
        if (m) throw new ErrorPedido(400, m);
        throw e;
      }
    }
    responder(res, r.repetido ? 200 : 201, { texto: r.texto, datos: r.datos, repetido: r.repetido });
    return true;
  }
  return false;
}
