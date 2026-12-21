import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);

/** Un precio de subasta como lo guarda la tarea; `tx` puede ser el sistema o una persona. */
const automatico = (tx: Tx, o: { empresa?: string; fecha?: string; categoria?: string | null; precioMin?: number } = {}) => tx.query(
  `insert into referencias_precio (empresa_id, fecha, fuente, lugar, base, precio_kg, origen, categoria, peso_min_kg, peso_max_kg, precio_min_kg, precio_max_kg)
   values ($1, $2, 'subasta', 'El Progreso (Limonal)', 'en_pie', 1415, 'automatico', $3, 301, 400, $4, 1580)`,
  [o.empresa ?? IDS.biv, o.fecha ?? '2026-12-14', o.categoria === undefined ? 'macho_cebu' : o.categoria, o.precioMin ?? 1190]);
const manual = (tx: Tx) => tx.query(
  `insert into referencias_precio (empresa_id, fecha, fuente, lugar, tipo, base, precio_kg) values ($1, '2026-12-14', 'subasta', 'Limonal', 'Novillo', 'en_pie', 1400)`,
  [IDS.biv]);
const precios = (u: string) => como(u, async (tx) => (await tx.query<{ origen: string; precio_kg: number }>(
  `select origen, precio_kg from referencias_precio order by origen`)).rows);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('precios de subasta automáticos en la base', () => {
  it('los guarda la tarea (el sistema); los ven el dueño, el administrador y el contador; ni el peón ni otra finca', async () => {
    await db.transaccion((tx) => automatico(tx));
    for (const u of [IDS.dueno, IDS.admin, IDS.contador]) expect(await precios(u)).toEqual([{ origen: 'automatico', precio_kg: 1415 }]);
    expect(await precios(IDS.peon)).toEqual([]);
    expect(await precios(IDS.dueno2)).toEqual([]);
  });

  it('una persona no puede hacer pasar un precio suyo por uno de subasta, ni cambiar uno que trajo la tarea', async () => {
    await expect(como(IDS.dueno, (tx) => automatico(tx))).rejects.toThrow('solo la tarea semanal');
    await db.transaccion((tx) => automatico(tx));
    await expect(como(IDS.admin, (tx) => tx.query(`update referencias_precio set precio_kg = 1 where origen = 'automatico'`)))
      .rejects.toThrow('solo la tarea semanal');
    // Las anotadas a mano siguen como antes, y no pueden volverse automáticas.
    await como(IDS.admin, (tx) => manual(tx));
    await expect(como(IDS.dueno, (tx) => tx.query(`update referencias_precio set origen = 'automatico' where origen = 'manual'`))).rejects.toThrow();
    expect((await precios(IDS.dueno)).map((p) => p.origen)).toEqual(['automatico', 'manual']);
  });

  it('una automática trae todo lo de la subasta y el mínimo no pasa del promedio; una manual no trae nada de eso', async () => {
    await expect(db.transaccion((tx) => automatico(tx, { categoria: null }))).rejects.toThrow();
    await expect(db.transaccion((tx) => automatico(tx, { precioMin: 1500 }))).rejects.toThrow();
    await expect(db.transaccion((tx) => automatico(tx, { categoria: 'vaca' }))).rejects.toThrow();
    await expect(como(IDS.admin, (tx) => tx.query(
      `insert into referencias_precio (empresa_id, fecha, fuente, lugar, tipo, base, precio_kg, categoria) values ($1, '2026-12-14', 'subasta', 'L', 'Novillo', 'en_pie', 1, 'macho_cebu')`,
      [IDS.biv]))).rejects.toThrow();
  });

  it('los automáticos no llenan la auditoría (taparían lo que anotó la gente); lo anotado a mano y los borrados sí quedan', async () => {
    await db.transaccion((tx) => automatico(tx));
    await como(IDS.admin, (tx) => manual(tx));
    await como(IDS.dueno, (tx) => tx.query(`delete from referencias_precio where origen = 'automatico'`));
    const auditoria = await db.transaccion(async (tx) => (await tx.query<{ accion: string; origen: string }>(
      `select accion, coalesce(despues, antes) ->> 'origen' as origen from auditoria where tabla = 'referencias_precio' order by id`)).rows);
    expect(auditoria).toEqual([{ accion: 'INSERT', origen: 'manual' }, { accion: 'DELETE', origen: 'automatico' }]);
  });

  it('la misma subasta, día, categoría y rango no se guarda dos veces en una finca (en otra sí)', async () => {
    await db.transaccion((tx) => automatico(tx));
    await expect(db.transaccion((tx) => automatico(tx))).rejects.toThrow();
    await db.transaccion((tx) => automatico(tx, { fecha: '2026-12-07' }));
    await db.transaccion((tx) => automatico(tx, { empresa: IDS.otra }));
    const n = await db.transaccion(async (tx) => (await tx.query<{ n: number }>(`select count(*)::int as n from referencias_precio`)).rows[0].n);
    expect(n).toBe(3);
  });
});
