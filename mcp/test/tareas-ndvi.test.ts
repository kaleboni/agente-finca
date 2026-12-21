import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { ejecutarNdvi, ejecutarTareasDiarias } from '../src/dominio/tareas.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, zonaId } from './ayuda/db.js';
import { potreroDePrueba, satelitePrueba } from './ayuda/satelite.js';

let db: Db;
const HOY = '2026-12-21';
const dibujar = (nombre: string, letra: 'A' | 'B' | 'C' | 'D', empresa: string = IDS.biv) => db.transaccion(async (tx) => {
  await tx.query(`update zonas set geometria = $1 where empresa_id = $2 and nombre = $3`, [JSON.stringify(potreroDePrueba(letra)), empresa, nombre]);
});
const guardadas = () => db.transaccion(async (tx) => (await tx.query<{ zona: string; fecha: string; ndvi: string | null; estado: string }>(
  `select z.nombre as zona, n.fecha, n.ndvi, n.estado from ndvi_zonas n join zonas z on z.id = n.zona_id order by n.fecha desc, z.nombre`)).rows
  .map((f) => [f.zona, f.fecha, f.ndvi === null ? null : Number(f.ndvi), f.estado]));
const avisos = (u: keyof typeof IDS, tipo: string) => db.transaccion(async (tx) => (await tx.query<{ texto: string }>(
  `select texto from notificaciones where usuario_id = $1 and tipo = $2 order by creado_en`, [IDS[u], tipo])).rows.map((f) => f.texto));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('tarea del índice verde', () => {
  it('lee las imágenes nuevas de las zonas dibujadas y guarda por potrero el NDVI, el día y qué parte se vio', async () => {
    await dibujar('Bajo 1', 'A');
    await dibujar('Bajo 2', 'B');
    await dibujar('Panamá Afuera', 'C');
    await dibujar('Panamá Adentro', 'D');
    const sat = satelitePrueba();
    const r = await ejecutarNdvi(db, HOY, { satelite: sat });
    // La del 18 tiene 92 % de nube en toda la imagen: ni se lee. La del 12 apunta a otro servidor: no sirve.
    expect(r).toEqual({ empresas: 1, escenas: 2, lecturas: 6, sinDato: 2, pendientes: 0, fincasPendientes: 0, fallas: [], avisos: 0, fallidas: [] });
    expect(sat.buscados).toEqual([['2026-11-06', HOY]]);
    expect(await guardadas()).toEqual([
      ['Bajo 1', '2026-12-20', 0.778, 'ok'], ['Bajo 2', '2026-12-20', null, 'sin_dato'], ['Panamá Afuera', '2026-12-20', 0.503, 'ok'],
      ['Bajo 1', '2026-12-13', 0.778, 'ok'], ['Bajo 2', '2026-12-13', null, 'sin_dato'], ['Panamá Afuera', '2026-12-13', 0.503, 'ok'],
    ]);
    // Otra vez: nada nuevo y ni abre los archivos (Panamá Adentro queda fuera de la imagen, pero su centro sí cae en la huella).
    const otra = satelitePrueba();
    expect(await ejecutarNdvi(db, HOY, { satelite: otra })).toMatchObject({ escenas: 2, lecturas: 0 });
  });

  it('una zona que se dibuja después se lee también de las imágenes que ya se habían leído', async () => {
    await dibujar('Bajo 1', 'A');
    await ejecutarNdvi(db, HOY, { satelite: satelitePrueba() });
    await dibujar('Panamá Afuera', 'C');
    const sat = satelitePrueba();
    expect(await ejecutarNdvi(db, HOY, { satelite: sat })).toMatchObject({ escenas: 2, lecturas: 2 });
    expect((await guardadas()).filter((f) => f[0] === 'Panamá Afuera')).toHaveLength(2);
  });

  it('sin zonas dibujadas no busca nada; una zona inactiva no se lee', async () => {
    const sat = satelitePrueba();
    expect(await ejecutarNdvi(db, HOY, { satelite: sat })).toMatchObject({ empresas: 0, escenas: 0 });
    await dibujar('Bajo 1', 'A');
    await db.transaccion((tx) => tx.query(`update zonas set activa = false where nombre = 'Bajo 1'`));
    expect(await ejecutarNdvi(db, HOY, { satelite: sat })).toMatchObject({ empresas: 0 });
    expect(sat.buscados).toEqual([]);
  });

  it('si se acaba el tiempo, lo que falta queda para la próxima corrida', async () => {
    await dibujar('Bajo 1', 'A');
    let t = 0;
    const r = await ejecutarNdvi(db, HOY, { satelite: satelitePrueba(), presupuestoMs: 13_000, reloj: () => (t += 3_000) });
    expect(r).toMatchObject({ escenas: 1, pendientes: 1 });
    expect(await ejecutarNdvi(db, HOY, { satelite: satelitePrueba() })).toMatchObject({ escenas: 1, lecturas: 1, pendientes: 0 });
  });

  it('la búsqueda en el catálogo también cuenta en el tiempo: sin tiempo, la finca queda para la próxima corrida', async () => {
    await dibujar('Bajo 1', 'A');
    let t = 0;
    const sat = satelitePrueba();
    const r = await ejecutarNdvi(db, HOY, { satelite: sat, presupuestoMs: 6_000, reloj: () => (t += 3_000) });
    expect(r).toMatchObject({ escenas: 0, fincasPendientes: 1, fallas: [], avisos: 0 });
    expect(sat.buscados).toEqual([]);
  });

  it('si no pudo leer nada, le avisa al dueño (una vez por semana) y no guarda nada', async () => {
    await dibujar('Bajo 1', 'A');
    const r = await ejecutarNdvi(db, HOY, { satelite: satelitePrueba({ fallarBuscar: true }) });
    expect(r).toMatchObject({ escenas: 0, lecturas: 0, avisos: 1, fallas: [{ donde: 'BIV, catálogo de imágenes', error: 'el catálogo de imágenes contestó 503' }] });
    expect(await avisos('dueno', 'ndvi_falla')).toEqual([
      'No pude leer las imágenes del satélite para el mapa de potreros: BIV, catálogo de imágenes (el catálogo de imágenes contestó 503). '
      + 'No se guardó nada nuevo; la próxima corrida lo vuelve a intentar.',
    ]);
    for (const u of ['admin', 'contador', 'peon'] as const) expect(await avisos(u, 'ndvi_falla')).toEqual([]);
    expect(await ejecutarNdvi(db, '2026-12-24', { satelite: satelitePrueba({ fallarAbrir: true }) })).toMatchObject({ avisos: 0, fallas: [{}, {}] });
    expect(await guardadas()).toEqual([]);
  });

  it('una finca que falla no frena a la otra', async () => {
    await dibujar('Bajo 1', 'A');
    await dibujar('Potrero Uno', 'C', IDS.otra);
    // La finca OTRA tiene un dibujo que la base guardó pero con una coordenada que no se puede proyectar.
    await db.transaccion((tx) => tx.query(`update zonas set geometria = jsonb_set(geometria, '{coordinates,0,1}', '["x", 10]') where empresa_id = $1`, [IDS.otra]));
    const r = await ejecutarNdvi(db, HOY, { satelite: satelitePrueba() });
    expect(r).toMatchObject({ empresas: 2, lecturas: 2, fallidas: [] });
    expect(r.fallas).toEqual([{ donde: 'OTRA, zona Potrero Uno', error: 'el dibujo no sirve: Una esquina del dibujo no tiene coordenadas.' }]);
    // A su dueño le llega un aviso que dice que el problema es el dibujo (no las imágenes), con qué zona corregir.
    expect(await avisos('dueno2', 'ndvi_falla')).toEqual([
      'Hay que corregir en el mapa de potreros el dibujo de Potrero Uno (Una esquina del dibujo no tiene coordenadas): no se leyó.',
    ]);
    expect(await avisos('dueno', 'ndvi_falla')).toEqual([]);
  });
});

describe('avisos de verde con los de cada mañana', () => {
  it('el potrero que perdió verde contra su promedio avisa al dueño, al administrador y al peón; no al contador; y una sola vez', async () => {
    const bajo1 = await zonaId(db, IDS.biv, 'Bajo 1');
    await db.transaccion(async (tx) => {
      for (const [fecha, ndvi] of [['2026-10-20', 0.7], ['2026-11-01', 0.72], ['2026-11-15', 0.68], ['2026-12-01', 0.7], ['2026-12-18', 0.45]] as const) {
        await tx.query(`insert into ndvi_zonas (empresa_id, zona_id, fecha, escena, ndvi, pct_valido, pixeles, estado) values ($1, $2, $3, $4, $5, 95, 100, 'ok')`,
          [IDS.biv, bajo1, fecha, `S2_${fecha}`, ndvi]);
      }
    });
    await ejecutarTareasDiarias(db, HOY);
    await ejecutarTareasDiarias(db, '2026-12-22');
    const texto = 'Bajo 1 perdió verde: el satélite lo vio en 0,45 (regular) el 18/12/2026, cuando lo normal ahí es 0,70. Revise si está sobrepastoreado o le falta agua.';
    for (const u of ['dueno', 'admin', 'peon'] as const) expect(await avisos(u, 'ndvi_bajo')).toEqual([texto]);
    expect(await avisos('contador', 'ndvi_bajo')).toEqual([]);
  });
});

describe('ruta de la tarea', () => {
  let servidor: Server;
  afterAll(() => servidor?.close());

  it('pide el secreto de servicio', async () => {
    servidor = crearApp({ db, verificar: crearVerificador({ secreto: 'x'.repeat(32) }), tareasSecreto: 'secreto-tareas', satelite: satelitePrueba() });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/tareas/ndvi`;
    expect((await fetch(url, { method: 'POST' })).status).toBe(401);
    await dibujar('Bajo 1', 'A');
    const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer secreto-tareas', 'Content-Type': 'application/json' }, body: JSON.stringify({ hoy: HOY }) });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ empresas: 1, escenas: 2, lecturas: 2 });
  });
});
