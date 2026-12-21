/**
 * Arma el raster pequeño de prueba del índice verde (correr con `npx tsx test/datos/ndvi/armar.ts` desde mcp/).
 * Una cuadrícula de 20 × 20 cuadros de 10 m en UTM 16 norte (EPSG:32616), con esquina en (705000, 1156000), cerca de Cañas.
 * Cuatro potreros de 10 × 10 cuadros, cada uno con su caso:
 *   A (columnas 0–9, filas 0–9):   pasto verde, con una nube en 8 cuadros (arriba a la izquierda) que hay que enmascarar.
 *   B (columnas 10–19, filas 0–9): pasto verde tapado por nube en 60 de 100 cuadros: "sin dato".
 *   C (columnas 0–9, filas 10–19): mitad suelo pelado y mitad pasto, con una sombra de nube en 4 cuadros del pasto.
 *   D (columnas 10–19, filas 10–19): las 6 columnas de la derecha quedan fuera de la imagen (sin dato): "fuera".
 * Rojo e infrarrojo como los guarda Sentinel-2 (reflectancia = valor × 0,0001 − 0,1), la SCL en cuadros de 20 m y la foto en
 * color (TCI) de 3 bandas. También escribe la respuesta del catálogo con dos imágenes que apuntan a estos archivos.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeArrayBuffer } from 'geotiff';
import proj4 from 'proj4';

const aqui = dirname(fileURLToPath(import.meta.url));
const X0 = 705000;
const Y0 = 1156000;
const N = 20;
const geo = (res: number) => ({ ModelPixelScale: [res, res, 0], ModelTiepoint: [0, 0, 0, X0, Y0, 0], ProjectedCSTypeGeoKey: 32616, GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1 });

// Valores guardados (DN): pasto (NDVI 0,778), suelo (0,25), nube (0,014).
const PASTO = { rojo: 1500, nir: 5000 };
const SUELO = { rojo: 2500, nir: 3500 };
const NUBE = { rojo: 8000, nir: 8200 };

/** SCL de 20 m (10 × 10): columna y fila de 20 m. */
function scl(c: number, f: number): number {
  if (f >= 5 && c >= 7) return 0; // D: fuera de la imagen
  if (f === 0 && c <= 1) return 9; // A: nube alta (10 m: columnas 0–3, filas 0–1)
  if (f <= 2 && c >= 5) return 8; // B: nube media (10 m: columnas 10–19, filas 0–5)
  if (f === 6 && c === 3) return 3; // C: sombra de nube (10 m: columnas 6–7, filas 12–13)
  if (f >= 5 && c <= 1) return 5; // C: suelo sin vegetación (10 m: columnas 0–3)
  return 4;
}

const rojo = new Uint16Array(N * N);
const nir = new Uint16Array(N * N);
const tci = new Uint8Array(N * N * 3);
for (let f = 0; f < N; f++) {
  for (let c = 0; c < N; c++) {
    const i = f * N + c;
    const clase = scl(Math.floor(c / 2), Math.floor(f / 2));
    const enC = f >= 10 && c < 10;
    const suelo = enC && c < 5;
    const v = clase === 0 ? { rojo: 0, nir: 0 } : clase === 8 || clase === 9 ? NUBE : suelo ? SUELO : PASTO;
    rojo[i] = v.rojo;
    nir[i] = v.nir;
    const color = clase === 0 ? [0, 0, 0] : clase === 8 || clase === 9 ? [235, 235, 235] : suelo ? [150, 110, 70] : [60, 130, 50];
    tci.set(color, i * 3);
  }
}
const sclDatos = new Uint8Array(10 * 10);
for (let f = 0; f < 10; f++) {
  for (let c = 0; c < 10; c++) {
    // En C el suelo son las columnas 0–4 de 10 m; la celda de 20 m de las columnas 4–5 la SCL la clasifica como vegetación
    // (como pasa en las imágenes de verdad en la orilla de dos cosas): igual se cuenta, porque se cuentan vegetación y suelo.
    sclDatos[f * 10 + c] = scl(c, f);
  }
}

writeFileSync(join(aqui, 'B04.tif'), Buffer.from(writeArrayBuffer(rojo, { width: N, height: N, BitsPerSample: [16], SampleFormat: [1], ...geo(10) })));
writeFileSync(join(aqui, 'B08.tif'), Buffer.from(writeArrayBuffer(nir, { width: N, height: N, BitsPerSample: [16], SampleFormat: [1], ...geo(10) })));
writeFileSync(join(aqui, 'SCL.tif'), Buffer.from(writeArrayBuffer(sclDatos, { width: 10, height: 10, BitsPerSample: [8], SampleFormat: [1], ...geo(20) })));
writeFileSync(join(aqui, 'TCI.tif'), Buffer.from(writeArrayBuffer(tci, {
  width: N, height: N, BitsPerSample: [8, 8, 8], SamplesPerPixel: 3, PhotometricInterpretation: 2, PlanarConfiguration: 1, ...geo(10),
})));

// La respuesta del catálogo: la huella cubre la cuadrícula con margen.
const aGrados = proj4('+proj=utm +zone=16 +datum=WGS84 +units=m +no_defs', 'WGS84');
const [o, s] = aGrados.forward([X0 - 2000, Y0 - 2200]);
const [e, n] = aGrados.forward([X0 + 2200, Y0 + 2000]);
const huella = { type: 'Polygon', coordinates: [[[o, s], [e, s], [e, n], [o, n], [o, s]]] };
const base = 'https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com/sentinel-2-c1-l2a/16/P/FS/2026/12';
const banda = (id: string, archivo: string, reflectancia: boolean) => ({
  href: `${base}/${id}/${archivo}`,
  ...(reflectancia ? { 'raster:bands': [{ offset: -0.1, scale: 0.0001, nodata: 0, data_type: 'uint16' }] } : { 'raster:bands': [{ nodata: 0 }] }),
});
const item = (id: string, datetime: string, nube: number) => ({
  type: 'Feature', id, geometry: huella,
  properties: { datetime, 'eo:cloud_cover': nube, 'proj:code': 'EPSG:32616' },
  assets: { red: banda(id, 'B04.tif', true), nir: banda(id, 'B08.tif', true), scl: banda(id, 'SCL.tif', false), visual: banda(id, 'TCI.tif', false) },
});
const catalogo = {
  type: 'FeatureCollection',
  features: [
    item('S2A_T16PFS_20261220T161049_L2A', '2026-12-20T16:20:32.478000Z', 4.5),
    // Mucha nube en toda la imagen: la tarea ni la lee.
    item('S2C_T16PFS_20261218T161918_L2A', '2026-12-18T16:20:33.807000Z', 92),
    item('S2B_T16PFS_20261213T161600_L2A', '2026-12-13T16:20:35.439000Z', 5.7),
    // Una imagen cuyas bandas están en otro servidor: no se sigue.
    { ...item('S2B_T16PFS_20261212T161600_L2A', '2026-12-12T16:20:35.439000Z', 3),
      assets: { ...item('x', '2026-12-12T16:20:35Z', 3).assets, red: { href: 'https://ejemplo.com/B04.tif' } } },
  ],
};
writeFileSync(join(aqui, 'catalogo.json'), `${JSON.stringify(catalogo, null, 1)}\n`);
console.log('listo');
