import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import jpeg from 'jpeg-js';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { cajaDeFondo } from '../src/rutas/mapa.js';
import { crearDbPrueba, IDS, sembrar, zonaId } from './ayuda/db.js';
import { potreroDePrueba, satelitePrueba } from './ayuda/satelite.js';

const SECRETO = 'secreto-app-de-prueba-bien-largo';
let db: Db;
let servidor: Server;
let url: string;
let bajo1: string;
const sat = satelitePrueba();

const tokenDe = (u: keyof typeof IDS) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' })
  .setSubject(IDS[u]).setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(SECRETO));

async function pedir(ruta: string, u: keyof typeof IDS, o: { method?: string; body?: unknown; empresa?: string } = {}) {
  const r = await fetch(`${url}${ruta}`, {
    method: o.method ?? 'GET',
    headers: { Authorization: `Bearer ${await tokenDe(u)}`, 'X-Empresa': o.empresa ?? (u === 'dueno2' ? IDS.otra : IDS.biv), ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
  });
  return r;
}
const json = async (r: Response) => ({ estado: r.status, cuerpo: await r.json() });

beforeAll(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  bajo1 = await zonaId(db, IDS.biv, 'Bajo 1');
  servidor = crearApp({ db, verificar: crearVerificador({ secreto: SECRETO }), satelite: sat, llaveMapa: 'llave-de-prueba', hoy: () => '2026-12-21' });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => servidor.close());

describe('dibujar zonas en el mapa', () => {
  it('el dueño guarda el dibujo de una zona; le vuelve limpio y con su área', async () => {
    const r = await json(await pedir(`/zonas/${bajo1}/geometria`, 'dueno', { method: 'PUT', body: { geometria: potreroDePrueba('A') } }));
    expect(r.estado).toBe(200);
    expect(r.cuerpo).toMatchObject({ id: bajo1, nombre: 'Bajo 1', geometria: { type: 'Polygon' } });
    expect(r.cuerpo.areaHa).toBeCloseTo(1, 1);
  });

  it('el administrador también; el peón y el contador no, y lo dice', async () => {
    expect((await pedir(`/zonas/${bajo1}/geometria`, 'admin', { method: 'PUT', body: { geometria: potreroDePrueba('A') } })).status).toBe(200);
    for (const u of ['peon', 'contador'] as const) {
      expect(await json(await pedir(`/zonas/${bajo1}/geometria`, u, { method: 'PUT', body: { geometria: potreroDePrueba('B') } })))
        .toEqual({ estado: 403, cuerpo: { error: 'Solo el dueño y el administrador dibujan las zonas en el mapa. No se guardó nada.' } });
    }
  });

  it('un dibujo inválido no se guarda y dice por qué, en palabras de la finca', async () => {
    const [a, b, c, d] = potreroDePrueba('A').coordinates[0];
    const ocho = { type: 'Polygon', coordinates: [[a, c, b, d, a]] };
    expect(await json(await pedir(`/zonas/${bajo1}/geometria`, 'dueno', { method: 'PUT', body: { geometria: ocho } }))).toEqual({
      estado: 400, cuerpo: { error: 'Las orillas del dibujo se cruzan: mueva las esquinas para que no quede en forma de 8. No se guardó nada.' },
    });
    expect((await json(await pedir(`/zonas/${bajo1}/geometria`, 'dueno', { method: 'PUT', body: {} }))).cuerpo.error).toBe('Falta el dibujo de la zona. No se guardó nada.');
    // Lo guardado antes sigue igual.
    const zona = (await json(await pedir('/mapa', 'dueno'))).cuerpo.zonas.find((z: { id: string }) => z.id === bajo1);
    expect(zona.geometria.coordinates[0]).toHaveLength(5);
  });

  it('no toca zonas de otra finca ni ids raros', async () => {
    const deOtra = await zonaId(db, IDS.otra, 'Potrero Uno');
    expect((await pedir(`/zonas/${deOtra}/geometria`, 'dueno', { method: 'PUT', body: { geometria: potreroDePrueba('A') } })).status).toBe(404);
    expect((await pedir('/zonas/no-es-un-id/geometria', 'dueno', { method: 'PUT', body: { geometria: potreroDePrueba('A') } })).status).toBe(404);
    const otra = await db.transaccion(async (tx) => (await tx.query<{ geometria: unknown }>(`select geometria from zonas where id = $1`, [deOtra])).rows[0]);
    expect(otra.geometria).toBeNull();
  });

  it('al cambiar el dibujo se borra el verde viejo y lo dice; el mismo dibujo lo deja', async () => {
    const z = await zonaId(db, IDS.biv, 'Panamá Afuera');
    const guardar = async (g: unknown) => (await json(await pedir(`/zonas/${z}/geometria`, 'admin', { method: 'PUT', body: { geometria: g } }))).cuerpo;
    expect((await guardar(potreroDePrueba('C'))).verdeBorrado).toBe(false);
    const leer = () => db.transaccion((tx) => tx.query(
      `insert into ndvi_zonas (empresa_id, zona_id, fecha, escena, ndvi, pct_valido, pixeles, estado) values ($1, $2, '2026-12-20', 'S2A_Y', 0.6, 90, 100, 'ok')`, [IDS.biv, z]));
    const cuantas = async () => (await db.transaccion((tx) => tx.query(`select 1 from ndvi_zonas where zona_id = $1`, [z]))).rows.length;
    await leer();
    expect((await guardar(potreroDePrueba('C'))).verdeBorrado).toBe(false);
    expect(await cuantas()).toBe(1);
    expect((await guardar(potreroDePrueba('D'))).verdeBorrado).toBe(true);
    expect(await cuantas()).toBe(0);
  });

  it('con null se borra el dibujo', async () => {
    const c = await zonaId(db, IDS.biv, 'Bajo 2');
    await pedir(`/zonas/${c}/geometria`, 'dueno', { method: 'PUT', body: { geometria: potreroDePrueba('B') } });
    expect((await json(await pedir(`/zonas/${c}/geometria`, 'dueno', { method: 'PUT', body: { geometria: null } }))).cuerpo).toMatchObject({ geometria: null, areaHa: null });
  });
});

describe('el mapa', () => {
  it('trae las zonas activas con su dibujo, su verde y su área; el peón lo ve pero no dibuja', async () => {
    await db.transaccion((tx) => tx.query(
      `insert into ndvi_zonas (empresa_id, zona_id, fecha, escena, ndvi, pct_valido, pixeles, estado) values ($1, $2, '2026-12-20', 'S2A_X', 0.778, 92, 100, 'ok')`,
      [IDS.biv, bajo1]));
    const dueno = (await json(await pedir('/mapa', 'dueno'))).cuerpo;
    expect(dueno).toMatchObject({ puedeDibujar: true, llaveEsri: 'llave-de-prueba', epoca: { epoca: 'seca', momento: 'entrada de la seca' } });
    const z = dueno.zonas.find((x: { id: string }) => x.id === bajo1);
    expect(z).toMatchObject({ nombre: 'Bajo 1', tipo: 'potrero', nivel: 'muy verde', verde: { ultima: { fecha: '2026-12-20', ndvi: 0.778 }, comparado: 'sin_historia' } });
    expect(dueno.centro[0]).toBeCloseTo(-85.11, 1);
    expect(dueno.zonas.find((x: { nombre: string }) => x.nombre === 'Chiquero')).toMatchObject({ geometria: null, areaHa: null, verde: null });
    const peon = await pedir('/mapa', 'peon');
    expect(peon.headers.get('cache-control')).toBe('no-store');
    expect((await peon.json()).puedeDibujar).toBe(false);
  });

  it('sin nada dibujado ni ubicación guardada, el centro va vacío', async () => {
    expect((await json(await pedir('/mapa', 'dueno2'))).cuerpo).toMatchObject({ centro: null, zonas: [{ nombre: 'Potrero Uno', geometria: null }] });
  });
});

describe('foto de fondo', () => {
  it('arma la foto del satélite alrededor de lo dibujado y dice qué caja cubre y de qué día es', async () => {
    const r = await pedir('/mapa/fondo', 'peon');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect(r.headers.get('x-fecha')).toBe('2026-12-20');
    expect(r.headers.get('cache-control')).toBe('private, max-age=43200');
    const caja = JSON.parse(r.headers.get('x-caja')!) as number[];
    expect(caja).toHaveLength(4);
    const img = jpeg.decode(new Uint8Array(await r.arrayBuffer()), { useTArray: true });
    expect(img.width).toBeGreaterThanOrEqual(200);
    // La segunda vez no vuelve a leer la imagen.
    const abiertos = sat.abiertos.length;
    expect((await pedir('/mapa/fondo', 'dueno')).status).toBe(200);
    expect(sat.abiertos.length).toBe(abiertos);
  });

  it('sin dibujos ni ubicación pide la ubicación; con la del teléfono (en el cuerpo, no en la dirección) arma la foto; fuera de Costa Rica no', async () => {
    expect(await json(await pedir('/mapa/fondo', 'dueno2'))).toEqual({
      estado: 404, cuerpo: { error: 'La finca todavía no tiene ubicación: use «Mi ubicación» en el mapa o pídale al agente que la guarde.' },
    });
    const [lon, lat] = potreroDePrueba('A').coordinates[0][0];
    expect((await pedir('/mapa/fondo', 'dueno2', { method: 'POST', body: { lat, lon } })).status).toBe(200);
    expect((await json(await pedir('/mapa/fondo', 'dueno2', { method: 'POST', body: { lat: 40.7, lon: -74 } }))).cuerpo.error).toBe('Esa ubicación no queda en Costa Rica.');
    expect((await pedir('/mapa/fondo', 'dueno2', { method: 'POST', body: { lat: 'x', lon: -85 } })).status).toBe(400);
    // En la dirección no se lee la ubicación.
    expect((await pedir(`/mapa/fondo?lat=${lat}&lon=${lon}`, 'dueno2')).status).toBe(404);
  });

  it('la caja del fondo: entre 2 y 8 km por lado', () => {
    const chico = cajaDeFondo([potreroDePrueba('A')], null)!;
    expect((chico[3] - chico[1]) * 111_320).toBeCloseTo(2000, -2);
    expect(cajaDeFondo([], null)).toBeNull();
    const lejos = { type: 'Polygon' as const, coordinates: [potreroDePrueba('A').coordinates[0].map(([x, y]) => [x + 0.2, y] as [number, number])] };
    const grande = cajaDeFondo([potreroDePrueba('A'), lejos], null)!;
    expect((grande[3] - grande[1]) * 111_320).toBeLessThanOrEqual(8000);
  });
});
