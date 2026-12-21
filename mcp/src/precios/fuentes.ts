import type { PrecioSubasta } from '../calculos/precios-subasta.js';

/** Trae el texto de una página. Si la página no contesta bien, lanza un error. En las pruebas se cambia por páginas guardadas. */
export type Pedir = (url: string) => Promise<string>;

export interface FallaFuente {
  /** La subasta que no se pudo leer, o la fuente entera. */
  donde: string;
  error: string;
}

export interface ResultadoFuente {
  precios: PrecioSubasta[];
  fallas: FallaFuente[];
}

/**
 * Una fuente de precios de subasta. Cada una devuelve lo mismo (fecha, subasta, categoría, rango de peso y ₡/kg mínimo,
 * promedio y máximo), así se puede cambiar o sumar otra sin tocar el resto.
 * `desde`: la fecha más vieja que interesa (AAAA-MM-DD).
 */
export interface FuentePrecios {
  nombre: string;
  traer(desde: string, pedir: Pedir): Promise<ResultadoFuente>;
}

/** Cómo se presenta el agente al pedir una página: sin datos de la finca ni de las personas. */
export const AGENTE_HTTP = 'agente-finca/1.0 (precios semanales de subasta)';
const MAXIMO_BYTES = 3_000_000;

/** Pide una página por HTTPS, con tiempo límite y tamaño máximo. */
export const pedirPagina: Pedir = async (url) => {
  const r = await fetch(url, { headers: { 'user-agent': AGENTE_HTTP, accept: 'text/html' }, signal: AbortSignal.timeout(15_000), redirect: 'follow' });
  if (!r.ok) throw new Error(`la página contestó ${r.status}`);
  const texto = await r.text();
  if (texto.length > MAXIMO_BYTES) throw new Error('la página es demasiado grande');
  return texto;
};
