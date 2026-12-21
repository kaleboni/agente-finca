import jpeg from 'jpeg-js';
import { dentroDeHuella, medidasM, type Caja } from '../calculos/geometria.js';
import { aUtm, cajaUtm, leerVentana, type Escena, type Satelite } from './sentinel.js';

/** La foto de fondo más grande que se arma (cuadros por lado, 10 m cada uno: 8 km). */
export const FONDO_MAXIMO = 800;

/**
 * Qué imagen usar de fondo: primero una que ya se sabe limpia sobre la finca (en las lecturas del índice verde se vio casi
 * todo, `claras`); si no hay, la de menos nube entre las recientes. Siempre una que cubra el centro y traiga foto en color.
 */
export function elegirFondo(escenas: Escena[], claras: Map<string, number>, centro: [number, number]): Escena | null {
  const sirven = escenas.filter((e) => e.visual && dentroDeHuella(centro[0], centro[1], e.huella));
  const limpias = sirven.filter((e) => (claras.get(e.id) ?? 0) >= 90).sort((a, b) => b.fecha.localeCompare(a.fecha));
  if (limpias.length) return limpias[0];
  return [...sirven].sort((a, b) => a.nube - b.nube || b.fecha.localeCompare(a.fecha))[0] ?? null;
}

/**
 * Arma la foto en color real (la TCI de Sentinel-2, cuadros de 10 m) de una caja en grados, como JPEG en la cuadrícula del
 * mapa: la imagen viene en metros UTM, un poco girada respecto de las latitudes y longitudes, así que cada cuadro de la foto
 * nueva busca su color en la imagen (vecino más cercano). Para unos kilómetros, pasar de grados a UTM es casi lineal: se
 * proyectan las cuatro esquinas y lo de en medio se interpola.
 */
export async function fotoDeFondo(sat: Satelite, e: Escena, caja: Caja, senal?: AbortSignal): Promise<Buffer> {
  if (!e.visual) throw new Error('la imagen no trae foto en color');
  const tiff = await sat.abrir(e.visual.href, senal);
  const bandas = await leerVentana(tiff, cajaUtm(e.epsg, caja), senal, FONDO_MAXIMO);
  if (!bandas) throw new Error('la imagen no cubre la finca');
  if (bandas.length < 3) throw new Error('la foto en color no trae sus tres colores');
  const [r, g, b] = bandas;
  const { ancho: anchoM, alto: altoM } = medidasM(caja);
  const ancho = Math.max(1, Math.min(FONDO_MAXIMO, Math.ceil(anchoM / 10)));
  const alto = Math.max(1, Math.min(FONDO_MAXIMO, Math.ceil(altoM / 10)));
  const [no, ne, so, se] = aUtm(e.epsg, [[caja[0], caja[3]], [caja[2], caja[3]], [caja[0], caja[1]], [caja[2], caja[1]]]);
  const datos = Buffer.alloc(ancho * alto * 4);
  for (let j = 0; j < alto; j++) {
    const v = (j + 0.5) / alto;
    for (let i = 0; i < ancho; i++) {
      const u = (i + 0.5) / ancho;
      const x = (1 - v) * ((1 - u) * no[0] + u * ne[0]) + v * ((1 - u) * so[0] + u * se[0]);
      const y = (1 - v) * ((1 - u) * no[1] + u * ne[1]) + v * ((1 - u) * so[1] + u * se[1]);
      const col = Math.floor((x - r.x0) / r.resX);
      const fila = Math.floor((y - r.y0) / r.resY);
      const k = (j * ancho + i) * 4;
      if (col >= 0 && fila >= 0 && col < r.ancho && fila < r.alto) {
        const p = fila * r.ancho + col;
        datos[k] = r.valores[p];
        datos[k + 1] = g.valores[p];
        datos[k + 2] = b.valores[p];
      }
      datos[k + 3] = 255;
    }
  }
  return jpeg.encode({ data: datos, width: ancho, height: alto }, 82).data;
}
