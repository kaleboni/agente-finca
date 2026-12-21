import { categoriaDeTexto, type PrecioSubasta } from '../calculos/precios-subasta.js';
import { esFecha } from '../fechas.js';
import type { FallaFuente, FuentePrecios, Pedir } from './fuentes.js';

/**
 * Adaptador de "Subastas Ganaderas. Publicación de Precios" (aurora-applnx.com): la página donde publican sus precios
 * Sancarleña, Maleco, Montecillos (Upala) y las El Progreso (Barranca, Nicoya, Parrita, Limonal y Puriscal).
 *
 * Es una página abierta (sin cuenta) y no tiene robots.txt ni términos de uso. Se lee con enlaces normales (GET),
 * sin enviar formularios, una vez por semana, con pausas entre páginas. De cada subasta se lee su "Histórico", página
 * por página (30 filas cada una), hasta llegar a la fecha `desde`: la vista "Precios actuales" puede venir atrasada.
 */
export const URL_SUBASTAS_GANADERAS = 'https://aurora-applnx.com/aurora_clientes/subastas/';
const FILAS_POR_PAGINA = 30;
const MAXIMO_PAGINAS = 8;
/** Un precio de más de ₡20 000/kg en pie es un error de digitación, no un precio. */
const PRECIO_ABSURDO = 20_000;

const ENTIDADES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ',
};

/** El texto visible de un pedazo de HTML, sin etiquetas y con los espacios juntos. */
function textoPlano(html: string): string {
  return html.replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== '#') return ENTIDADES[e] ?? m;
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    })
    .replace(/\s+/g, ' ').trim();
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Las subastas del menú de la página: código (c=…) y nombre. */
/**
 * El nombre de una subasta viene de un sitio ajeno y termina en lo que lee el agente: solo letras, números y signos
 * comunes, y corto. Así un texto raro en el sitio no llega como instrucción.
 */
export function nombreSeguro(texto: string): string {
  return texto.replace(/[^\p{L}\p{N} .,()&'/-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
}

export function leerSubastas(html: string): { codigo: number; nombre: string }[] {
  const salida: { codigo: number; nombre: string }[] = [];
  const vistos = new Set<number>();
  for (const m of html.matchAll(/<a\s[^>]*href="subastaGanaderaList\.php\?c=(\d+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const codigo = Number(m[1]);
    const nombre = nombreSeguro(textoPlano(m[2]));
    if (!nombre || vistos.has(codigo) || /precios actuales|hist[oó]rico/i.test(nombre)) continue;
    vistos.add(codigo);
    salida.push({ codigo, nombre });
  }
  return salida;
}

const COLUMNAS = ['tipo animal', 'rango de peso (kg)', 'precio maximo', 'precio minimo', 'precio medio', 'fecha inicial', 'fecha final'];

const numero = (s: string) => {
  const limpio = s.replace(/[₡\s]/g, '').replace(/,(?=\d{3}(?:\D|$))/g, '');
  return /^\d+(\.\d+)?$/.test(limpio) ? Number(limpio) : NaN;
};

/** Una fila de la tabla → un precio; las que no son ganado (equinos, ovejas) o no cuadran → null. */
function filaAPrecio(celdas: string[], subasta: string): PrecioSubasta | null {
  const [tipo, rango, maximo, minimo, medio, , fechaFinal] = celdas;
  const categoria = categoriaDeTexto(tipo);
  if (!categoria) return null;
  const r = /^(\d+)\s*-\s*(\d+)$/.exec(rango);
  if (!r) return null;
  const pesoMinKg = Number(r[1]);
  const pesoMaxKg = Number(r[2]);
  // "0 - 9999" es "todos los pesos": no sirve para comparar un animal.
  if (pesoMaxKg < pesoMinKg || pesoMaxKg >= 9999) return null;
  const precioMaxKg = numero(maximo);
  const precioMinKg = numero(minimo);
  const precioKg = numero(medio);
  if (!(precioMinKg > 0) || !(precioMinKg <= precioKg && precioKg <= precioMaxKg) || precioMaxKg > PRECIO_ABSURDO) return null;
  const fecha = fechaFinal.replace(/\//g, '-');
  if (!esFecha(fecha)) return null;
  return { fecha, subasta, categoria, pesoMinKg, pesoMaxKg, precioMinKg, precioKg, precioMaxKg };
}

/**
 * Los precios de una página de la subasta. Si la tabla no está o sus columnas cambiaron, lanza un error en vez de
 * leer mal: mejor un aviso al dueño que un precio equivocado. `filas`: cuántas filas de datos traía (para paginar).
 */
export function leerPreciosDePagina(html: string, subasta: string): { precios: PrecioSubasta[]; filas: number } {
  const th = html.search(/<th[^>]*>\s*PRECIO\s+MEDIO\s*<\/th>/i);
  if (th < 0) throw new Error('la página ya no trae la tabla de precios (cambió de forma)');
  const inicio = html.lastIndexOf('<thead', th);
  const finEncabezado = html.indexOf('</thead>', th);
  if (inicio < 0 || finEncabezado < 0) throw new Error('la tabla de precios cambió de forma');
  const columnas = [...html.slice(inicio, finEncabezado).matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => sinTildes(textoPlano(m[1])));
  if (columnas.join('|') !== COLUMNAS.join('|')) throw new Error(`las columnas de la tabla cambiaron (${columnas.join(', ')})`);
  const finTabla = html.indexOf('</table>', finEncabezado);
  const cuerpo = html.slice(finEncabezado, finTabla < 0 ? undefined : finTabla);
  const precios: PrecioSubasta[] = [];
  let filas = 0;
  for (const tr of cuerpo.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const celdas = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => textoPlano(m[1]));
    if (celdas.length !== COLUMNAS.length) continue;
    filas += 1;
    const p = filaAPrecio(celdas, subasta);
    if (p) precios.push(p);
  }
  return { precios, filas };
}

const esperar = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/**
 * La fuente. `pausaMs`: entre página y página (para no cargarle el servidor a nadie). `limiteMs`: pasado ese tiempo no
 * se piden más páginas (la función de Vercel tiene 60 s); las subastas que falten quedan como fallas.
 */
export function crearSubastasGanaderas(o: { pausaMs?: number; limiteMs?: number; ahora?: () => number } = {}): FuentePrecios {
  const pausaMs = o.pausaMs ?? 300;
  const limiteMs = o.limiteMs ?? 40_000;
  const ahora = o.ahora ?? Date.now;
  return {
    nombre: 'Subastas Ganaderas',
    async traer(desde: string, pedir: Pedir) {
      const inicio = ahora();
      const subastas = leerSubastas(await pedir(`${URL_SUBASTAS_GANADERAS}index.php`));
      if (!subastas.length) throw new Error('no encontré la lista de subastas (la página cambió de forma)');
      const precios: PrecioSubasta[] = [];
      const fallas: FallaFuente[] = [];
      for (const s of subastas) {
        try {
          for (let pagina = 0; pagina < MAXIMO_PAGINAS; pagina++) {
            if (ahora() - inicio > limiteMs) throw new Error('se acabó el tiempo de la tarea antes de leerla');
            await esperar(pausaMs);
            const url = `${URL_SUBASTAS_GANADERAS}subastaGanaderaList.php?c=${s.codigo}&h=true${pagina ? `&n=${pagina * FILAS_POR_PAGINA},${FILAS_POR_PAGINA}` : ''}`;
            const leida = leerPreciosDePagina(await pedir(url), s.nombre);
            precios.push(...leida.precios.filter((p) => p.fecha >= desde));
            // Última página, o ya llegó a fechas más viejas que `desde` (el historial viene de lo nuevo a lo viejo).
            if (leida.filas < FILAS_POR_PAGINA || !leida.precios.length || leida.precios.some((p) => p.fecha < desde)) break;
          }
        } catch (e) {
          fallas.push({ donde: s.nombre, error: (e as Error).message });
        }
      }
      return { precios, fallas };
    },
  };
}

export const subastasGanaderas = crearSubastasGanaderas();
