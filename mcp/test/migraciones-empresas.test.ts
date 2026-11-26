import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

const NUEVO = '00000000-0000-0000-0000-0000000000c9';
let db: Db;

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await db.transaccion((tx) => tx.query(`insert into auth.users (id) values ($1)`, [NUEVO]));
});

const como = <T>(u: string, fn: Parameters<typeof comoUsuario<T>>[2]) =>
  comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);

const nombresEmpresas = (u: string) =>
  como(u, async (tx) => (await tx.query<{ nombre: string }>(`select nombre from empresas order by nombre`)).rows.map((f) => f.nombre));

const rpc = (u: string, fn: string, e: string) =>
  como(u, async (tx) => (await tx.query<{ r: unknown }>(`select ${fn}($1) as r`, [e])).rows[0].r);

const insertarMiembro = (u: string, e: string, nuevo: string, rol: string) =>
  como(u, (tx) => tx.query(`insert into miembros (empresa_id, usuario_id, rol) values ($1, $2, $3)`, [e, nuevo, rol]));

describe('empresas y puestos', () => {
  it('cada quien ve solo su empresa', async () => {
    expect(await nombresEmpresas(IDS.peon)).toEqual(['BIV']);
    expect(await nombresEmpresas(IDS.dueno2)).toEqual(['OTRA']);
  });

  it('funciones de puesto', async () => {
    expect(await rpc(IDS.peon, 've_dinero', IDS.biv)).toBe(false);
    expect(await rpc(IDS.contador, 've_dinero', IDS.biv)).toBe(true);
    expect(await rpc(IDS.contador, 'administra', IDS.biv)).toBe(false);
    expect(await rpc(IDS.admin, 'administra', IDS.biv)).toBe(true);
    expect(await rpc(IDS.peon, 'opera', IDS.biv)).toBe(false);
    expect(await rpc(IDS.contador, 'opera', IDS.biv)).toBe(false);
    expect(await rpc(IDS.admin, 'es_dueno', IDS.biv)).toBe(false);
    expect(await rpc(IDS.dueno2, 'mi_rol', IDS.biv)).toBeNull();
    expect(await rpc(IDS.dueno2, 'es_miembro', IDS.biv)).toBe(false);
  });

  it('solo el dueño agrega miembros', async () => {
    await expect(insertarMiembro(IDS.admin, IDS.biv, NUEVO, 'peon')).rejects.toThrow(/row-level security/);
    await insertarMiembro(IDS.dueno, IDS.biv, NUEVO, 'peon');
    expect(await rpc(NUEVO, 'mi_rol', IDS.biv)).toBe('peon');
  });

  it('el dueño de otra finca no se mete en BIV', async () => {
    await expect(insertarMiembro(IDS.dueno2, IDS.biv, NUEVO, 'dueno')).rejects.toThrow(/row-level security/);
  });

  it('el dueño edita los datos de su finca pero no el tope de IA', async () => {
    await como(IDS.dueno, (tx) => tx.query(`update empresas set perfil = 'engorde', canton = 'Cañas' where id = $1`, [IDS.biv]));
    await expect(como(IDS.dueno, (tx) => tx.query(`update empresas set tope_ia_usd = 9999 where id = $1`, [IDS.biv])))
      .rejects.toThrow(/permission denied/);
    await expect(como(IDS.dueno, (tx) => tx.query(`update empresas set id = gen_random_uuid() where id = $1`, [IDS.biv])))
      .rejects.toThrow(/permission denied/);
  });

  it('el tope de IA en dólares solo lo ve el dueño', async () => {
    await db.transaccion((tx) => tx.query(`update empresas set tope_ia_usd = 25 where id = $1`, [IDS.biv]));
    await expect(como(IDS.peon, (tx) => tx.query(`select tope_ia_usd from empresas`))).rejects.toThrow(/permission denied/);
    await expect(como(IDS.admin, (tx) => tx.query(`select * from empresas`))).rejects.toThrow(/permission denied/);
    expect(await rpc(IDS.dueno, 'tope_ia', IDS.biv)).toBe(25);
    expect(await rpc(IDS.peon, 'tope_ia', IDS.biv)).toBeNull();
    expect(await rpc(IDS.dueno2, 'tope_ia', IDS.biv)).toBeNull();
    expect(await nombresEmpresas(IDS.peon)).toEqual(['BIV']);
  });

  it('nadie crea empresas desde la app', async () => {
    await expect(como(IDS.dueno, (tx) => tx.query(`insert into empresas (nombre, region) values ('X', 'caribe')`)))
      .rejects.toThrow(/row-level security|permission denied/);
  });

  it('la auditoría solo la lee el dueño y nadie la escribe', async () => {
    await expect(como(IDS.dueno, (tx) =>
      tx.query(`insert into auditoria (empresa_id, tabla, accion) values ($1, 'x', 'INSERT')`, [IDS.biv])))
      .rejects.toThrow(/permission denied/);
    await db.transaccion((tx) =>
      tx.query(`insert into auditoria (empresa_id, tabla, accion) values ($1, 'x', 'INSERT')`, [IDS.biv]));
    const n = (u: string) => como(u, async (tx) => (await tx.query(`select 1 from auditoria where tabla = 'x'`)).rows.length);
    expect(await n(IDS.dueno)).toBe(1);
    expect(await n(IDS.admin)).toBe(0);
  });
});
