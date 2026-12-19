import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);
const poner = (u: string, peso: number, tipo: string | null = null, empresa: string = IDS.biv) => como(u, (tx) =>
  tx.query(`insert into pesos_venta (empresa_id, tipo, clave, peso_kg) values ($1, $2, $3, $4)`, [empresa, tipo, tipo ? tipo.toLowerCase() : '', peso]));
const pesos = (u: string) => como(u, async (tx) =>
  (await tx.query<{ clave: string; peso_kg: number }>(`select clave, peso_kg from pesos_venta order by clave`)).rows.map((f) => [f.clave, Number(f.peso_kg)]));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('pesos de venta en la base', () => {
  it('el dueño y el administrador los ponen; todos los de la finca los ven', async () => {
    await poner(IDS.dueno, 450);
    await poner(IDS.admin, 380, 'Novilla');
    for (const u of [IDS.dueno, IDS.admin, IDS.contador, IDS.peon]) expect(await pesos(u)).toEqual([['', 450], ['novilla', 380]]);
  });

  it('el peón y el contador no los cambian ni los borran', async () => {
    await poner(IDS.dueno, 450);
    await expect(poner(IDS.peon, 400, 'Toro')).rejects.toThrow();
    await expect(poner(IDS.contador, 400, 'Toro')).rejects.toThrow();
    for (const u of [IDS.peon, IDS.contador]) {
      await como(u, (tx) => tx.query(`update pesos_venta set peso_kg = 300`));
      await como(u, (tx) => tx.query(`delete from pesos_venta`));
    }
    expect(await pesos(IDS.dueno)).toEqual([['', 450]]);
  });

  it('otra finca no los ve ni puede poner uno en esta', async () => {
    await poner(IDS.dueno, 450);
    expect(await pesos(IDS.dueno2)).toEqual([]);
    await expect(poner(IDS.dueno2, 300, null, IDS.biv)).rejects.toThrow();
  });

  it('uno solo por tipo, en un rango de peso razonable, y la clave va con el tipo', async () => {
    await poner(IDS.dueno, 450);
    await expect(poner(IDS.dueno, 460)).rejects.toThrow();
    await expect(poner(IDS.dueno, 50, 'Ternero')).rejects.toThrow();
    await expect(como(IDS.dueno, (tx) => tx.query(
      `insert into pesos_venta (empresa_id, tipo, clave, peso_kg) values ($1, null, 'toro', 400)`, [IDS.biv]))).rejects.toThrow();
  });

  it('queda en el historial de cambios con quién lo puso', async () => {
    await poner(IDS.admin, 450);
    const a = (await db.transaccion((tx) => tx.query<{ accion: string; usuario_id: string }>(
      `select accion, usuario_id from auditoria where tabla = 'pesos_venta'`))).rows;
    expect(a).toEqual([{ accion: 'INSERT', usuario_id: IDS.admin }]);
  });
});

describe('el perfil de la finca en la base', () => {
  it('solo el dueño lo cambia: al administrador la base no le guarda nada', async () => {
    const cambiadas = async (u: string) => como(u, async (tx) =>
      (await tx.query(`update empresas set perfil = 'nuevo' where id = $1 returning id`, [IDS.biv])).rows.length);
    expect(await cambiadas(IDS.admin)).toBe(0);
    expect(await cambiadas(IDS.dueno)).toBe(1);
  });
});
