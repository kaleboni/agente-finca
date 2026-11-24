import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { herramientasDe, llamar as llamarCon } from './ayuda/mcp.js';

let db: Db;
const llamar = (u: Parameters<typeof llamarCon>[1], h: string, a: Record<string, unknown> = {}) => llamarCon(db, u, h, a);

/** Un documento subido por `u` (sin bytes: estas pruebas no tocan el almacén). */
const documento = (u: 'dueno' | 'admin' | 'peon' | 'dueno2', nombre: string, tipo = 'otro') =>
  comoUsuario(db, { usuarioId: IDS[u], canal: 'prueba' }, async (tx) => (await tx.query<{ id: string }>(
    `insert into documentos (empresa_id, origen, tipo, nombre, mime, tamano, ruta) values ($1, 'subido', $2, $3, 'application/pdf', 10, 'x') returning id`,
    [u === 'dueno2' ? IDS.otra : IDS.biv, tipo, nombre])).rows[0].id);

const filaDoc = (id: string) => db.transaccion(async (tx) => (await tx.query<{ tipo: string; dinero: boolean; vinculado: boolean }>(
  `select tipo, dinero, vinculado from documentos where id = $1`, [id])).rows[0]);

const compra = (documentoId?: string) => llamar('dueno', 'registrar_compra', {
  fecha: '2026-11-23', subasta: 'Cañas', numeroFactura: 'F-100', zona: 'Bajo 1', documentoId,
  animales: [{ arete: 'T1', tipo: 'Toro', pesoKg: 300, precioKg: 1500 }],
});

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('vincular la factura al registrar', () => {
  it('la compra queda con su factura y el documento pasa a factura de plata, vinculado', async () => {
    const id = await documento('dueno', 'factura.pdf');
    const r = await compra(id);
    expect(r.error).toBe(false);
    const enCompra = await db.transaccion(async (tx) => (await tx.query<{ documento_id: string }>(
      `select documento_id from compras where numero_factura = 'F-100'`)).rows[0].documento_id);
    expect(enCompra).toBe(id);
    expect(await filaDoc(id)).toEqual({ tipo: 'factura_compra', dinero: true, vinculado: true });
    const buscar = async (u: 'admin' | 'peon') => (await llamar(u, 'buscar_documentos', {})).datos.documentos.map((d: { nombre: string }) => d.nombre);
    expect(await buscar('admin')).toEqual(['factura.pdf']);
    expect(await buscar('peon')).toEqual([]);
  });

  it('un documento de otra finca: no se guarda la compra', async () => {
    const ajeno = await documento('dueno2', 'ajena.pdf');
    const r = await compra(ajeno);
    expect(r.error).toBe(true);
    expect(r.texto).toBe('No encontré ese documento.');
    const n = await db.transaccion(async (tx) => (await tx.query(`select 1 from compras where numero_factura = 'F-100'`)).rows.length);
    expect(n).toBe(0);
  });

  it('gasto, entrada de insumo y liquidación también lo aceptan', async () => {
    const g = await documento('admin', 'gasto.pdf');
    expect((await llamar('admin', 'registrar_gasto', { fecha: '2026-11-23', categoria: 'veterinario', monto: 1000, asignacion: 'general', documentoId: g })).error).toBe(false);
    expect(await filaDoc(g)).toMatchObject({ tipo: 'factura_gasto', vinculado: true });
    const i = await documento('dueno', 'pacas.pdf');
    expect((await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-11-20', cantidad: 10, costoUnitario: 3500, documentoId: i })).error).toBe(false);
    expect(await filaDoc(i)).toMatchObject({ tipo: 'factura_insumo', vinculado: true });
    const enInsumo = await db.transaccion(async (tx) => (await tx.query<{ documento_id: string }>(`select documento_id from insumo_compras`)).rows[0].documento_id);
    expect(enInsumo).toBe(i);
  });
});

describe('buscar y clasificar', () => {
  it('buscar_documentos lo tienen todos los puestos; clasificar también', async () => {
    for (const u of ['dueno', 'admin', 'contador', 'peon'] as const) {
      expect(await herramientasDe(db, u)).toEqual(expect.arrayContaining(['buscar_documentos', 'clasificar_documento']));
    }
  });

  it('el que la subió clasifica su foto como guía; otro (que no administra) no puede', async () => {
    const id = await documento('peon', 'guia-senasa.pdf');
    expect((await llamar('peon', 'clasificar_documento', { documentoId: id, tipo: 'guia', nota: 'Guía del 23/11' })).error).toBe(false);
    expect(await filaDoc(id)).toMatchObject({ tipo: 'guia' });
    const otro = await documento('dueno', 'de-dueno.pdf');
    const r = await llamar('peon', 'clasificar_documento', { documentoId: otro, tipo: 'guia' });
    expect(r.error).toBe(true);
    expect(r.texto).toBe('No encontré ese documento.');
  });

  it('buscar por texto sin tildes', async () => {
    await documento('dueno', 'Factura Cañas.pdf');
    await documento('dueno', 'otra.pdf');
    const r = await llamar('dueno', 'buscar_documentos', { texto: 'canas' });
    expect(r.datos.documentos.map((d: { nombre: string }) => d.nombre)).toEqual(['Factura Cañas.pdf']);
  });
});
