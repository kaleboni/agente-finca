import { cajaDe, dentroDeHuella, type Poligono, type Punto } from '../calculos/geometria.js';
import { clasificarLectura, ndviDentro, verdeDeZona, type Banda, type Lectura, type VerdeDeZona } from '../calculos/ndvi.js';
import { aUtm, cajaUtm, leerVentana, VENTANA_MAXIMA, type Escena, type Satelite } from '../satelite/sentinel.js';
import type { Tx } from '../tipos.js';
import type { GeoTIFF } from 'geotiff';

export interface ZonaDibujada {
  id: string;
  nombre: string;
  tipo: string;
  geometria: Poligono;
}

/** Las zonas activas de la finca que ya tienen dibujo en el mapa. */
export async function zonasDibujadas(tx: Tx, empresaId: string): Promise<ZonaDibujada[]> {
  return (await tx.query<ZonaDibujada>(
    `select id, nombre, tipo, geometria from zonas where empresa_id = $1 and activa and geometria is not null order by nombre`, [empresaId])).rows;
}

export interface FilaNdvi {
  zonaId: string;
  fecha: string;
  escena: string;
  ndvi: number | null;
  pctValido: number;
  pixeles: number;
  estado: 'ok' | 'sin_dato';
}

/** Guarda lecturas; una zona no se lee dos veces de la misma imagen. Devuelve cuántas son nuevas. */
export async function guardarLecturas(tx: Tx, empresaId: string, filas: FilaNdvi[]): Promise<number> {
  if (!filas.length) return 0;
  return (await tx.query(
    `insert into ndvi_zonas (empresa_id, zona_id, fecha, escena, ndvi, pct_valido, pixeles, estado)
     select $1, z, f, e, n, p, x, s from unnest($2::uuid[], $3::date[], $4::text[], $5::numeric[], $6::numeric[], $7::int[], $8::text[])
       as l(z, f, e, n, p, x, s)
     on conflict (zona_id, escena) do nothing returning id`,
    [empresaId, filas.map((f) => f.zonaId), filas.map((f) => f.fecha), filas.map((f) => f.escena), filas.map((f) => f.ndvi),
      filas.map((f) => f.pctValido), filas.map((f) => f.pixeles), filas.map((f) => f.estado)],
  )).rows.length;
}

/** Qué imágenes ya se leyeron para cada zona desde una fecha. */
export async function escenasLeidas(tx: Tx, empresaId: string, desde: string): Promise<Map<string, Set<string>>> {
  const filas = (await tx.query<{ zona_id: string; escena: string }>(
    `select zona_id, escena from ndvi_zonas where empresa_id = $1 and fecha >= $2`, [empresaId, desde])).rows;
  const leidas = new Map<string, Set<string>>();
  for (const f of filas) leidas.set(f.zona_id, (leidas.get(f.zona_id) ?? new Set()).add(f.escena));
  return leidas;
}

/** Las lecturas de cada zona desde una fecha (hasta `hasta`, incluida). */
export async function lecturasDe(tx: Tx, empresaId: string, desde: string, hasta: string): Promise<Map<string, Lectura[]>> {
  const filas = (await tx.query<{ zona_id: string; fecha: string; ndvi: number | null; pct_valido: number; estado: 'ok' | 'sin_dato' }>(
    `select zona_id, fecha, ndvi, pct_valido, estado from ndvi_zonas where empresa_id = $1 and fecha between $2 and $3 order by fecha`,
    [empresaId, desde, hasta])).rows;
  const por = new Map<string, Lectura[]>();
  for (const f of filas) {
    por.set(f.zona_id, [...(por.get(f.zona_id) ?? []), { fecha: f.fecha, ndvi: f.ndvi === null ? null : Number(f.ndvi), pctValido: Number(f.pct_valido), estado: f.estado }]);
  }
  return por;
}

/** El verde de cada zona hoy (con 100 días de historia: la última lectura y su promedio de 90 días). */
export async function verdeDeEmpresa(tx: Tx, empresaId: string, hoy: string, desde: string): Promise<Map<string, VerdeDeZona>> {
  const por = await lecturasDe(tx, empresaId, desde, hoy);
  return new Map([...por].map(([zona, l]) => [zona, verdeDeZona(l)]));
}

const centro = (p: Poligono): Punto => {
  const c = cajaDe([p]);
  return [(c[0] + c[2]) / 2, (c[1] + c[3]) / 2];
};

/** Si el centro del dibujo cae donde la imagen tiene datos (si no, ni se lee). */
export const cubre = (e: Escena, z: ZonaDibujada) => dentroDeHuella(...centro(z.geometria), e.huella);

/**
 * Lee una imagen para unas zonas y devuelve qué guardar de cada una. Las tres bandas (rojo, infrarrojo y la capa de
 * nubes) se leen a la vez y solo en el pedazo de las zonas; si las zonas quedan lejos entre sí, se lee una por una.
 */
export async function leerEscena(sat: Satelite, e: Escena, zonas: ZonaDibujada[], senal?: AbortSignal): Promise<FilaNdvi[]> {
  if (e.rojo.escala !== e.nir.escala || e.rojo.desplazamiento !== e.nir.desplazamiento || e.rojo.nodata !== e.nir.nodata) {
    throw new Error('el rojo y el infrarrojo de la imagen no usan la misma escala');
  }
  const proyectadas = zonas.map((z) => ({ zona: z, anillo: aUtm(e.epsg, z.geometria.coordinates[0]) }));
  const cajaDeGrados = (zs: ZonaDibujada[]) => cajaUtm(e.epsg, cajaDe(zs.map((z) => z.geometria)));
  const cabe = (c: [number, number, number, number]) => c[2] - c[0] <= VENTANA_MAXIMA * 10 && c[3] - c[1] <= VENTANA_MAXIMA * 10;
  const juntas = cajaDeGrados(zonas);
  const grupos = cabe(juntas) ? [proyectadas] : proyectadas.filter((p) => cabe(cajaDeGrados([p.zona]))).map((p) => [p]);

  const abiertos = new Map<string, Promise<GeoTIFF>>();
  const abrir = (href: string) => {
    if (!abiertos.has(href)) abiertos.set(href, sat.abrir(href, senal));
    return abiertos.get(href)!;
  };
  const filas: FilaNdvi[] = [];
  for (const grupo of grupos) {
    const caja = grupo.length === proyectadas.length ? juntas : cajaDeGrados(grupo.map((g) => g.zona));
    const ventanas = await Promise.all([e.rojo, e.nir, e.scl].map(async (a) => leerVentana(await abrir(a.href), caja, senal)));
    if (ventanas.some((v) => v === null)) continue; // estas zonas quedan fuera de la imagen: no hay nada que guardar
    const [[rojo], [nir], [scl]] = ventanas as Banda[][];
    for (const { zona, anillo } of grupo) {
      const conteo = ndviDentro(anillo, rojo, nir, scl, e.rojo);
      const clase = clasificarLectura(conteo);
      if (clase === 'fuera') continue;
      filas.push({
        zonaId: zona.id, fecha: e.fecha, escena: e.id, ndvi: clase === 'ok' ? conteo.ndvi : null,
        pctValido: conteo.pctValido, pixeles: conteo.pixeles, estado: clase,
      });
    }
  }
  return filas;
}
