import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;

const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);
const contar = (u: string, tabla: string) =>
  como(u, async (tx) => (await tx.query(`select 1 from ${tabla}`)).rows.length);

const TABLAS_DINERO = ['gastos', 'costos_animal', 'precios_mercado', 'referencias_precio', 'ventas_lotes', 'ventas'];

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  const { animal, gasto } = await como(IDS.dueno, async (tx) => {
    const animal = (await tx.query<{ id: string }>(
      `insert into animales (empresa_id, arete, tipo, fecha_ingreso, peso_ingreso_kg) values ($1, 'A1', 'Novillo', '2026-08-01', 300) returning id`,
      [IDS.biv])).rows[0].id;
    const gasto = (await tx.query<{ id: string }>(
      `insert into gastos (empresa_id, fecha, categoria, monto, asignacion) values ($1, '2026-11-01', 'veterinario', 1000, 'animales') returning id`,
      [IDS.biv])).rows[0].id;
    await tx.query(`insert into precios_mercado (empresa_id, fecha, alcance, tipo, precio_kg) values ($1, '2026-11-01', 'tipo', 'Novillo', 1500)`, [IDS.biv]);
    await tx.query(`insert into referencias_precio (empresa_id, fecha, fuente, lugar, tipo, base, precio_kg) values ($1, '2026-11-01', 'subasta', 'Cañas', 'Novillo', 'en_pie', 1450)`, [IDS.biv]);
    const lote = (await tx.query<{ id: string }>(
      `insert into ventas_lotes (empresa_id, fecha, subasta, comision_pct) values ($1, '2026-11-10', 'Cañas', 3.5) returning id`, [IDS.biv])).rows[0].id;
    await tx.query(`insert into ventas (empresa_id, lote_id, animal_id, peso_venta_kg, precio_kg) values ($1, $2, $3, 450, 1500)`, [IDS.biv, lote, animal]);
    return { animal, gasto };
  });
  // El reparto lo escribe el sistema (nadie escribe costos_animal directo).
  await db.transaccion((sis) => sis.query(
    `insert into costos_animal (empresa_id, animal_id, fecha, concepto, monto, gasto_id) values ($1, $2, '2026-11-01', 'gasto', 1000, $3)`,
    [IDS.biv, animal, gasto]));
});

describe('tablas de dinero', () => {
  it('el peón no ve ninguna tabla de dinero', async () => {
    for (const t of TABLAS_DINERO) {
      expect(await contar(IDS.peon, t), t).toBe(0);
      expect(await contar(IDS.dueno, t), t).toBe(1);
    }
  });

  it('el contador lee gastos y ventas pero no registra', async () => {
    expect(await contar(IDS.contador, 'gastos')).toBe(1);
    expect(await contar(IDS.contador, 'ventas')).toBe(1);
    await expect(como(IDS.contador, (tx) => tx.query(
      `insert into gastos (empresa_id, fecha, categoria, monto, asignacion) values ($1, '2026-11-02', 'otro', 50, 'general')`, [IDS.biv])))
      .rejects.toThrow(/row-level security/);
  });

  it('el administrador registra un gasto', async () => {
    await como(IDS.admin, (tx) => tx.query(
      `insert into gastos (empresa_id, fecha, categoria, monto, asignacion) values ($1, '2026-11-02', 'combustible', 20000, 'general')`, [IDS.biv]));
    expect(await contar(IDS.contador, 'gastos')).toBe(2);
  });

  it('un gasto de monto cero o negativo no entra', async () => {
    await expect(como(IDS.admin, (tx) => tx.query(
      `insert into gastos (empresa_id, fecha, categoria, monto, asignacion) values ($1, '2026-11-02', 'otro', 0, 'general')`, [IDS.biv])))
      .rejects.toThrow(/check constraint/);
  });

  it('nadie escribe ni borra el costo por animal directo (sale de gastos y mezclas auditados)', async () => {
    for (const u of [IDS.dueno, IDS.admin]) {
      await expect(como(u, (tx) => tx.query(`update costos_animal set monto = 1`))).rejects.toThrow(/permission denied/);
      await expect(como(u, (tx) => tx.query(`delete from costos_animal`))).rejects.toThrow(/permission denied/);
      await expect(como(u, async (tx) => {
        const a = (await tx.query<{ id: string }>(`select id from animales limit 1`)).rows[0].id;
        await tx.query(`insert into costos_animal (empresa_id, animal_id, fecha, concepto, monto) values ($1, $2, '2026-11-02', 'gasto', 5)`, [IDS.biv, a]);
      })).rejects.toThrow(/permission denied/);
    }
  });

  it('borrar un gasto borra su reparto', async () => {
    await como(IDS.dueno, (tx) => tx.query(`delete from gastos`));
    expect(await contar(IDS.dueno, 'costos_animal')).toBe(0);
  });

  it('otra finca no ve el dinero de BIV', async () => {
    for (const t of TABLAS_DINERO) expect(await contar(IDS.dueno2, t), t).toBe(0);
  });
});
