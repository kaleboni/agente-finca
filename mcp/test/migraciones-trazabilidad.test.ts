import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);
const datosSenasa = (u: string) => como(u, async (tx) =>
  (await tx.query<{ cue: string | null; cvo: string | null; marca_ganado: string | null }>(`select cue, cvo, marca_ganado from empresas where id = $1`, [IDS.biv])).rows[0]);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('datos de SENASA de la finca (CUE, CVO y marca)', () => {
  it('los anota el dueño y los ven todos los puestos', async () => {
    await como(IDS.dueno, (tx) => tx.query(`update empresas set cue = '05-01-0123', cvo = 'CVO-1', marca_ganado = 'BIV' where id = $1`, [IDS.biv]));
    for (const u of [IDS.admin, IDS.contador, IDS.peon]) expect(await datosSenasa(u)).toEqual({ cue: '05-01-0123', cvo: 'CVO-1', marca_ganado: 'BIV' });
  });

  it('el administrador no los cambia (la política solo deja al dueño)', async () => {
    const r = await como(IDS.admin, (tx) => tx.query(`update empresas set cvo = 'OTRO' where id = $1 returning id`, [IDS.biv]));
    expect(r.rows).toHaveLength(0);
    expect((await datosSenasa(IDS.dueno)).cvo).toBeNull();
  });

  it('el dueño de otra finca no los ve', async () => {
    await como(IDS.dueno, (tx) => tx.query(`update empresas set cvo = 'CVO-1' where id = $1`, [IDS.biv]));
    expect(await datosSenasa(IDS.dueno2)).toBeUndefined();
  });

  it('vacíos o muy largos no entran', async () => {
    await expect(como(IDS.dueno, (tx) => tx.query(`update empresas set cue = '  ' where id = $1`, [IDS.biv]))).rejects.toThrow(/check constraint/);
    await expect(como(IDS.dueno, (tx) => tx.query(`update empresas set cvo = $2 where id = $1`, [IDS.biv, 'x'.repeat(41)]))).rejects.toThrow(/check constraint/);
  });
});
