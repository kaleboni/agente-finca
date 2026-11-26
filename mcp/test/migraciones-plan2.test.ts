import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);
const filas = (u: string, sql: string) => como(u, async (tx) => (await tx.query(sql)).rows);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await db.transaccion(async (tx) => {
    await tx.query(`insert into notificaciones (empresa_id, usuario_id, tipo, clave, texto) values
      ($1, $2, 'pesa', 'pesa:b1:2026-11-08', 'Toca pesar en Bajo 1'),
      ($1, $3, 'en_perdida', 'en_perdida:a1:2026-W48', 'D16 en pérdida')`, [IDS.biv, IDS.peon, IDS.dueno]);
    await tx.query(`insert into consumo_ia (empresa_id, usuario_id, sesion_id, modelo, tokens_entrada, tokens_salida, costo_usd, clave)
      values ($1, $2, 's1', 'claude-opus-5-5', 1000, 100, 0.006, 'k1')`, [IDS.biv, IDS.dueno]);
  });
});

describe('notificaciones', () => {
  it('cada quien lee solo las suyas', async () => {
    expect((await filas(IDS.peon, `select texto from notificaciones`)).map((f) => (f as { texto: string }).texto)).toEqual(['Toca pesar en Bajo 1']);
    expect(await filas(IDS.dueno2, `select texto from notificaciones`)).toEqual([]);
  });

  it('el peón marca la suya como leída pero no cambia el texto ni inserta', async () => {
    await como(IDS.peon, (tx) => tx.query(`update notificaciones set leida_en = now()`));
    const f = await db.transaccion(async (tx) => (await tx.query<{ leida_en: string | null; usuario_id: string }>(
      `select leida_en, usuario_id from notificaciones order by usuario_id`)).rows);
    expect(f.find((x) => x.usuario_id === IDS.peon)!.leida_en).not.toBeNull();
    expect(f.find((x) => x.usuario_id === IDS.dueno)!.leida_en).toBeNull();
    await expect(como(IDS.peon, (tx) => tx.query(`update notificaciones set texto = 'x'`))).rejects.toThrow(/permission denied/);
    await expect(como(IDS.peon, (tx) => tx.query(
      `insert into notificaciones (empresa_id, usuario_id, tipo, clave, texto) values ($1, $2, 'x', 'x', 'x')`, [IDS.biv, IDS.peon])))
      .rejects.toThrow(/permission denied|row-level security/);
  });
});

describe('consumo de IA', () => {
  it('solo el dueño lo lee y nadie lo escribe', async () => {
    expect(await filas(IDS.dueno, `select modelo from consumo_ia`)).toHaveLength(1);
    expect(await filas(IDS.admin, `select modelo from consumo_ia`)).toEqual([]);
    expect(await filas(IDS.peon, `select modelo from consumo_ia`)).toEqual([]);
    await expect(como(IDS.dueno, (tx) => tx.query(
      `insert into consumo_ia (empresa_id, modelo, costo_usd, clave) values ($1, 'x', 0, 'k2')`, [IDS.biv]))).rejects.toThrow(/permission denied/);
  });
});

describe('conversación en la huella', () => {
  it('un registro deja la conversación de donde salió', async () => {
    const id = await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1' });
    await db.transaccion(async (tx) => {
      await tx.query(`set local role authenticated`);
      await tx.query(`select set_config('request.jwt.claims', $1, true), set_config('app.canal', 'app', true), set_config('app.conversacion', 'sesion-1', true)`,
        [JSON.stringify({ sub: IDS.admin, role: 'authenticated' })]);
      await tx.query(`insert into movimientos (empresa_id, animal_id, fecha, motivo) values ($1, $2, '2026-11-20', 'traslado')`, [IDS.biv, id]);
    });
    const a = await db.transaccion(async (tx) => (await tx.query<{ conversacion: string | null }>(
      `select conversacion from auditoria where tabla = 'movimientos' and usuario_id = $1`, [IDS.admin])).rows);
    expect(a).toEqual([{ conversacion: 'sesion-1' }]);
  });
});

describe('notificaciones de plata al cambiar de puesto', () => {
  it('si al contador lo pasan a peón, deja de ver sus avisos de plata', async () => {
    await db.transaccion((tx) => tx.query(`insert into notificaciones (empresa_id, usuario_id, tipo, clave, texto, dinero) values
      ($1, $2, 'en_perdida', 'c1', 'D16 en pérdida: ₡50.000', true), ($1, $2, 'pesa', 'c2', 'Toca pesar', false)`, [IDS.biv, IDS.contador]));
    const textos = async () => (await filas(IDS.contador, `select texto from notificaciones order by clave`)).map((f) => (f as { texto: string }).texto);
    expect(await textos()).toEqual(['D16 en pérdida: ₡50.000', 'Toca pesar']);
    await db.transaccion((tx) => tx.query(`update miembros set rol = 'peon' where usuario_id = $1 and empresa_id = $2`, [IDS.contador, IDS.biv]));
    expect(await textos()).toEqual(['Toca pesar']);
  });
});
