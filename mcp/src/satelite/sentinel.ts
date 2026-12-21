import { BaseClient, BaseResponse, fromCustomClient, type GeoTIFF } from 'geotiff';
import proj4 from 'proj4';
import type { Caja, Punto } from '../calculos/geometria.js';
import type { Banda, Reflectancia } from '../calculos/ndvi.js';
import { leerConTope, textoSeguro } from '../precios/fuentes.js';

/**
 * Imágenes Sentinel-2 L2A del catálogo público Earth Search (Element 84, en AWS): sin cuenta ni llave.
 * Cada banda es un GeoTIFF "optimizado para la nube": se lee solo el pedazo de la finca con pedidos por rangos.
 */
export const CATALOGO_STAC = 'https://earth-search.aws.element84.com/v1';
export const COLECCION = 'sentinel-2-c1-l2a';
/** Solo se leen imágenes de estos servidores: las direcciones vienen de afuera (del catálogo) y no se sigue cualquiera. */
const SERVIDORES_IMAGENES = new Set(['e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com', 'sentinel-cogs.s3.us-west-2.amazonaws.com']);
const AGENTE_HTTP = 'agente-finca/1.0 (indice verde de potreros)';
const MAXIMO_CATALOGO = 3_000_000;
/** Ventana más grande que se lee de una banda (cuadros por lado): 3 km a 10 m; lo demás se lee por potrero. */
export const VENTANA_MAXIMA = 300;

export interface Activo extends Reflectancia {
  href: string;
}

export interface Escena {
  id: string;
  /** Día de la toma en Costa Rica (AAAA-MM-DD). */
  fecha: string;
  /** Nubes en toda la imagen (110 km × 110 km), 0 a 100: sobre la finca puede ser otra cosa. */
  nube: number;
  /** Proyección UTM de la imagen, como 32616. */
  epsg: number;
  /** Dónde hay datos (GeoJSON en grados). */
  huella: unknown;
  rojo: Activo;
  nir: Activo;
  scl: Activo;
  /** La foto en color real (TCI), para el fondo del mapa sin llave. */
  visual: Activo | null;
}

/** `senal` corta la búsqueda antes de sus 20 s si a la tarea se le acaba el tiempo. */
export type BuscarEscenas = (caja: Caja, desde: string, hasta: string, senal?: AbortSignal) => Promise<Escena[]>;
export type AbrirTiff = (href: string, senal?: AbortSignal) => Promise<GeoTIFF>;

/** Cómo se llega al satélite: en las pruebas se cambian por un catálogo y unos GeoTIFF guardados. */
export interface Satelite {
  buscar: BuscarEscenas;
  abrir: AbrirTiff;
}

const esNumero = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function activo(a: unknown, reflectancia: boolean): Activo | null {
  const x = a as { href?: unknown; 'raster:bands'?: { scale?: unknown; offset?: unknown; nodata?: unknown }[] } | undefined;
  if (!x || typeof x.href !== 'string') return null;
  let url: URL;
  try {
    url = new URL(x.href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !SERVIDORES_IMAGENES.has(url.hostname)) return null;
  const banda = x['raster:bands']?.[0];
  return {
    href: url.href,
    escala: reflectancia ? (esNumero(banda?.scale) ? banda.scale : 0.0001) : 1,
    desplazamiento: reflectancia ? (esNumero(banda?.offset) ? banda.offset : 0) : 0,
    nodata: esNumero(banda?.nodata) ? banda.nodata : 0,
  };
}

const fechaCR = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });

/** Lee la respuesta del catálogo y se queda solo con las imágenes completas y de servidores conocidos. */
export function leerEscenas(json: unknown): Escena[] {
  const features = (json as { features?: unknown })?.features;
  if (!Array.isArray(features)) throw new Error('el catálogo de imágenes no contestó lo esperado');
  const escenas: Escena[] = [];
  for (const f of features as { id?: unknown; geometry?: unknown; properties?: Record<string, unknown>; assets?: Record<string, unknown> }[]) {
    const p = f?.properties ?? {};
    const fecha = typeof p.datetime === 'string' && !Number.isNaN(Date.parse(p.datetime)) ? fechaCR(p.datetime) : null;
    const epsg = esNumero(p['proj:epsg']) ? p['proj:epsg'] : typeof p['proj:code'] === 'string' ? Number(/^EPSG:(\d+)$/.exec(p['proj:code'])?.[1]) : NaN;
    const rojo = activo(f?.assets?.red, true);
    const nir = activo(f?.assets?.nir, true);
    const scl = activo(f?.assets?.scl, false);
    if (typeof f?.id !== 'string' || !/^[\w.-]{1,120}$/.test(f.id) || !fecha || !esUtm(epsg) || !rojo || !nir || !scl) continue;
    escenas.push({
      id: f.id, fecha, nube: esNumero(p['eo:cloud_cover']) ? p['eo:cloud_cover'] : 100, epsg, huella: f.geometry ?? null,
      rojo, nir, scl, visual: activo(f?.assets?.visual, false),
    });
  }
  return escenas;
}

/** Busca en Earth Search las imágenes que tocan la caja entre dos días (incluidos), de la más nueva a la más vieja. */
export const buscarEscenasEarthSearch: BuscarEscenas = async (caja, desde, hasta, senal) => {
  const r = await fetch(`${CATALOGO_STAC}/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/geo+json', 'user-agent': AGENTE_HTTP },
    body: JSON.stringify({
      collections: [COLECCION],
      bbox: caja,
      datetime: `${desde}T00:00:00Z/${hasta}T23:59:59Z`,
      limit: 60,
      sortby: [{ field: 'properties.datetime', direction: 'desc' }],
      fields: { include: ['id', 'geometry', 'properties.datetime', 'properties.eo:cloud_cover', 'properties.proj:epsg', 'properties.proj:code',
        'assets.red', 'assets.nir', 'assets.scl', 'assets.visual'] },
    }),
    signal: senal ? AbortSignal.any([senal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
    redirect: 'error',
  });
  if (!r.ok) throw new Error(`el catálogo de imágenes contestó ${r.status}`);
  const texto = await leerConTope(r.body, MAXIMO_CATALOGO);
  try {
    return leerEscenas(JSON.parse(texto));
  } catch (e) {
    throw new Error(e instanceof SyntaxError ? 'el catálogo de imágenes no contestó JSON' : textoSeguro((e as Error).message));
  }
};

/** La respuesta de fetch, en la forma que pide geotiff. */
class RespuestaTiff extends BaseResponse {
  constructor(private readonly r: Response) {
    super();
  }
  override get status() {
    return this.r.status;
  }
  override getHeader(nombre: string) {
    return this.r.headers.get(nombre) ?? undefined;
  }
  override async getData() {
    return this.r.arrayBuffer();
  }
}

/**
 * Pide los pedazos de la foto sin seguir redirecciones (como la búsqueda en el catálogo): la dirección ya pasó la
 * lista de servidores permitidos, y una redirección podría mandar el pedido a otro lado.
 */
class ClienteTiff extends BaseClient {
  override async request({ headers, signal }: { headers?: HeadersInit; signal?: AbortSignal } = {}) {
    return new RespuestaTiff(await fetch(this.url, { headers, signal, redirect: 'error' }));
  }
}

export const abrirTiffRemoto: AbrirTiff = (href, senal) =>
  fromCustomClient(new ClienteTiff(href), { allowFullFile: false, headers: { 'user-agent': AGENTE_HTTP } }, senal);

export const SATELITE_EARTH_SEARCH: Satelite = { buscar: buscarEscenasEarthSearch, abrir: abrirTiffRemoto };

export const esUtm = (epsg: number) => Number.isInteger(epsg) && ((epsg > 32600 && epsg <= 32660) || (epsg > 32700 && epsg <= 32760));

function proyeccion(epsg: number): string {
  if (!esUtm(epsg)) throw new Error(`proyección no soportada: EPSG:${epsg}`);
  return `+proj=utm +zone=${epsg % 100}${epsg > 32700 ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
}

/** Pasa puntos en grados (longitud, latitud) a metros en la proyección UTM de la imagen. */
export function aUtm(epsg: number, puntos: Punto[]): Punto[] {
  const p = proj4('WGS84', proyeccion(epsg));
  return puntos.map((x) => p.forward(x) as Punto);
}

/** Pasa puntos en metros UTM a grados. */
export function aGrados(epsg: number, puntos: Punto[]): Punto[] {
  const p = proj4('WGS84', proyeccion(epsg));
  return puntos.map((x) => p.inverse(x) as Punto);
}

/** La caja en metros UTM que cubre una caja en grados (con las cuatro esquinas, porque la cuadrícula UTM está girada). */
export function cajaUtm(epsg: number, c: Caja): [number, number, number, number] {
  const esquinas = aUtm(epsg, [[c[0], c[1]], [c[0], c[3]], [c[2], c[1]], [c[2], c[3]]]);
  const xs = esquinas.map((e) => e[0]);
  const ys = esquinas.map((e) => e[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * Lee la ventana de una banda que cubre una caja en metros UTM (con un cuadro de margen).
 * Devuelve una banda por cada una que traiga el archivo (1, o 3 en la foto en color), o null si la imagen no cubre la caja.
 * `maxCuadros`: tope por lado, en cuadros de 10 m.
 */
export async function leerVentana(tiff: GeoTIFF, caja: [number, number, number, number], senal?: AbortSignal, maxCuadros = VENTANA_MAXIMA): Promise<Banda[] | null> {
  const img = await tiff.getImage();
  const [ox, oy] = img.getOrigin();
  const [rx, ry] = img.getResolution();
  const c0 = Math.max(0, Math.floor((caja[0] - ox) / rx) - 1);
  const c1 = Math.min(img.getWidth(), Math.ceil((caja[2] - ox) / rx) + 1);
  const f0 = Math.max(0, Math.floor((caja[3] - oy) / ry) - 1);
  const f1 = Math.min(img.getHeight(), Math.ceil((caja[1] - oy) / ry) + 1);
  if (c1 <= c0 || f1 <= f0) return null;
  if ((c1 - c0) * Math.abs(rx) > maxCuadros * 10 + 40 || (f1 - f0) * Math.abs(ry) > maxCuadros * 10 + 40) {
    throw new Error('la ventana pedida es demasiado grande');
  }
  const datos = await img.readRasters({ window: [c0, f0, c1, f1], signal: senal });
  const ancho = c1 - c0;
  const alto = f1 - f0;
  return (datos as unknown as ArrayLike<number>[]).map((valores) => ({ valores, ancho, alto, x0: ox + c0 * rx, y0: oy + f0 * ry, resX: rx, resY: ry }));
}
