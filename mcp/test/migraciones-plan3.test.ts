import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);
const nombresVisibles = (u: string) => como(u, async (tx) =>
  (await tx.query<{ nombre: string }>(`select nombre from documentos order by nombre`)).rows.map((f) => f.nombre));

/** Sube un documento como `u` y devuelve su id. */
const subir = (u: string, d: { nombre: string; tipo: string; dinero: boolean; laboral?: boolean; empresa?: string }) => como(u, async (tx) =>
  (await tx.query<{ id: string }>(
    `insert into documentos (empresa_id, origen, tipo, nombre, mime, tamano, ruta, dinero, laboral)
     values ($1, 'subido', $2, $3, 'application/pdf', 10, 'x', $4, $5) returning id`,
    [d.empresa ?? IDS.biv, d.tipo, d.nombre, d.dinero, d.laboral ?? false])).rows[0].id);

const vincular = (id: string) => db.transaccion((tx) => tx.query(`update documentos set vinculado = true where id = $1`, [id]));
const enviar = (de: string, documentoId: string, para: string, empresa: string = IDS.biv) => como(de, (tx) =>
  tx.query(`insert into documento_envios (empresa_id, documento_id, para) values ($1, $2, $3)`, [empresa, documentoId, para]));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('quién ve cada documento', () => {
  it('lo que uno sube, solo uno lo ve mientras no esté vinculado ni enviado', async () => {
    await subir(IDS.peon, { nombre: 'foto-potrero.jpg', tipo: 'foto', dinero: false });
    expect(await nombresVisibles(IDS.peon)).toEqual(['foto-potrero.jpg']);
    expect(await nombresVisibles(IDS.contador)).toEqual([]);
    expect(await nombresVisibles(IDS.dueno)).toEqual([]);
  });

  it('una factura vinculada la ven quienes ven plata; el peón no', async () => {
    const id = await subir(IDS.dueno, { nombre: 'factura.pdf', tipo: 'factura_compra', dinero: true });
    await vincular(id);
    expect(await nombresVisibles(IDS.dueno)).toEqual(['factura.pdf']);
    expect(await nombresVisibles(IDS.admin)).toEqual(['factura.pdf']);
    expect(await nombresVisibles(IDS.contador)).toEqual(['factura.pdf']);
    expect(await nombresVisibles(IDS.peon)).toEqual([]);
  });

  it('un documento laboral vinculado: dueño y contador; el administrador no', async () => {
    const id = await subir(IDS.dueno, { nombre: 'planilla.pdf', tipo: 'planilla', dinero: true, laboral: true });
    await vincular(id);
    expect(await nombresVisibles(IDS.contador)).toEqual(['planilla.pdf']);
    expect(await nombresVisibles(IDS.admin)).toEqual([]);
    expect(await nombresVisibles(IDS.peon)).toEqual([]);
  });

  it('nadie de otra finca ve nada', async () => {
    const id = await subir(IDS.dueno, { nombre: 'guia.pdf', tipo: 'guia', dinero: false });
    await vincular(id);
    expect(await nombresVisibles(IDS.dueno2)).toEqual([]);
  });

  it('el que sube queda como creador aunque intente poner otro', async () => {
    const id = await como(IDS.peon, async (tx) => (await tx.query<{ id: string }>(
      `insert into documentos (empresa_id, origen, tipo, nombre, mime, tamano, ruta, dinero, creado_por)
       values ($1, 'subido', 'foto', 'x.jpg', 'image/jpeg', 1, 'x', false, $2) returning id`, [IDS.biv, IDS.dueno])).rows[0].id);
    const creador = await db.transaccion(async (tx) => (await tx.query<{ creado_por: string }>(
      `select creado_por from documentos where id = $1`, [id])).rows[0].creado_por);
    expect(creador).toBe(IDS.peon);
  });
});

describe('reenviar', () => {
  it('el dueño le manda la factura al contador y él la ve', async () => {
    const id = await subir(IDS.dueno, { nombre: 'factura.pdf', tipo: 'factura_compra', dinero: true });
    await enviar(IDS.dueno, id, IDS.contador);
    expect(await nombresVisibles(IDS.contador)).toEqual(['factura.pdf']);
  });

  it('no se puede mandar una factura al peón', async () => {
    const id = await subir(IDS.dueno, { nombre: 'factura.pdf', tipo: 'factura_compra', dinero: true });
    await expect(enviar(IDS.dueno, id, IDS.peon)).rejects.toThrow(/row-level security/);
    expect(await nombresVisibles(IDS.peon)).toEqual([]);
  });

  it('no se puede mandar a alguien de otra finca', async () => {
    const id = await subir(IDS.dueno, { nombre: 'guia.pdf', tipo: 'guia', dinero: false });
    await expect(enviar(IDS.dueno, id, IDS.dueno2)).rejects.toThrow(/row-level security/);
  });

  it('no se puede mandar lo que uno no ve', async () => {
    const id = await subir(IDS.dueno, { nombre: 'privada.pdf', tipo: 'otro', dinero: false });
    await expect(enviar(IDS.contador, id, IDS.admin)).rejects.toThrow(/row-level security|violates foreign key/);
  });

  it('cada envío lo ven solo quien manda y quien recibe', async () => {
    const id = await subir(IDS.dueno, { nombre: 'guia.pdf', tipo: 'guia', dinero: false });
    await enviar(IDS.dueno, id, IDS.peon);
    const envios = (u: string) => como(u, async (tx) => (await tx.query(`select 1 from documento_envios`)).rows.length);
    expect(await envios(IDS.dueno)).toBe(1);
    expect(await envios(IDS.peon)).toBe(1);
    expect(await envios(IDS.admin)).toBe(0);
  });
});

describe('editar y borrar', () => {
  it('el que lo subió lo borra si no está vinculado; vinculado, solo el dueño', async () => {
    const id = await subir(IDS.admin, { nombre: 'a.pdf', tipo: 'otro', dinero: false });
    await como(IDS.admin, (tx) => tx.query(`delete from documentos where id = $1`, [id]));
    expect(await nombresVisibles(IDS.admin)).toEqual([]);
    const id2 = await subir(IDS.admin, { nombre: 'b.pdf', tipo: 'factura_gasto', dinero: true });
    await vincular(id2);
    await como(IDS.admin, (tx) => tx.query(`delete from documentos where id = $1`, [id2]));
    expect(await nombresVisibles(IDS.admin)).toEqual(['b.pdf']);
    await como(IDS.dueno, (tx) => tx.query(`delete from documentos where id = $1`, [id2]));
    expect(await nombresVisibles(IDS.admin)).toEqual([]);
  });

  it('el contador no cambia el tipo de un documento ajeno', async () => {
    const id = await subir(IDS.dueno, { nombre: 'g.pdf', tipo: 'guia', dinero: false });
    await enviar(IDS.dueno, id, IDS.contador);
    await como(IDS.contador, (tx) => tx.query(`update documentos set tipo = 'otro' where id = $1`, [id]));
    const tipo = await db.transaccion(async (tx) => (await tx.query<{ tipo: string }>(`select tipo from documentos where id = $1`, [id])).rows[0].tipo);
    expect(tipo).toBe('guia');
  });
});

describe('registros con su documento', () => {
  it('una compra no puede apuntar a un documento de otra finca; al borrar el documento queda en null', async () => {
    const ajeno = await subir(IDS.dueno2, { nombre: 'ajeno.pdf', tipo: 'otro', dinero: false, empresa: IDS.otra });
    const propio = await subir(IDS.dueno, { nombre: 'propio.pdf', tipo: 'factura_compra', dinero: true });
    await expect(db.transaccion((tx) => tx.query(
      `insert into compras (empresa_id, fecha, subasta, documento_id) values ($1, '2026-11-20', 'Cañas', $2)`, [IDS.biv, ajeno])))
      .rejects.toThrow(/foreign key/);
    const compra = await db.transaccion(async (tx) => (await tx.query<{ id: string }>(
      `insert into compras (empresa_id, fecha, subasta, documento_id) values ($1, '2026-11-20', 'Cañas', $2) returning id`, [IDS.biv, propio])).rows[0].id);
    await db.transaccion((tx) => tx.query(`delete from documentos where id = $1`, [propio]));
    const doc = await db.transaccion(async (tx) => (await tx.query<{ documento_id: string | null }>(
      `select documento_id from compras where id = $1`, [compra])).rows[0].documento_id);
    expect(doc).toBeNull();
  });
});

describe('plata y tipo no se manipulan', () => {
  it('una factura siempre es de plata, aunque la inserten con dinero = false', async () => {
    const id = await subir(IDS.admin, { nombre: 'f.pdf', tipo: 'factura_gasto', dinero: false });
    await vincular(id);
    expect(await nombresVisibles(IDS.peon)).toEqual([]);
  });

  it('vinculada, el administrador no la vuelve foto para que la vea el peón', async () => {
    const id = await subir(IDS.dueno, { nombre: 'f.pdf', tipo: 'factura_compra', dinero: true });
    await vincular(id);
    await como(IDS.admin, (tx) => tx.query(`update documentos set tipo = 'foto', vinculado = false where id = $1`, [id]));
    expect(await nombresVisibles(IDS.peon)).toEqual([]);
    const f = await db.transaccion(async (tx) => (await tx.query<{ tipo: string; dinero: boolean; vinculado: boolean }>(
      `select tipo, dinero, vinculado from documentos where id = $1`, [id])).rows[0]);
    expect(f).toEqual({ tipo: 'factura_compra', dinero: true, vinculado: true });
  });

  it('la ruta del archivo la fija la base: finca/id, aunque manden otra', async () => {
    const id = await como(IDS.dueno, async (tx) => (await tx.query<{ id: string }>(
      `insert into documentos (empresa_id, origen, tipo, nombre, mime, tamano, ruta, ruta_miniatura, dinero)
       values ($1, 'subido', 'foto', 'x.jpg', 'image/jpeg', 1, $2, 'cualquier/cosa', false) returning id`,
      [IDS.biv, `${IDS.otra}/robado`])).rows[0].id);
    const f = await db.transaccion(async (tx) => (await tx.query<{ ruta: string; ruta_miniatura: string }>(
      `select ruta, ruta_miniatura from documentos where id = $1`, [id])).rows[0]);
    expect(f).toEqual({ ruta: `${IDS.biv}/${id}`, ruta_miniatura: `${IDS.biv}/${id}-mini` });
  });

  it('nadie cambia la ruta del archivo', async () => {
    const id = await subir(IDS.dueno, { nombre: 'g.pdf', tipo: 'guia', dinero: false });
    await expect(como(IDS.dueno, (tx) => tx.query(`update documentos set ruta = 'otra' where id = $1`, [id]))).rejects.toThrow(/permission denied/);
  });
});

