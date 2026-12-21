/**
 * El dibujo de una zona en el mapa: un polígono GeoJSON de una sola orilla, en longitud y latitud (WGS84).
 * Sin PostGIS: con unas decenas de potreros por finca alcanza con revisar el dibujo y medirlo aquí.
 */

export type Punto = [number, number];

export interface Poligono {
  type: 'Polygon';
  coordinates: Punto[][];
}

/** [oeste, sur, este, norte] en grados. */
export type Caja = [number, number, number, number];

export const MAX_ESQUINAS = 1000;
export const AREA_MIN_HA = 0.01;
export const AREA_MAX_HA = 5000;
/** Costa Rica con la Isla del Coco y un margen: un dibujo fuera de aquí es un error (o un dedo que se fue). */
const CAJA_CR: Caja = [-87.6, 5.0, -82.3, 11.5];
/** El elipsoide WGS84 (el de los GPS): semieje mayor y excentricidad al cuadrado. */
const SEMIEJE = 6_378_137;
const E2 = 0.00669437999014;

export type Revision = { ok: true; poligono: Poligono; areaHa: number } | { ok: false; motivo: string };

const rad = (g: number) => (g * Math.PI) / 180;
const redondear7 = (n: number) => Math.round(n * 1e7) / 1e7;
const mismo = (a: Punto, b: Punto) => a[0] === b[0] && a[1] === b[1];

/**
 * Área de una orilla cerrada en m², sobre el elipsoide WGS84: alrededor del centro del dibujo, un grado de latitud y uno de
 * longitud miden lo que dicen los radios de curvatura de ese lugar, y con eso se usa la fórmula del cordón (shoelace).
 * Para una finca (unos km) el error es de centésimas de por ciento; una Tierra redonda con el radio del ecuador daría
 * 0,6 % de más a 10° de latitud.
 */
export function areaM2(anillo: Punto[]): number {
  const n = anillo.length - 1;
  if (n < 3) return 0;
  let lat0 = 0;
  let lon0 = 0;
  for (let i = 0; i < n; i++) {
    lon0 += anillo[i][0] / n;
    lat0 += anillo[i][1] / n;
  }
  const seno = Math.sin(rad(lat0));
  const w = Math.sqrt(1 - E2 * seno * seno);
  const normal = SEMIEJE / w; // radio en el sentido este-oeste
  const meridiano = (SEMIEJE * (1 - E2)) / (w * w * w); // radio en el sentido norte-sur
  const x = (p: Punto) => normal * Math.cos(rad(lat0)) * rad(p[0] - lon0);
  const y = (p: Punto) => meridiano * rad(p[1] - lat0);
  let doble = 0;
  for (let i = 0; i < n; i++) doble += x(anillo[i]) * y(anillo[i + 1]) - x(anillo[i + 1]) * y(anillo[i]);
  return Math.abs(doble) / 2;
}

export const areaHa = (p: Poligono): number => Math.round(areaM2(p.coordinates[0]) / 100) / 100;

/** Doble del área con signo en el plano: positiva si la orilla va contra las agujas del reloj. */
function areaConSigno(anillo: Punto[]): number {
  let s = 0;
  for (let i = 0; i < anillo.length - 1; i++) s += anillo[i][0] * anillo[i + 1][1] - anillo[i + 1][0] * anillo[i][1];
  return s;
}

const orientacion = (a: Punto, b: Punto, c: Punto) => {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(v) < 1e-18 ? 0 : Math.sign(v);
};
const enSegmento = (a: Punto, b: Punto, p: Punto) =>
  Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

/** Si dos tramos se tocan o se cruzan (incluye tocarse en una punta o encimarse). */
export function seCruzan(a: Punto, b: Punto, c: Punto, d: Punto): boolean {
  const o1 = orientacion(a, b, c);
  const o2 = orientacion(a, b, d);
  const o3 = orientacion(c, d, a);
  const o4 = orientacion(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && enSegmento(a, b, c)) || (o2 === 0 && enSegmento(a, b, d))
    || (o3 === 0 && enSegmento(c, d, a)) || (o4 === 0 && enSegmento(c, d, b));
}

/** Si alguna orilla cruza a otra que no es su vecina (un dibujo en forma de 8). */
function seCruzaSolo(anillo: Punto[]): boolean {
  const n = anillo.length - 1;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // la primera y la última orilla comparten la esquina de cierre
      if (seCruzan(anillo[i], anillo[i + 1], anillo[j], anillo[j + 1])) return true;
    }
  }
  return false;
}

const esNumero = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * Revisa un dibujo que llega de la app y lo deja limpio: redondeado a 7 decimales (un centímetro), sin esquinas
 * repetidas, cerrado y contra las agujas del reloj (como pide GeoJSON). Dice por qué no sirve, en palabras de la finca.
 */
export function revisarPoligono(g: unknown): Revision {
  const no = (motivo: string): Revision => ({ ok: false, motivo });
  if (!g || typeof g !== 'object' || (g as { type?: unknown }).type !== 'Polygon' || !Array.isArray((g as { coordinates?: unknown }).coordinates)) {
    return no('El dibujo no es un polígono.');
  }
  const orillas = (g as { coordinates: unknown[] }).coordinates;
  if (orillas.length !== 1 || !Array.isArray(orillas[0])) return no('Dibuje la zona con una sola orilla, sin huecos ni partes sueltas.');
  const crudo = orillas[0] as unknown[];
  if (crudo.length > MAX_ESQUINAS + 1) return no(`El dibujo tiene demasiadas esquinas (máximo ${MAX_ESQUINAS}).`);
  const anillo: Punto[] = [];
  for (const p of crudo) {
    if (!Array.isArray(p) || p.length < 2 || !esNumero(p[0]) || !esNumero(p[1])) return no('Una esquina del dibujo no tiene coordenadas.');
    const punto: Punto = [redondear7(p[0]), redondear7(p[1])];
    if (punto[0] < CAJA_CR[0] || punto[0] > CAJA_CR[2] || punto[1] < CAJA_CR[1] || punto[1] > CAJA_CR[3]) {
      return no('El dibujo queda fuera de Costa Rica.');
    }
    if (!anillo.length || !mismo(anillo[anillo.length - 1], punto)) anillo.push(punto);
  }
  if (anillo.length && !mismo(anillo[0], anillo[anillo.length - 1])) anillo.push(anillo[0]);
  if (anillo.length < 4) return no('Una zona necesita al menos 3 esquinas.');
  if (seCruzaSolo(anillo)) return no('Las orillas del dibujo se cruzan: mueva las esquinas para que no quede en forma de 8.');
  const area = areaM2(anillo);
  if (area / 10_000 < AREA_MIN_HA) return no('El dibujo es demasiado pequeño (menos de 100 m²).');
  if (area / 10_000 > AREA_MAX_HA) return no(`El dibujo es demasiado grande (más de ${AREA_MAX_HA.toLocaleString('es-CR')} ha).`);
  const ordenado = areaConSigno(anillo) < 0 ? [...anillo].reverse() : anillo;
  const poligono: Poligono = { type: 'Polygon', coordinates: [ordenado] };
  return { ok: true, poligono, areaHa: areaHa(poligono) };
}

/** La caja que encierra uno o varios dibujos. */
export function cajaDe(poligonos: Poligono[]): Caja {
  const c: Caja = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of poligonos) {
    for (const [x, y] of p.coordinates[0]) {
      c[0] = Math.min(c[0], x);
      c[1] = Math.min(c[1], y);
      c[2] = Math.max(c[2], x);
      c[3] = Math.max(c[3], y);
    }
  }
  return c;
}

/** Agranda una caja `m` metros por cada lado (aproximado: alcanza para márgenes de una finca). */
export function agrandar(c: Caja, m: number): Caja {
  const dLat = m / 111_320;
  const dLon = m / (111_320 * Math.cos(rad((c[1] + c[3]) / 2)));
  return [c[0] - dLon, c[1] - dLat, c[2] + dLon, c[3] + dLat];
}

/** Ancho y alto aproximados de una caja, en metros. */
export function medidasM(c: Caja): { ancho: number; alto: number } {
  return { ancho: (c[2] - c[0]) * 111_320 * Math.cos(rad((c[1] + c[3]) / 2)), alto: (c[3] - c[1]) * 111_320 };
}

/** Si un punto cae dentro de una orilla cerrada (rayo hacia la derecha). Sirve en grados o en metros. */
export function puntoDentro(x: number, y: number, anillo: Punto[]): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** Si un punto cae dentro de un GeoJSON Polygon o MultiPolygon (la huella de una imagen en el catálogo). */
export function dentroDeHuella(x: number, y: number, huella: unknown): boolean {
  const g = huella as { type?: string; coordinates?: unknown };
  const poligonos = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? (g.coordinates as unknown[]) : [];
  return poligonos.some((p) => Array.isArray(p) && Array.isArray(p[0]) && puntoDentro(x, y, p[0] as Punto[])
    && !(p as Punto[][]).slice(1).some((hueco) => puntoDentro(x, y, hueco)));
}
