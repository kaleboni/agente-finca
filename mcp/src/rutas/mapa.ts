import type { IncomingMessage, ServerResponse } from 'node:http';
import { dibujaZonas } from '../auth/permisos.js';
import { comoUsuario } from '../db/sesion.js';
import { agrandar, areaHa, cajaDe, medidasM, revisarPoligono, type Caja, type Poligono } from '../calculos/geometria.js';
import { explicarEpoca } from '../calculos/ganado.js';
import { DIAS_PROMEDIO, nivelVerde, verdeDeZona } from '../calculos/ndvi.js';
import { sumarDias } from '../calculos/retiro.js';
import { lecturasDe } from '../dominio/ndvi.js';
import { hoyCR } from '../fechas.js';
import { regionDe } from '../herramientas/ganado.js';
import { fotoDeFondo, elegirFondo, FONDO_MAXIMO } from '../satelite/fondo.js';
import { SATELITE_EARTH_SEARCH } from '../satelite/sentinel.js';
import { ErrorPedido, identidadDePedido, leerJson, responder, type OpcionesApp } from './comun.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Lado de la foto de fondo cuando todavía no hay nada dibujado (alrededor de la finca o de donde está la persona). */
const LADO_SIN_DIBUJO_M = 3000;
/** Costa Rica, para el centro que manda el teléfono. */
const CR: Caja = [-87.6, 5.0, -82.3, 11.5];
/** Unas pocas fotos de fondo ya armadas (la misma finca la abre varias veces seguidas). */
const fotos = new Map<string, Buffer>();

const centroDe = (c: Caja): [number, number] => [(c[0] + c[2]) / 2, (c[1] + c[3]) / 2];
function cajaAlrededor(centro: [number, number], ladoM: number): Caja {
  return agrandar([centro[0], centro[1], centro[0], centro[1]], ladoM / 2);
}

/** La caja de la foto de fondo: lo dibujado con un margen (entre 2 y 8 km por lado), o 3 km alrededor del centro. */
export function cajaDeFondo(dibujos: Poligono[], centro: [number, number] | null): Caja | null {
  if (!dibujos.length) return centro ? cajaAlrededor(centro, LADO_SIN_DIBUJO_M) : null;
  const caja = agrandar(cajaDe(dibujos), 400);
  const { ancho, alto } = medidasM(caja);
  const maximo = FONDO_MAXIMO * 10 - 100;
  if (ancho > maximo || alto > maximo) return cajaAlrededor(centroDe(caja), maximo);
  if (ancho < 2000 || alto < 2000) return cajaAlrededor(centroDe(caja), Math.max(2000, ancho, alto));
  return caja;
}

/** La ubicación del teléfono va en el cuerpo (POST), no en la dirección: así no queda en los registros del servidor. */
function puntoDe(b: { lat?: unknown; lon?: unknown }): [number, number] | null {
  if (b.lat === undefined && b.lon === undefined) return null;
  const p: [number, number] = [typeof b.lon === 'number' ? b.lon : NaN, typeof b.lat === 'number' ? b.lat : NaN];
  if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || p[0] < CR[0] || p[0] > CR[2] || p[1] < CR[1] || p[1] > CR[3]) {
    throw new ErrorPedido(400, 'Esa ubicación no queda en Costa Rica.');
  }
  return p;
}

/** Rutas del mapa de potreros en la app. */
export async function atenderMapa(ruta: string, req: IncomingMessage, res: ServerResponse, o: OpcionesApp): Promise<boolean> {
  const metodo = req.method ?? 'GET';

  // Las zonas con su dibujo y su índice verde, para pintar el mapa.
  if (ruta === '/mapa' && metodo === 'GET') {
    const yo = await identidadDePedido(req, o);
    const hoy = (o.hoy ?? hoyCR)();
    const mapa = await comoUsuario(o.db, yo, async (tx) => {
      const zonas = (await tx.query<{ id: string; nombre: string; tipo: string; geometria: Poligono | null }>(
        `select id, nombre, tipo, geometria from zonas where empresa_id = $1 and activa order by nombre`, [yo.empresaId])).rows;
      const finca = (await tx.query<{ lat: number | null; lon: number | null }>(`select lat, lon from empresas where id = $1`, [yo.empresaId])).rows[0];
      const lecturas = await lecturasDe(tx, yo.empresaId, sumarDias(hoy, -(DIAS_PROMEDIO + 20)), hoy);
      const ep = explicarEpoca(await regionDe(tx, yo.empresaId), hoy);
      const dibujos = zonas.map((z) => z.geometria).filter((g): g is Poligono => g !== null);
      const ubicacion: [number, number] | null = finca.lat !== null && finca.lon !== null ? [Number(finca.lon), Number(finca.lat)] : null;
      return {
        zonas: zonas.map((z) => {
          const verde = lecturas.has(z.id) ? verdeDeZona(lecturas.get(z.id)!) : null;
          return {
            id: z.id, nombre: z.nombre, tipo: z.tipo, geometria: z.geometria, areaHa: z.geometria ? areaHa(z.geometria) : null, verde,
            nivel: verde?.ultima ? nivelVerde(verde.ultima.ndvi) : null,
          };
        }),
        centro: dibujos.length ? centroDe(cajaDe(dibujos)) : ubicacion,
        puedeDibujar: dibujaZonas(yo.rol),
        llaveEsri: o.llaveMapa ?? null,
        epoca: { epoca: ep.epoca, momento: ep.momento, texto: ep.texto },
      };
    });
    responder(res, 200, mapa, { 'Cache-Control': 'no-store' });
    return true;
  }

  // La foto en color real de Sentinel-2 de la finca, para dibujar sin llave de Esri. Con POST { lat, lon }: alrededor de ese
  // punto (la ubicación del teléfono, cuando la finca todavía no tiene nada dibujado ni ubicación guardada).
  if (ruta === '/mapa/fondo' && (metodo === 'GET' || metodo === 'POST')) {
    const yo = await identidadDePedido(req, o);
    const punto = metodo === 'POST' ? puntoDe((await leerJson(req, true)) as { lat?: unknown; lon?: unknown }) : null;
    const hoy = (o.hoy ?? hoyCR)();
    const { dibujos, ubicacion, claras } = await comoUsuario(o.db, yo, async (tx) => ({
      dibujos: (await tx.query<{ geometria: Poligono }>(
        `select geometria from zonas where empresa_id = $1 and activa and geometria is not null`, [yo.empresaId])).rows.map((z) => z.geometria),
      ubicacion: (await tx.query<{ lat: number | null; lon: number | null }>(`select lat, lon from empresas where id = $1`, [yo.empresaId])).rows
        .map((f) => (f.lat !== null && f.lon !== null ? [Number(f.lon), Number(f.lat)] as [number, number] : null))[0],
      claras: new Map((await tx.query<{ escena: string; pct: number }>(
        `select escena, avg(pct_valido)::float as pct from ndvi_zonas where empresa_id = $1 and fecha >= $2 group by escena`,
        [yo.empresaId, sumarDias(hoy, -60)])).rows.map((f) => [f.escena, f.pct])),
    }));
    const caja = cajaDeFondo(punto ? [] : dibujos, punto ?? ubicacion);
    if (!caja) throw new ErrorPedido(404, 'La finca todavía no tiene ubicación: use «Mi ubicación» en el mapa o pídale al agente que la guarde.');
    const sat = o.satelite ?? SATELITE_EARTH_SEARCH;
    let escenas;
    try {
      escenas = await sat.buscar(caja, sumarDias(hoy, -60), hoy);
    } catch {
      throw new ErrorPedido(502, 'No pude buscar la foto del satélite. Intente de nuevo en un rato.');
    }
    const e = elegirFondo(escenas.filter((x) => x.nube <= 40), claras, centroDe(caja)) ?? elegirFondo(escenas, claras, centroDe(caja));
    if (!e) throw new ErrorPedido(404, 'No encontré una foto del satélite reciente de esa zona.');
    const clave = `${e.id}:${caja.map((n) => n.toFixed(5)).join(',')}`;
    let foto = fotos.get(clave);
    if (!foto) {
      try {
        foto = await fotoDeFondo(sat, e, caja, AbortSignal.timeout(30_000));
      } catch {
        throw new ErrorPedido(502, 'No pude bajar la foto del satélite. Intente de nuevo en un rato.');
      }
      if (fotos.size >= 8) fotos.delete(fotos.keys().next().value!);
      fotos.set(clave, foto);
    }
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, max-age=43200',
      'X-Caja': JSON.stringify(caja.map((n) => Number(n.toFixed(6)))),
      'X-Fecha': e.fecha,
    });
    res.end(foto);
    return true;
  }

  // Guardar (o borrar, con null) el dibujo de una zona: solo el dueño y el administrador.
  const dibujo = /^\/zonas\/([^/]+)\/geometria$/.exec(ruta);
  if (dibujo && metodo === 'PUT') {
    const yo = await identidadDePedido(req, o);
    if (!dibujaZonas(yo.rol)) throw new ErrorPedido(403, 'Solo el dueño y el administrador dibujan las zonas en el mapa. No se guardó nada.');
    if (!UUID.test(dibujo[1])) throw new ErrorPedido(404, 'No encontré esa zona. No se guardó nada.');
    const { geometria } = (await leerJson(req)) as { geometria?: unknown };
    if (geometria === undefined) throw new ErrorPedido(400, 'Falta el dibujo de la zona. No se guardó nada.');
    let limpio: Poligono | null = null;
    if (geometria !== null) {
      const r = revisarPoligono(geometria);
      if (!r.ok) throw new ErrorPedido(400, `${r.motivo} No se guardó nada.`);
      limpio = r.poligono;
    }
    // Si el dibujo cambia, la base borra sola las lecturas del satélite de la forma vieja (disparador zonas_redibujo):
    // aquí solo se averigua si había, para decirle a la persona que el verde se vuelve a leer.
    const zona = await comoUsuario(o.db, yo, async (tx) => (await tx.query<{ id: string; nombre: string; verde_borrado: boolean }>(
      `with antes as (
         select z.geometria, exists (select 1 from ndvi_zonas n where n.empresa_id = z.empresa_id and n.zona_id = z.id) as con_verde
         from zonas z where z.id = $2 and z.empresa_id = $3)
       update zonas z set geometria = $1 from antes where z.id = $2 and z.empresa_id = $3
       returning z.id, z.nombre, (antes.con_verde and antes.geometria is distinct from $1::jsonb) as verde_borrado`,
      [limpio === null ? null : JSON.stringify(limpio), dibujo[1], yo.empresaId])).rows[0]);
    if (!zona) throw new ErrorPedido(404, 'No encontré esa zona. No se guardó nada.');
    responder(res, 200, {
      id: zona.id, nombre: zona.nombre, geometria: limpio, areaHa: limpio ? areaHa(limpio) : null, verdeBorrado: zona.verde_borrado,
    });
    return true;
  }
  return false;
}
