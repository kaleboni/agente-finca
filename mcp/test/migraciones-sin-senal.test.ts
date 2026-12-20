import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Canal, Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>, canal: Canal = 'sin_senal') => comoUsuario(db, { usuarioId: u, canal }, fn);
const envio = (u: string, clave: string, empresa: string = IDS.biv) => como(u, (tx) => tx.query(
  `insert into registros_sin_senal (empresa_id, clave, tipo, ocurrido_en, resultado) values ($1, $2, 'nota', '2026-12-02T12:40:00Z', '{}')`, [empresa, clave]));
const claves = (u: string) => como(u, async (tx) => (await tx.query<{ clave: string }>(`select clave from registros_sin_senal order by clave`)).rows.map((f) => f.clave));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('envíos sin señal en la base', () => {
  it('los mandan el dueño y el administrador; el peón y el contador no los ven ni los mandan', async () => {
    await envio(IDS.dueno, 'a');
    await envio(IDS.admin, 'b');
    expect(await claves(IDS.dueno)).toEqual(['a', 'b']);
    await expect(envio(IDS.peon, 'c')).rejects.toThrow();
    await expect(envio(IDS.contador, 'c')).rejects.toThrow();
    expect(await claves(IDS.peon)).toEqual([]);
    expect(await claves(IDS.contador)).toEqual([]);
  });

  it('una clave no se repite en la misma finca, y otra finca no ve ni manda en esta', async () => {
    await envio(IDS.dueno, 'a');
    await expect(envio(IDS.admin, 'a')).rejects.toThrow();
    expect(await claves(IDS.dueno2)).toEqual([]);
    await expect(envio(IDS.dueno2, 'z', IDS.biv)).rejects.toThrow();
  });

  it('la hora en que pasó se llena sola cuando la transacción la trae, y queda en la auditoría con el canal', async () => {
    const nota = (canal: Canal, ocurrido: string | null) => como(IDS.dueno, async (tx) => {
      if (ocurrido) await tx.query(`select set_config('app.ocurrido_en', $1, true)`, [ocurrido]);
      return (await tx.query<{ id: string }>(`insert into notas (empresa_id, fecha, texto) values ($1, '2026-12-02', 'x') returning id`, [IDS.biv])).rows[0].id;
    }, canal);
    const conHora = await nota('sin_senal', '2026-12-02T12:40:00Z');
    const sinHora = await nota('app', null);
    const f = (await db.transaccion((tx) => tx.query<{ id: string; ocurrido_en: Date | null; canal: string }>(
      `select id, ocurrido_en, canal from notas`))).rows;
    expect(f.find((n) => n.id === conHora)).toMatchObject({ canal: 'sin_senal' });
    expect(new Date(f.find((n) => n.id === conHora)!.ocurrido_en!).toISOString()).toBe('2026-12-02T12:40:00.000Z');
    expect(f.find((n) => n.id === sinHora)).toMatchObject({ canal: 'app', ocurrido_en: null });
    const a = (await db.transaccion((tx) => tx.query<{ canal: string; ocurrido: string | null }>(
      `select canal, despues ->> 'ocurrido_en' as ocurrido from auditoria where tabla = 'notas' and registro_id = $1`, [conHora]))).rows;
    expect(a).toHaveLength(1);
    expect(a[0].canal).toBe('sin_senal');
    expect(a[0].ocurrido).not.toBeNull();
  });
});
