import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import { minimoVigente, tablasLiquidacion, tasasVigentes } from '../src/dominio/tablas-legales.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
const como = <T>(fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: IDS.dueno, canal: 'prueba' }, fn);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('tablas legales vigentes', () => {
  it('CCSS de la fecha y la póliza INS de la finca', async () => {
    expect(await como((tx) => tasasVigentes(tx, IDS.biv, '2026-11-15'))).toEqual({ patronal: 0.2683, obrero: 0.1083, ins: 0 });
    await db.transaccion((tx) => tx.query(`update empresas set ins_tasa = 0.035 where id = $1`, [IDS.biv]));
    expect((await como((tx) => tasasVigentes(tx, IDS.biv, '2026-11-15'))).ins).toBe(0.035);
  });

  it('salario mínimo por fecha', async () => {
    expect(await como((tx) => minimoVigente(tx, 'no_calificado', '2026-06-01'))).toBe(373092.3);
    expect(await como((tx) => minimoVigente(tx, 'no_calificado', '2027-02-01'))).toBe(379434.87);
    expect(await como((tx) => minimoVigente(tx, 'otra', '2027-02-01'))).toBeNull();
  });

  it('preaviso y cesantía', async () => {
    const t = await como((tx) => tablasLiquidacion(tx, '2026-11-01'));
    expect(t.preaviso).toEqual([{ desdeMeses: 3, dias: 7 }, { desdeMeses: 6, dias: 15 }, { desdeMeses: 12, dias: 30 }]);
    expect(t.cesantia.at(-1)).toEqual({ anios: 13, dias: 20 });
  });
});
