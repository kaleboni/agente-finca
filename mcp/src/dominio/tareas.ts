import { textoActividadSemanal } from '../calculos/actividad.js';
import { redondear2 } from '../calculos/numeros.js';
import { paresDeLaFinca, tendencias, textoPreciosResumen, type PrecioSubasta } from '../calculos/precios-subasta.js';
import { sumarDias } from '../calculos/retiro.js';
import {
  agruparPorAnimal, claveRecordatorio, destinatarios, recordatoriosPlanilla, pesasPendientes, semanaIso, textoPesa, textoResumenSemanal, type TipoRecordatorio, type ZonaParaPesa,
} from '../calculos/recordatorios.js';
import type { Db, Rol, Tx } from '../tipos.js';
import { actividadDeEmpresa } from './actividad.js';
import { avisosDeEmpresa, gananciaDe } from './avisos.js';
import { cargarAnimales } from './cargar.js';
import { aplicarRecetasPendientes } from './estabulado.js';
import { cargarPreciosSubasta, guardarPreciosSubasta, sinRepetidos, ultimoPrecioSubasta } from './precios-subasta.js';
import { pedirPagina, textoSeguro, type FallaFuente, type FuentePrecios, type Pedir } from '../precios/fuentes.js';
import { subastasGanaderas } from '../precios/subastas-ganaderas.js';
import { agrandar, cajaDe, revisarPoligono } from '../calculos/geometria.js';
import { fechaCR } from '../calculos/numeros.js';
import { SATELITE_EARTH_SEARCH, type Satelite } from '../satelite/sentinel.js';
import { cubre, escenasLeidas, guardarLecturas, leerEscena, zonasDibujadas } from './ndvi.js';

interface Nueva {
  usuarioId: string;
  tipo: TipoRecordatorio;
  clave: string;
  texto: string;
  dinero: boolean;
}

async function miembrosDe(tx: Tx, empresaId: string) {
  return (await tx.query<{ usuarioId: string; rol: Rol }>(
    `select usuario_id as "usuarioId", rol from miembros where empresa_id = $1 order by usuario_id`, [empresaId])).rows;
}

/** Inserta las notificaciones que no existan todavía (misma persona y misma clave = el mismo aviso). Devuelve cuántas son nuevas. */
async function insertarNotificaciones(tx: Tx, empresaId: string, nuevas: Nueva[]): Promise<number> {
  if (!nuevas.length) return 0;
  return (await tx.query(
    `insert into notificaciones (empresa_id, usuario_id, tipo, clave, texto, dinero)
     select $1, u, t, c, x, d from unnest($2::uuid[], $3::text[], $4::text[], $5::text[], $6::boolean[]) as n(u, t, c, x, d)
     on conflict (usuario_id, clave) do nothing returning id`,
    [empresaId, nuevas.map((n) => n.usuarioId), nuevas.map((n) => n.tipo), nuevas.map((n) => n.clave), nuevas.map((n) => n.texto), nuevas.map((n) => n.dinero)],
  )).rows.length;
}

/** Zonas con animales en finca y, por animal, su ingreso y su última pesa (hasta hoy). */
async function zonasParaPesa(tx: Tx, empresaId: string, hoy: string): Promise<ZonaParaPesa[]> {
  const animales = (await cargarAnimales(tx, empresaId, false, hoy)).filter((a) => a.estado === 'en_finca' && a.zonaId !== null);
  const ultimas = new Map((await tx.query<{ animal_id: string; fecha: string }>(
    `select pl.animal_id, max(p.fecha) as fecha from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
      where pl.empresa_id = $1 and p.fecha <= $2 group by pl.animal_id`, [empresaId, hoy])).rows.map((u) => [u.animal_id, u.fecha]));
  const zonas = new Map<string, ZonaParaPesa>();
  for (const a of animales) {
    const z = zonas.get(a.zonaId!) ?? { zonaId: a.zonaId!, nombre: a.zona ?? '', animales: [] };
    z.animales.push({ ingreso: a.fechaIngreso, ultimaPesa: ultimas.get(a.id) ?? null });
    zonas.set(a.zonaId!, z);
  }
  return [...zonas.values()].sort((x, y) => x.nombre.localeCompare(y.nombre));
}

export interface Fallida {
  empresaId: string;
  error: string;
}

/**
 * Corre la tarea de cada finca por aparte: si una falla (datos raros, un error), las demás siguen
 * y la que falló queda en el resultado y en el log. Suma lo que devuelve cada una.
 */
export async function porEmpresa(ids: string[], fn: (empresaId: string) => Promise<number>): Promise<{ total: number; fallidas: Fallida[] }> {
  let total = 0;
  const fallidas: Fallida[] = [];
  for (const id of ids) {
    try {
      total += await fn(id);
    } catch (e) {
      fallidas.push({ empresaId: id, error: (e as Error).message });
      console.error(`[tareas] la finca ${id} falló:`, (e as Error).message);
    }
  }
  return { total, fallidas };
}

const idsDeEmpresas = async (db: Db) =>
  (await db.transaccion(async (tx) => (await tx.query<{ id: string }>(`select id from empresas order by id`)).rows)).map((e) => e.id);

/**
 * La tarea de cada mañana, finca por finca, como el sistema: aplica la receta del mixer de los días pendientes,
 * calcula avisos y pesas pendientes y deja a cada persona las notificaciones de su puesto.
 * Correrla dos veces no duplica (clave por episodio); si el servidor estuvo caído, solo avisa lo vigente hoy.
 */
export async function ejecutarTareasDiarias(db: Db, hoy: string): Promise<{ empresas: number; mezclas: number; notificaciones: number; fallidas: Fallida[] }> {
  const empresas = await idsDeEmpresas(db);
  let mezclas = 0;
  const { total: notificaciones, fallidas } = await porEmpresa(empresas, async (id) => {
    mezclas += (await db.transaccion((tx) => aplicarRecetasPendientes(tx, id, hoy))).length;
    return db.transaccion(async (tx) => {
      const miembros = await miembrosDe(tx, id);
      const nuevas: Nueva[] = [];
      const { avisos, episodios } = await avisosDeEmpresa(tx, id, hoy, true);
      for (const a of agruparPorAnimal(avisos, id)) {
        const clave = claveRecordatorio(a.tipo, a.refId, episodios.get(`${a.tipo}:${a.refId}`) ?? semanaIso(hoy));
        for (const usuarioId of destinatarios(a.tipo, a.dinero, miembros)) nuevas.push({ usuarioId, tipo: a.tipo, clave, texto: a.texto, dinero: a.dinero });
      }
      for (const p of pesasPendientes(await zonasParaPesa(tx, id, hoy), hoy)) {
        const clave = claveRecordatorio('pesa', p.zonaId, p.desde);
        for (const usuarioId of destinatarios('pesa', false, miembros)) nuevas.push({ usuarioId, tipo: 'pesa', clave, texto: textoPesa(p), dinero: false });
      }
      // Planilla y CCSS: solo a quien ve planilla (dueño, contador o administrador con permiso).
      const frecuencias = (await tx.query<{ frecuencia: string }>(
        `select distinct frecuencia from empleados where empresa_id = $1 and activo`, [id])).rows.map((f) => f.frecuencia);
      const recordatorios = recordatoriosPlanilla(frecuencias, hoy);
      if (recordatorios.length) {
        const laborales = (await tx.query<{ u: string }>(
          `select usuario_id as u from miembros where empresa_id = $1 and (rol in ('dueno', 'contador') or (rol = 'administrador' and ve_planilla))`, [id])).rows;
        for (const rec of recordatorios) {
          const clave = claveRecordatorio(rec.tipo, id, rec.episodio);
          for (const { u } of laborales) nuevas.push({ usuarioId: u, tipo: rec.tipo, clave, texto: rec.texto, dinero: true });
        }
      }
      return insertarNotificaciones(tx, id, nuevas);
    });
  });
  return { empresas: empresas.length, mezclas, notificaciones, fallidas };
}

/** El resumen de los lunes para el dueño de cada finca, con quién anotó qué en los 7 días anteriores (sin contar hoy). */
export async function ejecutarResumenSemanal(db: Db, hoy: string): Promise<{ empresas: number; notificaciones: number; fallidas: Fallida[] }> {
  const empresas = await idsDeEmpresas(db);
  const { total: notificaciones, fallidas } = await porEmpresa(empresas, (id) =>
    db.transaccion(async (tx) => {
      const enFinca = (await cargarAnimales(tx, id, true, hoy)).filter((a) => a.estado === 'en_finca');
      // Cómo van los precios de subasta de lo que más hay en la finca (últimas 4 semanas).
      const subastas = await cargarPreciosSubasta(tx, id, sumarDias(hoy, -28), hoy);
      const precios = textoPreciosResumen(tendencias(subastas,
        paresDeLaFinca(enFinca.map((a) => ({ categoria: a.categoriaSubasta, pesoKg: a.pesoActualKg })), subastas), hoy)) ?? undefined;
      const gastosMes = (await tx.query<{ total: number }>(
        `select coalesce(sum(monto), 0) as total from gastos where empresa_id = $1 and fecha between $2 and $3`,
        [id, `${hoy.slice(0, 7)}-01`, hoy])).rows[0].total;
      const texto = textoResumenSemanal({
        enFinca: enFinca.length,
        kgTotal: redondear2(enFinca.reduce((s, a) => s + a.pesoActualKg, 0)),
        inversionTotal: redondear2(enFinca.reduce((s, a) => s + (a.totalCompra ?? 0), 0)),
        valorMercado: redondear2(enFinca.reduce((s, a) => s + gananciaDe(a, hoy).valorMercado, 0)),
        gastosMes: redondear2(gastosMes),
        avisos: (await avisosDeEmpresa(tx, id, hoy, true)).avisos.length,
        precios,
        actividad: textoActividadSemanal(await actividadDeEmpresa(tx, id, sumarDias(hoy, -7), sumarDias(hoy, -1)), sumarDias(hoy, -7), sumarDias(hoy, -1)),
      });
      const clave = claveRecordatorio('resumen_semanal', id, hoy);
      const nuevas = destinatarios('resumen_semanal', false, await miembrosDe(tx, id))
        .map((usuarioId): Nueva => ({ usuarioId, tipo: 'resumen_semanal', clave, texto, dinero: true }));
      return insertarNotificaciones(tx, id, nuevas);
    }));
  return { empresas: empresas.length, notificaciones, fallidas };
}

/** Las fuentes de precios de subasta que usa la tarea semanal (una por ahora; CORFOGA podría sumarse). */
export const FUENTES_PRECIOS: FuentePrecios[] = [subastasGanaderas];

/** Para avisar al dueño: qué no se pudo leer, en palabras de la finca. */
function textoFallas(fallas: FallaFuente[], hayPrecios: boolean): string {
  const donde = fallas.map((f) => `${f.donde} (${f.error})`).join('; ');
  return hayPrecios
    ? `Esta semana no pude leer los precios de subasta de: ${donde}. Las demás subastas quedaron al día.`
    : `No pude traer los precios de subasta de esta semana: ${donde}. No se guardó nada nuevo. Mientras tanto, el valor del ganado `
      + 'usa el último precio que haya; si quiere, pídale al agente que fije el precio de mercado a mano.';
}

/**
 * La tarea semanal de precios de subasta (domingo en la noche, sin IA): trae los precios de cada fuente y los guarda en
 * cada finca (los precios de subasta son los mismos para todas). La primera vez trae las últimas 5 semanas; después,
 * desde una semana antes del último día guardado (por si una subasta publicó tarde). Correrla dos veces no duplica.
 * Si una fuente o una subasta falla, al dueño de cada finca le llega un aviso (uno por semana).
 */
export async function ejecutarPreciosSubasta(
  db: Db, hoy: string, o: { fuentes?: FuentePrecios[]; pedir?: Pedir } = {},
): Promise<{ desde: string; precios: number; nuevos: number; actualizados: number; fallas: FallaFuente[]; empresas: number; avisos: number; fallidas: Fallida[] }> {
  const ultimo = await db.transaccion((tx) => ultimoPrecioSubasta(tx));
  const desde = ultimo && ultimo >= sumarDias(hoy, -35) ? sumarDias(ultimo < hoy ? ultimo : hoy, -7) : sumarDias(hoy, -35);
  const precios: PrecioSubasta[] = [];
  const fallas: FallaFuente[] = [];
  for (const fuente of o.fuentes ?? FUENTES_PRECIOS) {
    try {
      const r = await fuente.traer(desde, o.pedir ?? pedirPagina);
      precios.push(...r.precios.filter((p) => p.fecha >= desde && p.fecha <= hoy));
      fallas.push(...r.fallas.map((x) => ({ donde: textoSeguro(x.donde, 60), error: textoSeguro(x.error) })));
    } catch (e) {
      fallas.push({ donde: fuente.nombre, error: textoSeguro((e as Error).message) });
    }
  }
  const lista = sinRepetidos(precios);
  if (fallas.length) console.error('[precios-subasta] fallas:', JSON.stringify(fallas));
  const empresas = await idsDeEmpresas(db);
  let nuevos = 0;
  let actualizados = 0;
  let avisos = 0;
  const { fallidas } = await porEmpresa(empresas, (id) => db.transaccion(async (tx) => {
    const g = await guardarPreciosSubasta(tx, id, lista);
    nuevos += g.nuevos;
    actualizados += g.actualizados;
    if (!fallas.length) return 0;
    const clave = claveRecordatorio('precios_subasta', id, semanaIso(hoy));
    const texto = textoFallas(fallas, lista.length > 0);
    const n = await insertarNotificaciones(tx, id, destinatarios('precios_subasta', true, await miembrosDe(tx, id))
      .map((usuarioId): Nueva => ({ usuarioId, tipo: 'precios_subasta', clave, texto, dinero: true })));
    avisos += n;
    return n;
  }));
  return { desde, precios: lista.length, nuevos, actualizados, fallas, empresas: empresas.length, avisos, fallidas };
}

/** Hasta cuántos días atrás se buscan imágenes: la primera vez llena unas semanas de historia para el promedio propio. */
export const DIAS_BUSQUEDA_NDVI = 45;
/** Imágenes que se leen por finca en una corrida (las que falten quedan para la siguiente). */
export const ESCENAS_POR_CORRIDA = 8;
/** Una imagen con más nube que esto en todo su cuadro casi nunca deja ver la finca: ni se lee. */
export const NUBE_MAXIMA = 80;
/** Tiempo para toda la corrida: la función del MCP en Vercel se corta a los 60 s. */
export const PRESUPUESTO_NDVI_MS = 40_000;

export interface ResultadoNdvi {
  empresas: number;
  /** Imágenes leídas en esta corrida. */
  escenas: number;
  /** Lecturas nuevas guardadas (con dato y sin dato). */
  lecturas: number;
  /** De esas lecturas, las que las nubes o sus sombras taparon. */
  sinDato: number;
  /** Imágenes que quedaron por leer por falta de tiempo (las lee la próxima corrida). */
  pendientes: number;
  /** Fincas que ni se buscaron por falta de tiempo (las busca la próxima corrida). */
  fincasPendientes: number;
  fallas: FallaFuente[];
  avisos: number;
  fallidas: Fallida[];
}

/**
 * La tarea del índice verde (lunes y jueves en la madrugada, sin IA). Para cada finca con potreros dibujados:
 * busca en el catálogo las imágenes Sentinel-2 de las últimas semanas sobre sus dibujos, de la más nueva a la más vieja;
 * de cada una lee solo el pedazo de la finca, enmascara nubes y sombras con la capa de clasificación de escena y guarda,
 * por potrero, el NDVI promedio, el día y qué parte se vio. Un potrero tapado por nubes queda "sin dato", no "pasto malo".
 * Correrla dos veces no duplica (una zona no se lee dos veces de la misma imagen). Si no pudo leer nada, le avisa al
 * dueño (una vez por semana); los avisos de potreros que pierden verde salen con los avisos de cada mañana.
 */
export async function ejecutarNdvi(
  db: Db, hoy: string, o: { satelite?: Satelite; presupuestoMs?: number; reloj?: () => number } = {},
): Promise<ResultadoNdvi> {
  const sat = o.satelite ?? SATELITE_EARTH_SEARCH;
  const reloj = o.reloj ?? Date.now;
  const inicio = reloj();
  const presupuesto = o.presupuestoMs ?? PRESUPUESTO_NDVI_MS;
  const desde = sumarDias(hoy, -DIAS_BUSQUEDA_NDVI);
  const empresas = (await db.transaccion(async (tx) => (await tx.query<{ id: string }>(
    `select distinct empresa_id as id from zonas where activa and geometria is not null order by empresa_id`)).rows)).map((e) => e.id);
  const r: ResultadoNdvi = { empresas: empresas.length, escenas: 0, lecturas: 0, sinDato: 0, pendientes: 0, fincasPendientes: 0, fallas: [], avisos: 0, fallidas: [] };
  const { fallidas } = await porEmpresa(empresas, async (id) => {
    const { dibujadas, leidas, nombre } = await db.transaccion(async (tx) => ({
      dibujadas: await zonasDibujadas(tx, id),
      leidas: await escenasLeidas(tx, id, desde),
      nombre: (await tx.query<{ nombre: string }>(`select nombre from empresas where id = $1`, [id])).rows[0].nombre,
    }));
    const fallas: FallaFuente[] = [];
    // Un dibujo que no pasa la revisión (metido a mano en la base, por ejemplo) no se lee, pero queda anotado y se avisa
    // aparte: el problema es el dibujo, no las imágenes.
    const dibujosMalos: { zona: string; motivo: string }[] = [];
    const zonas = dibujadas.filter((z) => {
      const r = revisarPoligono(z.geometria);
      if (!r.ok) {
        dibujosMalos.push({ zona: textoSeguro(z.nombre, 60), motivo: r.motivo });
        fallas.push({ donde: `${textoSeguro(nombre, 60)}, zona ${textoSeguro(z.nombre, 60)}`, error: `el dibujo no sirve: ${r.motivo}` });
      }
      return r.ok;
    });
    const deLectura = fallas.length;
    let nuevas = 0;
    // La búsqueda en el catálogo también entra en el tiempo: sin tiempo, la finca queda para la próxima corrida.
    const quedaParaBuscar = presupuesto - (reloj() - inicio);
    if (zonas.length && quedaParaBuscar < 5_000) r.fincasPendientes++;
    else if (zonas.length) try {
      const caja = agrandar(cajaDe(zonas.map((z) => z.geometria)), 50);
      const escenas = (await sat.buscar(caja, desde, hoy, AbortSignal.timeout(Math.min(20_000, quedaParaBuscar - 2_000))))
        .filter((e) => e.fecha <= hoy && e.nube <= NUBE_MAXIMA)
        .map((e) => ({ e, faltan: zonas.filter((z) => !leidas.get(z.id)?.has(e.id) && cubre(e, z)) }))
        .filter((x) => x.faltan.length > 0)
        .sort((a, b) => b.e.fecha.localeCompare(a.e.fecha) || a.e.nube - b.e.nube);
      for (const [i, { e, faltan }] of escenas.entries()) {
        const queda = presupuesto - (reloj() - inicio);
        if (i >= ESCENAS_POR_CORRIDA || queda < 5_000) {
          r.pendientes += escenas.length - i;
          break;
        }
        try {
          const filas = await leerEscena(sat, e, faltan, AbortSignal.timeout(Math.min(queda, 25_000)));
          nuevas += await db.transaccion((tx) => guardarLecturas(tx, id, filas));
          r.escenas++;
          r.sinDato += filas.filter((f) => f.estado === 'sin_dato').length;
        } catch (err) {
          fallas.push({ donde: `${textoSeguro(nombre, 60)}, imagen del ${fechaCR(e.fecha)}`, error: textoSeguro((err as Error).message) });
        }
      }
    } catch (err) {
      fallas.push({ donde: `${textoSeguro(nombre, 60)}, catálogo de imágenes`, error: textoSeguro((err as Error).message) });
    }
    r.lecturas += nuevas;
    r.fallas.push(...fallas);
    if (fallas.length) console.error('[ndvi] fallas:', JSON.stringify(fallas));
    // Las imágenes solo se avisan si no se pudo leer nada: una que falla entre varias se vuelve a intentar sola la
    // próxima vez. Un dibujo que no sirve se avisa siempre (una vez por semana), porque no se arregla solo.
    const deImagenes = fallas.slice(deLectura);
    const partes = [
      ...(dibujosMalos.length ? [`Hay que corregir en el mapa de potreros el dibujo de ${dibujosMalos.map((d) => `${d.zona} (${d.motivo.replace(/\.$/, '')})`).join('; ')}: no se leyó.`] : []),
      ...(deImagenes.length && nuevas === 0 ? [`No pude leer las imágenes del satélite para el mapa de potreros: ${deImagenes.map((f) => `${f.donde} (${f.error})`).join('; ')}. `
        + 'No se guardó nada nuevo; la próxima corrida lo vuelve a intentar.'] : []),
    ];
    if (!partes.length) return 0;
    return db.transaccion(async (tx) => {
      const clave = claveRecordatorio('ndvi_falla', id, semanaIso(hoy));
      const texto = partes.join(' ');
      const n = await insertarNotificaciones(tx, id, destinatarios('ndvi_falla', false, await miembrosDe(tx, id))
        .map((usuarioId): Nueva => ({ usuarioId, tipo: 'ndvi_falla', clave, texto, dinero: false })));
      r.avisos += n;
      return n;
    });
  });
  r.fallidas = fallidas;
  return r;
}
