import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromArrayBuffer } from 'geotiff';
import type { Poligono, Punto } from '../../src/calculos/geometria.js';
import { aGrados, leerEscenas, type Escena, type Satelite } from '../../src/satelite/sentinel.js';

const DATOS = join(dirname(fileURLToPath(import.meta.url)), '..', 'datos', 'ndvi');
export const CATALOGO = JSON.parse(readFileSync(join(DATOS, 'catalogo.json'), 'utf8')) as unknown;

/** Los cuatro potreros del raster de prueba (cuadrados de 100 m en UTM 16 norte), como los dibujaría la app. */
const CUADROS: Record<'A' | 'B' | 'C' | 'D', [number, number]> = {
  A: [705000, 1155900], B: [705100, 1155900], C: [705000, 1155800], D: [705100, 1155800],
};
export function potreroDePrueba(letra: keyof typeof CUADROS): Poligono {
  const [x, y] = CUADROS[letra];
  const anillo = aGrados(32616, [[x, y], [x + 100, y], [x + 100, y + 100], [x, y + 100], [x, y]] as Punto[]);
  return { type: 'Polygon', coordinates: [anillo.map(([lon, lat]) => [Math.round(lon * 1e7) / 1e7, Math.round(lat * 1e7) / 1e7] as Punto)] };
}

/**
 * Un satélite de prueba: el catálogo guardado (filtrado por fechas) y los GeoTIFF del raster de prueba, sin internet.
 * Anota qué se buscó y qué archivos se abrieron; `fallarBuscar` / `fallarAbrir` simulan que se cae.
 */
export function satelitePrueba(o: { escenas?: Escena[]; fallarBuscar?: boolean; fallarAbrir?: boolean } = {}): Satelite & { buscados: string[][]; abiertos: string[] } {
  const buscados: string[][] = [];
  const abiertos: string[] = [];
  return {
    buscados,
    abiertos,
    buscar: async (_caja, desde, hasta) => {
      buscados.push([desde, hasta]);
      if (o.fallarBuscar) throw new Error('el catálogo de imágenes contestó 503');
      return (o.escenas ?? leerEscenas(CATALOGO)).filter((e) => e.fecha >= desde && e.fecha <= hasta);
    },
    abrir: async (href) => {
      abiertos.push(href);
      if (o.fallarAbrir) throw new Error('se cortó la conexión');
      const archivo = readFileSync(join(DATOS, href.split('/').at(-1)!));
      return fromArrayBuffer(archivo.buffer.slice(archivo.byteOffset, archivo.byteOffset + archivo.byteLength));
    },
  };
}
