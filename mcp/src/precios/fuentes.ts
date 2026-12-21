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

/**
 * Texto que viene de afuera (el nombre de una subasta, el error de una página) y termina en un aviso o en lo que lee el
 * agente: solo letras, números y signos comunes, y corto. Así un texto raro en el sitio no llega como instrucción.
 */
export function textoSeguro(texto: string, maximo = 120): string {
  return texto.replace(/[^\p{L}\p{N} .,()&'/-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, maximo).trim();
}

/** Cómo se presenta el agente al pedir una página: sin datos de la finca ni de las personas. */
export const AGENTE_HTTP = 'agente-finca/1.0 (precios semanales de subasta)';
const MAXIMO_BYTES = 3_000_000;

/**
 * Pide una página por HTTPS, con tiempo límite y tamaño máximo (se corta al pasar el tope, sin leer el resto).
 * No sigue redirecciones: si la página manda a otro lado, es una falla (cambió el sitio), no se va a donde diga.
 */
export const pedirPagina: Pedir = async (url) => {
  const r = await fetch(url, { headers: { 'user-agent': AGENTE_HTTP, accept: 'text/html' }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
  if (!r.ok) throw new Error(`la página contestó ${r.status}`);
  if (Number(r.headers.get('content-length') ?? 0) > MAXIMO_BYTES) throw new Error('la página es demasiado grande');
  return leerConTope(r.body, MAXIMO_BYTES);
};

/** Lee el cuerpo hasta `maximo` bytes; si hay más, corta y lanza (no se guarda en memoria una página gigante). */
export async function leerConTope(cuerpo: ReadableStream<Uint8Array> | null, maximo: number): Promise<string> {
  if (!cuerpo) return '';
  const lector = cuerpo.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximo) {
      await lector.cancel();
      throw new Error('la página es demasiado grande');
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString('utf8');
}
