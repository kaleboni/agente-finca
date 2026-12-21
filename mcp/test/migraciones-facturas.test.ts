import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { claveDe } from './ayuda/hacienda.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);
const factura = (u: string, numero: number, empresa: string = IDS.biv) => como(u, async (tx) => (await tx.query<{ id: string }>(
  `insert into facturas_electronicas (empresa_id, clave, tipo, version, consecutivo, fecha_emision, emisor_nombre, emisor_cedula, moneda, tipo_cambio,
     total, lineas, documento_id)
   values ($1, $2, 'factura', '4.4', $3, '2026-12-10T09:15:00-06:00', 'Proveedor', '3101999999', 'CRC', 1, 1000, '[]', gen_random_uuid()) returning id`,
  [empresa, claveDe({ numero }), String(numero)])).rows[0].id);
const claves = (u: string) => como(u, async (tx) => (await tx.query<{ consecutivo: string }>(
  `select consecutivo from facturas_electronicas order by consecutivo`)).rows.map((f) => f.consecutivo));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('facturas electrónicas en la base', () => {
  it('registran el dueño y el administrador; el contador las ve; el peón ni las ve ni registra', async () => {
    await factura(IDS.dueno, 1);
    await factura(IDS.admin, 2);
    expect(await claves(IDS.contador)).toEqual(['1', '2']);
    expect(await claves(IDS.peon)).toEqual([]);
    await expect(factura(IDS.contador, 3)).rejects.toThrow();
    await expect(factura(IDS.peon, 3)).rejects.toThrow();
  });

  it('la misma clave no se registra dos veces en la finca; otra finca no ve ni registra en esta', async () => {
    await factura(IDS.dueno, 1);
    await expect(factura(IDS.admin, 1)).rejects.toThrow();
    await factura(IDS.dueno2, 1, IDS.otra);
    expect(await claves(IDS.dueno2)).toEqual(['1']);
    await expect(factura(IDS.dueno2, 5, IDS.biv)).rejects.toThrow();
  });

  it('la clave tiene 50 dígitos y los tipos son los de Hacienda', async () => {
    await expect(como(IDS.dueno, (tx) => tx.query(
      `insert into facturas_electronicas (empresa_id, clave, tipo, version, consecutivo, fecha_emision, emisor_nombre, emisor_cedula, moneda, tipo_cambio, total, lineas, documento_id)
       values ($1, '123', 'factura', '4.4', '1', now(), 'P', '1', 'CRC', 1, 1, '[]', gen_random_uuid())`, [IDS.biv]))).rejects.toThrow();
    await expect(como(IDS.dueno, (tx) => tx.query(
      `insert into facturas_electronicas (empresa_id, clave, tipo, version, consecutivo, fecha_emision, emisor_nombre, emisor_cedula, moneda, tipo_cambio, total, lineas, documento_id)
       values ($1, $2, 'recibo', '4.4', '1', now(), 'P', '1', 'CRC', 1, 1, '[]', gen_random_uuid())`, [IDS.biv, claveDe({ numero: 9 })]))).rejects.toThrow();
  });

  it('las líneas siguen a su factura y queda la auditoría', async () => {
    const id = await factura(IDS.dueno, 1);
    await como(IDS.admin, (tx) => tx.query(
      `insert into facturas_lineas (empresa_id, factura_id, linea, destino, registro_tabla, registro_id, monto) values
         ($1, $2, 1, 'gasto', 'gastos', gen_random_uuid(), 500), ($1, $2, 2, 'omitida', null, null, 500)`, [IDS.biv, id]));
    await expect(como(IDS.admin, (tx) => tx.query(
      `insert into facturas_lineas (empresa_id, factura_id, linea, destino, monto) values ($1, $2, 3, 'gasto', 1)`, [IDS.biv, id]))).rejects.toThrow();
    expect((await como(IDS.peon, (tx) => tx.query(`select 1 from facturas_lineas`))).rows).toHaveLength(0);
    expect((await como(IDS.contador, (tx) => tx.query(`select 1 from facturas_lineas`))).rows).toHaveLength(2);
    await como(IDS.dueno, (tx) => tx.query(`delete from facturas_electronicas where id = $1`, [id]));
    expect((await db.transaccion((tx) => tx.query(`select 1 from facturas_lineas`))).rows).toHaveLength(0);
    const auditadas = (await db.transaccion((tx) => tx.query<{ tabla: string }>(
      `select distinct tabla from auditoria where tabla in ('facturas_electronicas', 'facturas_lineas') order by tabla`))).rows.map((f) => f.tabla);
    expect(auditadas).toEqual(['facturas_electronicas', 'facturas_lineas']);
  });

  it('lo aprendido por proveedor: un insumo o una categoría, uno por producto del proveedor', async () => {
    const insumo = await como(IDS.dueno, async (tx) => (await tx.query<{ id: string }>(
      `insert into insumos (empresa_id, nombre, unidad) values ($1, 'Concentrado', 'saco') returning id`, [IDS.biv])).rows[0].id);
    await como(IDS.admin, (tx) => tx.query(
      `insert into clasificacion_proveedor (empresa_id, emisor_cedula, codigo, destino, insumo_id) values ($1, '3101999999', '2399100000100', 'insumo', $2)`, [IDS.biv, insumo]));
    await expect(como(IDS.admin, (tx) => tx.query(
      `insert into clasificacion_proveedor (empresa_id, emisor_cedula, codigo, destino, categoria) values ($1, '3101999999', '2399100000100', 'gasto', 'otro')`, [IDS.biv]))).rejects.toThrow();
    await expect(como(IDS.admin, (tx) => tx.query(
      `insert into clasificacion_proveedor (empresa_id, emisor_cedula, codigo, destino) values ($1, '1', 'x', 'gasto')`, [IDS.biv]))).rejects.toThrow();
    await expect(como(IDS.contador, (tx) => tx.query(
      `insert into clasificacion_proveedor (empresa_id, emisor_cedula, codigo, destino, categoria) values ($1, '1', 'y', 'gasto', 'otro')`, [IDS.biv]))).rejects.toThrow();
    expect((await como(IDS.peon, (tx) => tx.query(`select 1 from clasificacion_proveedor`))).rows).toHaveLength(0);
    // Si se borra el insumo, se olvida lo aprendido para él.
    await como(IDS.dueno, (tx) => tx.query(`delete from insumos where id = $1`, [insumo]));
    expect((await db.transaccion((tx) => tx.query(`select 1 from clasificacion_proveedor`))).rows).toHaveLength(0);
  });
});
