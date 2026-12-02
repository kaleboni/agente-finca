import { normalizarArete } from '../herramientas/comun.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { puede } from '../auth/permisos.js';
import { ubicacionActual } from '../calculos/ganado.js';
import { comoUsuario } from '../db/sesion.js';
import { cargarMovimientos } from '../dominio/cargar.js';
import { pesaPorClave, registrarPesa } from '../dominio/pesa.js';
import { ErrorFinca } from '../errores.js';
import { hoyCR } from '../fechas.js';
import type { Tx } from '../tipos.js';
import { ErrorPedido, identidadDePedido, leerJson, responder, type OpcionesApp } from './comun.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const noExiste = () => new ErrorPedido(404, 'No existe esa zona.');

interface PedidoPesa { clave: string; zonaId: string; fecha: string; lineas: { arete: string; pesoKg: number }[] }

function validar(c: unknown): PedidoPesa {
  const p = c as Partial<PedidoPesa>;
  const bien = typeof p?.clave === 'string' && p.clave.trim().length > 0 && p.clave.length <= 100
    && typeof p.zonaId === 'string' && p.zonaId.length > 0
    && typeof p.fecha === 'string' && FECHA.test(p.fecha) && !Number.isNaN(Date.parse(p.fecha))
    && Array.isArray(p.lineas) && p.lineas.length > 0 && p.lineas.length <= 2000
    && p.lineas.every((l) => typeof l?.arete === 'string' && l.arete.trim().length > 0
      && typeof l.pesoKg === 'number' && Number.isFinite(l.pesoKg) && l.pesoKg > 0 && l.pesoKg < 3000);
  if (!bien) throw new ErrorPedido(400, 'La pesa viene incompleta: clave, zona, fecha (AAAA-MM-DD) y al menos un arete con su peso.');
  return { ...(p as PedidoPesa), clave: p.clave!.trim() };
}

async function zonaDe(tx: Tx, empresaId: string, id: string): Promise<{ id: string; nombre: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw noExiste();
  const z = (await tx.query<{ id: string; nombre: string }>(`select id, nombre from zonas where empresa_id = $1 and id = $2`, [empresaId, id])).rows[0];
  if (!z) throw noExiste();
  return z;
}

/** Ids de los animales que están en la zona a esa fecha. */
async function enZona(tx: Tx, empresaId: string, zonaId: string, fecha: string): Promise<Set<string>> {
  return new Set([...ubicacionActual(await cargarMovimientos(tx, empresaId), fecha)].filter(([, z]) => z === zonaId).map(([a]) => a));
}

/** Rutas del modo manga: pesar sin pasar por el modelo. Devuelve false si la ruta no es de aquí. */
export async function atenderManga(ruta: string, req: IncomingMessage, res: ServerResponse, o: OpcionesApp): Promise<boolean> {
  if (!ruta.startsWith('/manga/')) return false;
  const metodo = req.method ?? 'GET';
  const quien = await identidadDePedido(req, o);
  // Pesa quien registra pesas en el chat (dueño, administrador, peón); el contador no.
  if (!puede(quien.rol, 'registrar_pesa')) throw new ErrorPedido(403, 'Su puesto no registra pesas.');
  const empresaId = quien.empresaId;
  const hoy = (o.hoy ?? hoyCR)();

  if (ruta === '/manga/zonas' && metodo === 'GET') {
    const zonas = await comoUsuario(o.db, quien, async (tx) => {
      const cuenta = new Map<string, number>();
      for (const [, z] of ubicacionActual(await cargarMovimientos(tx, empresaId), hoy)) if (z) cuenta.set(z, (cuenta.get(z) ?? 0) + 1);
      const filas = (await tx.query<{ id: string; nombre: string }>(`select id, nombre from zonas where empresa_id = $1 order by nombre`, [empresaId])).rows;
      return filas.filter((z) => cuenta.has(z.id)).map((z) => ({ id: z.id, nombre: z.nombre, cabezas: cuenta.get(z.id)! }));
    });
    responder(res, 200, { zonas });
    return true;
  }

  const conZona = /^\/manga\/zona\/([^/]+)$/.exec(ruta);
  if (conZona && metodo === 'GET') {
    const r = await comoUsuario(o.db, quien, async (tx) => {
      const zona = await zonaDe(tx, empresaId, conZona[1]);
      const ids = [...await enZona(tx, empresaId, zona.id, hoy)];
      const animales = (await tx.query<{ id: string; arete: string; tipo: string; ultimo_peso: number; ultima_fecha: string }>(
        `select a.id, a.arete, a.tipo,
                coalesce(u.peso_kg, a.peso_ingreso_kg) as ultimo_peso, coalesce(u.fecha, a.fecha_ingreso) as ultima_fecha
           from animales a
           left join lateral (
             select p.fecha, pl.peso_kg from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
              where pl.animal_id = a.id order by p.fecha desc, p.creado_en desc limit 1) u on true
          where a.empresa_id = $1 and a.id = any($2) and a.estado = 'en_finca'
          order by a.arete`, [empresaId, ids])).rows;
      return {
        zona,
        animales: animales.map((a) => ({ id: a.id, arete: a.arete, tipo: a.tipo, ultimoPesoKg: Number(a.ultimo_peso), ultimaFecha: a.ultima_fecha })),
      };
    });
    responder(res, 200, r);
    return true;
  }

  if (ruta === '/manga/pesa' && metodo === 'POST') {
    const p = validar(await leerJson(req));
    const pesar = () => comoUsuario(o.db, quien, async (tx) => {
      const zona = await zonaDe(tx, empresaId, p.zonaId);
      const previa = await pesaPorClave(tx, empresaId, p.clave);
      if (previa) return { zona, pesa: { ...previa, repetida: true } };
      // En la manga se pesa lo que está en la zona: un arete de otra zona casi siempre es un error de tecleo.
      const aqui = await enZona(tx, empresaId, zona.id, p.fecha);
      const aretes = new Map((await tx.query<{ id: string; arete: string }>(
        `select id, arete from animales where empresa_id = $1 and id = any($2)`, [empresaId, [...aqui]])).rows.map((a) => [normalizarArete(a.arete), a.id]));
      const desconocidos = p.lineas.map((l) => l.arete.trim()).filter((a) => !aretes.has(normalizarArete(a)));
      if (desconocidos.length) throw Object.assign(new ErrorPedido(400, `No se guardó la pesa: ${desconocidos.join(', ')} no están en ${zona.nombre}.`), { desconocidos });
      const pesa = await registrarPesa(tx, empresaId, { fecha: p.fecha, zonaId: zona.id, clave: p.clave, nota: 'Manga', pesos: p.lineas });
      return { zona, pesa };
    });
    let r;
    try {
      r = await pesar();
    } catch (e) {
      // Dos envíos de la misma pesa a la vez: el segundo choca con la clave única y devuelve la del primero.
      if ((e as { code?: string }).code === '23505') r = await pesar();
      else if (e instanceof ErrorFinca) throw new ErrorPedido(400, e.message);
      else if (e instanceof ErrorPedido && (e as ErrorPedido & { desconocidos?: string[] }).desconocidos) {
        responder(res, 400, { error: e.message, desconocidos: (e as ErrorPedido & { desconocidos: string[] }).desconocidos });
        return true;
      } else throw e;
    }
    const { pesa, zona } = r;
    responder(res, pesa.repetida ? 200 : 201, {
      pesajeId: pesa.pesajeId, zona: zona.nombre, fecha: pesa.fecha, animales: pesa.pesos.length, promedioKg: pesa.promedioKg,
      promedioGananciaDia: promedioKgDia(pesa.pesos), pesos: pesa.pesos, repetida: pesa.repetida,
    });
    return true;
  }
  return false;
}

function promedioKgDia(pesos: { kgDia: number | null }[]): number | null {
  const con = pesos.filter((p) => p.kgDia !== null) as { kgDia: number }[];
  return con.length ? Math.round((con.reduce((s, p) => s + p.kgDia, 0) / con.length) * 100) / 100 : null;
}
