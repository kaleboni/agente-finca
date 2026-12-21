import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { cajaDe, medidasM } from '../src/calculos/geometria.js';
import { ndviDentro } from '../src/calculos/ndvi.js';
import { leerEscena, type ZonaDibujada } from '../src/dominio/ndvi.js';
import { elegirFondo, fotoDeFondo } from '../src/satelite/fondo.js';
import { abrirTiffRemoto, aGrados, aUtm, cajaUtm, leerEscenas, leerVentana } from '../src/satelite/sentinel.js';
import { CATALOGO, potreroDePrueba, satelitePrueba } from './ayuda/satelite.js';

const escenas = leerEscenas(CATALOGO);
const zona = (letra: 'A' | 'B' | 'C' | 'D'): ZonaDibujada => ({ id: `zona-${letra}`, nombre: `Potrero ${letra}`, tipo: 'potrero', geometria: potreroDePrueba(letra) });

describe('catálogo de imágenes', () => {
  it('lee las imágenes del catálogo: día en Costa Rica, nube, proyección y cómo pasar a reflectancia', () => {
    expect(escenas.map((e) => [e.id, e.fecha, e.nube])).toEqual([
      ['S2A_T16PFS_20261220T161049_L2A', '2026-12-20', 4.5],
      ['S2C_T16PFS_20261218T161918_L2A', '2026-12-18', 92],
      ['S2B_T16PFS_20261213T161600_L2A', '2026-12-13', 5.7],
    ]);
    expect(escenas[0]).toMatchObject({ epsg: 32616, rojo: { escala: 0.0001, desplazamiento: -0.1, nodata: 0 }, scl: { escala: 1, desplazamiento: 0 } });
    expect(escenas[0].visual?.href).toMatch(/TCI\.tif$/);
  });

  it('no sigue direcciones de otros servidores ni imágenes incompletas o con datos raros', () => {
    const base = (CATALOGO as { features: Record<string, unknown>[] }).features[0];
    const con = (cambio: Record<string, unknown>) => leerEscenas({ features: [{ ...base, ...cambio }] });
    expect(con({})).toHaveLength(1);
    const assets = base.assets as Record<string, { href: string }>;
    expect(con({ assets: { ...assets, nir: { href: 'http://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com/B08.tif' } } })).toEqual([]);
    expect(con({ assets: { ...assets, scl: { href: 'https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com.ejemplo.com/SCL.tif' } } })).toEqual([]);
    expect(con({ assets: { ...assets, scl: undefined } })).toEqual([]);
    expect(con({ id: '../../otra' })).toEqual([]);
    expect(con({ properties: { datetime: 'ayer', 'proj:code': 'EPSG:32616' } })).toEqual([]);
    expect(con({ properties: { datetime: '2026-12-20T16:20:32Z', 'proj:code': 'EPSG:4326' } })).toEqual([]);
    // Sin foto en color, igual sirve para el índice verde.
    expect(con({ assets: { ...assets, visual: { href: 'https://ejemplo.com/TCI.tif' } } })[0].visual).toBeNull();
    expect(() => leerEscenas({ type: 'Error' })).toThrow('no contestó lo esperado');
  });

  it('pasa de grados a UTM y de vuelta sin perder un centímetro', () => {
    const p = aGrados(32616, [[705000, 1156000]]);
    const [x, y] = aUtm(32616, p)[0];
    expect(x).toBeCloseTo(705000, 2);
    expect(y).toBeCloseTo(1156000, 2);
    expect(p[0][0]).toBeCloseTo(-85.11, 1);
    expect(p[0][1]).toBeCloseTo(10.45, 1);
  });
});

describe('índice verde sobre el raster de prueba', () => {
  it('enmascara nubes y sombras con la SCL y promedia solo lo que se vio', async () => {
    const sat = satelitePrueba();
    const anillo = aUtm(32616, potreroDePrueba('A').coordinates[0]);
    const e = escenas[0];
    const cajaA = cajaUtm(32616, cajaDe([potreroDePrueba('A')]));
    const [[rojo], [nir], [scl]] = (await Promise.all([e.rojo, e.nir, e.scl].map(async (a) => leerVentana(await sat.abrir(a.href), cajaA))))!.map((v) => v!);
    // Lejos de la imagen no hay ventana.
    expect(await leerVentana(await sat.abrir(e.rojo.href), [800000, 1000000, 800100, 1000100])).toBeNull();
    expect(scl.resX).toBe(20);
    const c = ndviDentro(anillo, rojo, nir, scl, e.rojo);
    // 100 cuadros; 8 tapados por nube: el promedio es el del pasto (0,778), no el que daría contando la nube (0,717).
    expect(c).toEqual({ pixeles: 100, sinCobertura: 0, validos: 92, ndvi: 0.778, pctValido: 92 });
  });

  it('cada potrero sale con su caso: limpio, tapado por nube (sin dato), mezclado con sombra, y fuera de la imagen', async () => {
    const filas = await leerEscena(satelitePrueba(), escenas[0], [zona('A'), zona('B'), zona('C'), zona('D')]);
    expect(filas).toEqual([
      { zonaId: 'zona-A', fecha: '2026-12-20', escena: escenas[0].id, ndvi: 0.778, pctValido: 92, pixeles: 100, estado: 'ok' },
      // Nube en 60 de 100: no es pasto malo, es sin dato.
      { zonaId: 'zona-B', fecha: '2026-12-20', escena: escenas[0].id, ndvi: null, pctValido: 40, pixeles: 100, estado: 'sin_dato' },
      // 50 de suelo (0,25) y 46 de pasto (4 bajo sombra): (50 × 0,25 + 46 × 0,778) / 96.
      { zonaId: 'zona-C', fecha: '2026-12-20', escena: escenas[0].id, ndvi: 0.503, pctValido: 96, pixeles: 100, estado: 'ok' },
      // D: 60 de 100 cuadros quedan fuera de la imagen: no se guarda nada (no es nube).
    ]);
  });

  it('lee las tres bandas una vez aunque las zonas estén lejos entre sí (lee zona por zona)', async () => {
    const sat = satelitePrueba();
    const lejos: ZonaDibujada = { ...zona('A'), id: 'lejos', geometria: { type: 'Polygon', coordinates: [potreroDePrueba('A').coordinates[0].map(([x, y]) => [x + 0.04, y] as [number, number])] } };
    const filas = await leerEscena(sat, escenas[0], [zona('A'), lejos]);
    // La zona lejana queda fuera del raster de prueba: no se guarda.
    expect(filas.map((f) => f.zonaId)).toEqual(['zona-A']);
    expect(sat.abiertos.filter((h) => h.endsWith('B04.tif'))).toHaveLength(1);
  });

  it('si el rojo y el infrarrojo no usan la misma escala, no inventa números', async () => {
    const rara = { ...escenas[0], nir: { ...escenas[0].nir, desplazamiento: 0 } };
    await expect(leerEscena(satelitePrueba(), rara, [zona('A')])).rejects.toThrow('misma escala');
  });
});

describe('foto de fondo del mapa', () => {
  it('elige una imagen que ya se sabe limpia sobre la finca; si no, la de menos nube', () => {
    const centro = aGrados(32616, [[705100, 1155900]])[0];
    expect(elegirFondo(escenas, new Map(), centro)?.id).toBe('S2A_T16PFS_20261220T161049_L2A');
    expect(elegirFondo(escenas, new Map([['S2B_T16PFS_20261213T161600_L2A', 97]]), centro)?.id).toBe('S2B_T16PFS_20261213T161600_L2A');
    expect(elegirFondo(escenas, new Map(), [-84, 9])).toBeNull();
  });

  it('arma un JPEG en la cuadrícula del mapa con los colores de la imagen', async () => {
    const [o, s] = aGrados(32616, [[705010, 1155810]])[0];
    const [e, n] = aGrados(32616, [[705190, 1155990]])[0];
    const foto = await fotoDeFondo(satelitePrueba(), escenas[0], [o, s, e, n]);
    const img = jpeg.decode(foto, { useTArray: true });
    // Un cuadro de la foto por cada 10 m (unos 180 m por lado).
    const m = medidasM([o, s, e, n]);
    expect([img.width, img.height]).toEqual([Math.ceil(m.ancho / 10), Math.ceil(m.alto / 10)]);
    // Abajo a la izquierda es suelo (café); arriba a la derecha, nube (blanco).
    const color = (x: number, y: number) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));
    const [r, , b] = color(1, img.height - 2);
    expect(r).toBeGreaterThan(b + 40);
    expect(Math.min(...color(img.width - 2, 1))).toBeGreaterThan(200);
  });
});

describe('bajar las fotos de verdad (por pedazos, sin seguir redirecciones)', () => {
  it('lee la ventana pidiendo solo rangos de bytes; una redirección a otro servidor se corta', async () => {
    const tif = readFileSync(new URL('./datos/ndvi/B04.tif', import.meta.url));
    const rangos: string[] = [];
    const servidor = createServer((req, res) => {
      if (req.url === '/redirige.tif') {
        // Redirige a la foto buena del mismo servidor: si se siguiera, se leería sin error.
        res.writeHead(302, { Location: `http://${req.headers.host}/B04.tif` }).end();
        return;
      }
      const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
      if (!m) {
        res.writeHead(416).end();
        return;
      }
      rangos.push(m[0]);
      const [a, b] = [Number(m[1]), Math.min(Number(m[2]), tif.length - 1)];
      res.writeHead(206, { 'Content-Range': `bytes ${a}-${b}/${tif.length}`, 'Content-Length': b - a + 1 }).end(tif.subarray(a, b + 1));
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    try {
      const imagen = await abrirTiffRemoto(`${base}/B04.tif`);
      const bandas = await leerVentana(imagen, [705000, 1155800, 705100, 1155900]);
      expect(bandas?.[0].valores.length).toBeGreaterThan(0);
      expect(rangos.length).toBeGreaterThan(0);
      await expect(abrirTiffRemoto(`${base}/redirige.tif`)).rejects.toThrow();
    } finally {
      servidor.close();
    }
  });
});
