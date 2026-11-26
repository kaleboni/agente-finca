import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
let paca: string;
let entrada: string;

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  paca = await como(IDS.dueno, async (tx) => (await tx.query<{ id: string }>(
    `insert into insumos (empresa_id, nombre, unidad) values ($1, 'Paca', 'paca') returning id`, [IDS.biv])).rows[0].id);
  entrada = await como(IDS.dueno, async (tx) => {
    const m = (await tx.query<{ id: string }>(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad) values ($1, $2, '2026-12-01', 'entrada', 300) returning id`,
      [IDS.biv, paca])).rows[0].id;
    await tx.query(`insert into insumo_compras (empresa_id, movimiento_id, costo_unitario) values ($1, $2, 3600)`, [IDS.biv, m]);
    return m;
  });
});

const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);
const contar = (u: string, tabla: string) =>
  como(u, async (tx) => (await tx.query(`select 1 from ${tabla}`)).rows.length);

async function mezcla(fecha: string): Promise<string> {
  return como(IDS.dueno, async (tx) => (await tx.query<{ id: string }>(
    `insert into mezclas (empresa_id, fecha, cabezas) values ($1, $2, 4) returning id`, [IDS.biv, fecha])).rows[0].id);
}

describe('tablas de insumos', () => {
  it('el peón ve los movimientos pero no lo que costaron', async () => {
    expect(await contar(IDS.peon, 'insumo_movimientos')).toBe(1);
    expect(await contar(IDS.peon, 'insumo_compras')).toBe(0);
    expect(await contar(IDS.contador, 'insumo_compras')).toBe(1);
    expect(entrada).toBeTruthy();
  });

  it('el peón no registra salidas (solo mira); el administrador sí', async () => {
    await expect(como(IDS.peon, (tx) => tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad) values ($1, $2, '2026-12-02', 'salida', 2)`,
      [IDS.biv, paca]))).rejects.toThrow(/row-level security/);
    await como(IDS.admin, (tx) => tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad) values ($1, $2, '2026-12-02', 'salida', 2)`,
      [IDS.biv, paca]));
    expect(await contar(IDS.peon, 'insumo_movimientos')).toBe(2);
  });

  it('una salida o entrada con cantidad cero o negativa no entra; un ajuste sí puede ser negativo', async () => {
    await expect(como(IDS.dueno, (tx) => tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad) values ($1, $2, '2026-12-02', 'salida', -2)`,
      [IDS.biv, paca]))).rejects.toThrow(/check constraint/);
    await como(IDS.dueno, (tx) => tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad) values ($1, $2, '2026-12-02', 'ajuste', -4)`,
      [IDS.biv, paca]));
  });

  it('el peón no registra entradas ni toca las que tienen costo', async () => {
    await expect(como(IDS.peon, (tx) => tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad) values ($1, $2, '2026-12-02', 'entrada', 5)`,
      [IDS.biv, paca]))).rejects.toThrow(/row-level security/);
    await como(IDS.peon, (tx) => tx.query(`update insumo_movimientos set cantidad = 1 where id = $1`, [entrada]));
    await como(IDS.peon, (tx) => tx.query(`delete from insumo_movimientos where id = $1`, [entrada]));
    const f = await db.transaccion(async (tx) => (await tx.query<{ cantidad: number }>(
      `select cantidad from insumo_movimientos where id = $1`, [entrada])).rows[0]);
    expect(f.cantidad).toBe(300);
    expect(await contar(IDS.contador, 'insumo_compras')).toBe(1);
  });

  it('el peón no registra salidas sueltas ni de una mezcla', async () => {
    const m = await mezcla('2026-12-01');
    await expect(como(IDS.peon, (tx) => tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad, mezcla_id) values ($1, $2, '2026-12-01', 'salida', 2, $3)`,
      [IDS.biv, paca, m]))).rejects.toThrow(/row-level security/);
    await expect(como(IDS.peon, (tx) => tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad) values ($1, $2, '2026-12-01', 'ajuste', -3)`,
      [IDS.biv, paca]))).rejects.toThrow(/row-level security/);
  });

  it('el peón no crea recetas ni registra costos', async () => {
    await expect(como(IDS.peon, (tx) =>
      tx.query(`insert into recetas (empresa_id, vigente_desde) values ($1, '2026-12-01')`, [IDS.biv])))
      .rejects.toThrow(/row-level security/);
    await expect(como(IDS.peon, (tx) =>
      tx.query(`insert into insumo_compras (empresa_id, movimiento_id, costo_unitario) values ($1, $2, 1)`, [IDS.biv, entrada])))
      .rejects.toThrow(/row-level security/);
  });

  it('una sola mezcla por día', async () => {
    await mezcla('2026-12-01');
    await expect(mezcla('2026-12-01')).rejects.toThrow(/duplicate key/);
  });

  it('borrar una mezcla borra sus salidas', async () => {
    const m = await mezcla('2026-12-01');
    await como(IDS.dueno, (tx) => tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad, mezcla_id) values ($1, $2, '2026-12-01', 'salida', 2, $3)`,
      [IDS.biv, paca, m]));
    expect(await contar(IDS.dueno, 'insumo_movimientos')).toBe(2);
    await como(IDS.dueno, (tx) => tx.query(`delete from mezclas where id = $1`, [m]));
    expect(await contar(IDS.dueno, 'insumo_movimientos')).toBe(1);
  });

  it('la mezcla guarda qué insumos quedaron sin costo', async () => {
    const m = await mezcla('2026-12-01');
    await como(IDS.dueno, (tx) => tx.query(`update mezclas set sin_costo = array['Coquito'] where id = $1`, [m]));
    const f = await como(IDS.peon, async (tx) => (await tx.query<{ sin_costo: string[] }>(
      `select sin_costo from mezclas where id = $1`, [m])).rows[0]);
    expect(f.sin_costo).toEqual(['Coquito']);
  });
});
