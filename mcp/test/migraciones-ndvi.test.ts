import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, zonaId } from './ayuda/db.js';
import { potreroDePrueba } from './ayuda/satelite.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);
const lectura = (tx: Tx, zona: string, o: { escena?: string; estado?: string; ndvi?: number | null; empresa?: string } = {}) => tx.query(
  `insert into ndvi_zonas (empresa_id, zona_id, fecha, escena, ndvi, pct_valido, pixeles, estado) values ($1, $2, '2026-12-20', $3, $4, 92, 100, $5)`,
  [o.empresa ?? IDS.biv, zona, o.escena ?? 'S2A_T16PFS_20261220T161049_L2A', o.ndvi === undefined ? 0.778 : o.ndvi, o.estado ?? 'ok']);
const lecturas = (u: string) => como(u, async (tx) => (await tx.query<{ ndvi: string }>(`select ndvi from ndvi_zonas`)).rows.map((f) => Number(f.ndvi)));
const huella = (tabla: string) => db.transaccion(async (tx) => (await tx.query<{ accion: string }>(
  `select accion from auditoria where tabla = $1 order by id`, [tabla])).rows.map((f) => f.accion));

let bajo1: string;
beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  bajo1 = await zonaId(db, IDS.biv, 'Bajo 1');
});

describe('índice verde en la base', () => {
  it('las lecturas las escribe la tarea; las ve toda la finca (también el peón), pero no otra finca', async () => {
    await db.transaccion((tx) => lectura(tx, bajo1));
    for (const u of [IDS.dueno, IDS.admin, IDS.contador, IDS.peon]) expect(await lecturas(u)).toEqual([0.778]);
    expect(await lecturas(IDS.dueno2)).toEqual([]);
  });

  it('nadie las escribe, cambia ni borra desde la app o el agente, ni el dueño', async () => {
    await expect(como(IDS.dueno, (tx) => lectura(tx, bajo1))).rejects.toThrow(/permission denied/);
    await db.transaccion((tx) => lectura(tx, bajo1));
    await expect(como(IDS.dueno, (tx) => tx.query(`update ndvi_zonas set ndvi = 0.1`))).rejects.toThrow(/permission denied/);
    await expect(como(IDS.dueno, (tx) => tx.query(`delete from ndvi_zonas`))).rejects.toThrow(/permission denied/);
    expect(await lecturas(IDS.dueno)).toEqual([0.778]);
  });

  it('una lectura sin dato no lleva número, una con dato sí; la misma zona no se lee dos veces de la misma imagen', async () => {
    await expect(db.transaccion((tx) => lectura(tx, bajo1, { estado: 'sin_dato' }))).rejects.toThrow(/ndvi_zonas_valor/);
    await expect(db.transaccion((tx) => lectura(tx, bajo1, { ndvi: null }))).rejects.toThrow(/ndvi_zonas_valor/);
    await expect(db.transaccion((tx) => lectura(tx, bajo1, { ndvi: 1.5 }))).rejects.toThrow();
    await db.transaccion((tx) => lectura(tx, bajo1, { estado: 'sin_dato', ndvi: null }));
    await expect(db.transaccion((tx) => lectura(tx, bajo1))).rejects.toThrow(/duplicate key/);
    // Una zona de otra finca no se puede usar.
    await expect(db.transaccion((tx) => lectura(tx, bajo1, { escena: 'otra', empresa: IDS.otra }))).rejects.toThrow(/foreign key/);
  });

  it('lo que escribe la tarea no llena el historial de cambios; lo que se borre sí queda', async () => {
    await db.transaccion((tx) => lectura(tx, bajo1));
    expect(await huella('ndvi_zonas')).toEqual([]);
    await db.transaccion((tx) => tx.query(`delete from ndvi_zonas`));
    expect(await huella('ndvi_zonas')).toEqual(['DELETE']);
  });

  it('al cambiar el dibujo se borran sus lecturas (quedan en el historial a nombre de quien dibujó); el mismo dibujo no borra nada', async () => {
    const dibujo = (g: unknown) => como(IDS.admin, (tx) => tx.query(`update zonas set geometria = $1 where id = $2`, [g === null ? null : JSON.stringify(g), bajo1]));
    const otra = await zonaId(db, IDS.otra, 'Potrero Uno');
    await dibujo(potreroDePrueba('A'));
    await db.transaccion(async (tx) => {
      await lectura(tx, bajo1);
      await lectura(tx, otra, { empresa: IDS.otra });
    });
    await dibujo(potreroDePrueba('A'));
    expect(await lecturas(IDS.dueno)).toEqual([0.778]);
    await dibujo(potreroDePrueba('B'));
    expect(await lecturas(IDS.dueno)).toEqual([]);
    expect(await lecturas(IDS.dueno2)).toEqual([0.778]);
    const borrado = await db.transaccion(async (tx) => (await tx.query<{ usuario_id: string }>(
      `select usuario_id from auditoria where tabla = 'ndvi_zonas' and accion = 'DELETE'`)).rows);
    expect(borrado).toEqual([{ usuario_id: IDS.admin }]);
    await db.transaccion((tx) => lectura(tx, bajo1, { escena: 'S2B_T16PFS_20261218T161049_L2A' }));
    await dibujo(null);
    expect(await lecturas(IDS.dueno)).toEqual([]);
  });

  it('al borrar la zona se van sus lecturas', async () => {
    await db.transaccion((tx) => lectura(tx, bajo1));
    await db.transaccion((tx) => tx.query(`delete from zonas where id = $1`, [bajo1]));
    expect(await lecturas(IDS.dueno)).toEqual([]);
  });
});

describe('dibujo de las zonas en la base', () => {
  const dibujar = (u: string, g: unknown) => como(u, async (tx) => (await tx.query(
    `update zonas set geometria = $1 where id = $2 returning id`, [JSON.stringify(g), bajo1])).rows.length);

  it('lo guardan el dueño y el administrador (queda en el historial); el peón y el contador no', async () => {
    expect(await dibujar(IDS.dueno, potreroDePrueba('A'))).toBe(1);
    expect(await dibujar(IDS.admin, potreroDePrueba('B'))).toBe(1);
    expect(await dibujar(IDS.peon, potreroDePrueba('C'))).toBe(0);
    expect(await dibujar(IDS.contador, potreroDePrueba('C'))).toBe(0);
    expect(await dibujar(IDS.dueno2, potreroDePrueba('C'))).toBe(0);
    const g = await db.transaccion(async (tx) => (await tx.query<{ geometria: unknown }>(`select geometria from zonas where id = $1`, [bajo1])).rows[0].geometria);
    expect(g).toEqual(potreroDePrueba('B'));
    expect((await huella('zonas')).filter((a) => a === 'UPDATE')).toHaveLength(2);
  });

  it('la base solo acepta un polígono de una orilla y de tamaño razonable', async () => {
    const p = potreroDePrueba('A');
    await expect(dibujar(IDS.dueno, { type: 'Point', coordinates: [-85, 10] })).rejects.toThrow(/zonas_geometria/);
    await expect(dibujar(IDS.dueno, { ...p, coordinates: [...p.coordinates, p.coordinates[0]] })).rejects.toThrow(/zonas_geometria/);
    await expect(dibujar(IDS.dueno, { ...p, coordinates: [p.coordinates[0].slice(0, 3)] })).rejects.toThrow(/zonas_geometria/);
    const enorme = { type: 'Polygon', coordinates: [[...Array.from({ length: 999 }, (_, i) => [-85.1 + i * 1e-5, 10.4 + (i % 2) * 1e-5]), [-85.1, 10.4]]], relleno: 'x'.repeat(70_000) };
    await expect(dibujar(IDS.dueno, enorme)).rejects.toThrow(/zonas_geometria/);
    // Borrar el dibujo se puede.
    expect(await como(IDS.dueno, async (tx) => (await tx.query(`update zonas set geometria = null where id = $1 returning id`, [bajo1])).rows.length)).toBe(1);
  });
});
