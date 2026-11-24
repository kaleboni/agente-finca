import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = '2026-12-20') => llamarEn(db, u, h, args, hoy);
const contar = async (sql: string) => db.transaccion(async (tx) => (await tx.query(sql)).rows.length);
const cabezasEn = async (zona: string) =>
  (await llamar('peon', 'ganado_por_zona')).datos.zonas.find((z: { zona: string }) => z.zona === zona).cabezas;

const compraCanas = () => llamar('dueno', 'registrar_compra', {
  fecha: '2026-11-23', subasta: 'Cañas', numeroFactura: 'F-100', zona: 'Bajo 1',
  animales: [{ arete: 'T1', tipo: 'Toro', pesoKg: 300, precioKg: 1500, flete: 5000 }, { arete: 'T2', tipo: 'Toro', pesoKg: 320, precioKg: 1500 }],
});

describe('registros de ganado', () => {
  it('el peón recibe las herramientas de campo pero no las de compra', async () => {
    const nombres = await herramientasDe(db, 'peon');
    expect(nombres).toEqual(expect.arrayContaining(['mover_animales', 'registrar_pesa', 'registrar_muerte']));
    expect(nombres).not.toContain('registrar_compra');
    expect(nombres).not.toContain('rentabilidad');
  });

  it('registrar_compra deja los toros en su potrero', async () => {
    const r = await compraCanas();
    expect(r.error).toBe(false);
    expect(r.datos.total).toBe(300 * 1500 + 5000 + 320 * 1500);
    expect(r.datos.animales.map((a: { arete: string }) => a.arete)).toEqual(['T1', 'T2']);
    expect(await cabezasEn('Bajo 1')).toBe(2);
    const t1 = (await llamar('dueno', 'historial_animal', { arete: 'T1' })).datos;
    expect(t1.compra).toMatchObject({ subasta: 'Cañas', numeroFactura: 'F-100', monto: 450000, flete: 5000, totalCompra: 455000 });
    expect(t1.movimientos).toEqual([expect.objectContaining({ fecha: '2026-11-23', de: null, a: 'Bajo 1', motivo: 'ingreso' })]);
  });

  it('arete repetido en finca: error y nada guardado', async () => {
    await compraCanas();
    const r = await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-24', subasta: 'Upala', zona: 'Bajo 2',
      animales: [{ arete: 'T3', tipo: 'Toro', pesoKg: 300, precioKg: 1500 }, { arete: 't1', tipo: 'Toro', pesoKg: 310, precioKg: 1500 }],
    });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/t1 ya está en finca/);
    expect(await contar(`select 1 from animales`)).toBe(2);
    expect(await contar(`select 1 from compras`)).toBe(1);
  });

  it('el mismo arete dos veces en una compra: error', async () => {
    const r = await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-24', subasta: 'Upala', zona: 'Bajo 2',
      animales: [{ arete: 'T3', tipo: 'Toro', pesoKg: 300, precioKg: 1500 }, { arete: 'T3', tipo: 'Toro', pesoKg: 310, precioKg: 1500 }],
    });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/T3 viene repetido/);
    expect(await contar(`select 1 from animales`)).toBe(0);
  });

  it('mover_animales los cambia de zona', async () => {
    await compraCanas();
    const r = await llamar('peon', 'mover_animales', { aretes: ['T1', 'T2'], zona: 'Panamá Afuera', fecha: '2026-12-01' });
    expect(r.error).toBe(false);
    expect(r.datos.movidos).toEqual([{ arete: 'T1', de: 'Bajo 1', a: 'Panamá Afuera' }, { arete: 'T2', de: 'Bajo 1', a: 'Panamá Afuera' }]);
    expect(await cabezasEn('Panamá Afuera')).toBe(2);
    expect(await cabezasEn('Bajo 1')).toBe(0);
  });

  it('mover un animal sin ubicación lo deja en la zona', async () => {
    await sembrarAnimal(db, { arete: 'S1', zona: null });
    const r = await llamar('peon', 'mover_animales', { aretes: ['S1'], zona: 'Bajo 2', fecha: '2026-12-01' });
    expect(r.datos.movidos).toEqual([{ arete: 'S1', de: null, a: 'Bajo 2' }]);
  });

  it('mover un animal de otra finca no se puede', async () => {
    await sembrarAnimal(db, { arete: 'X9', zona: 'Potrero Uno', empresa: IDS.otra });
    const r = await llamar('peon', 'mover_animales', { aretes: ['X9'], zona: 'Bajo 1', fecha: '2026-12-01' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No encontré el animal X9/);
    expect(await contar(`select 1 from movimientos where motivo = 'traslado'`)).toBe(0);
  });

  it('mover con fecha anterior al ingreso falla', async () => {
    await compraCanas();
    const r = await llamar('peon', 'mover_animales', { aretes: ['T1'], zona: 'Bajo 2', fecha: '2026-11-20' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/anterior al ingreso de T1/);
  });

  it('mover es todo o nada', async () => {
    await compraCanas();
    const r = await llamar('peon', 'mover_animales', { aretes: ['T1', 'NOEXISTE'], zona: 'Bajo 2', fecha: '2026-12-01' });
    expect(r.error).toBe(true);
    expect(await cabezasEn('Bajo 1')).toBe(2);
  });

  it('mover a la zona donde ya está: error', async () => {
    await compraCanas();
    const r = await llamar('peon', 'mover_animales', { aretes: ['T1'], zona: 'bajo 1', fecha: '2026-12-01' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/T1 ya está en Bajo 1/);
  });

  it('registrar_pesa calcula la diferencia', async () => {
    await compraCanas();
    const r = await llamar('peon', 'registrar_pesa', { fecha: '2026-12-08', zona: 'Bajo 1', pesos: [{ arete: 'T1', pesoKg: 315 }] });
    expect(r.error).toBe(false);
    expect(r.datos.pesos).toEqual([{ arete: 'T1', pesoKg: 315, anteriorKg: 300, diferenciaKg: 15, kgDia: 1 }]);
    const r2 = await llamar('peon', 'registrar_pesa', { fecha: '2026-12-18', pesos: [{ arete: 'T1', pesoKg: 330 }] });
    expect(r2.datos.pesos[0]).toMatchObject({ anteriorKg: 315, diferenciaKg: 15, kgDia: 1.5 });
    expect((await llamar('peon', 'buscar_animales', { texto: 'T1' })).datos.animales[0].pesoActualKg).toBe(330);
  });

  it('registrar_pesa de un animal que no está en finca: error', async () => {
    await compraCanas();
    await llamar('peon', 'registrar_muerte', { arete: 'T2', fecha: '2026-12-01' });
    const r = await llamar('peon', 'registrar_pesa', { fecha: '2026-12-08', pesos: [{ arete: 'T1', pesoKg: 315 }, { arete: 'T2', pesoKg: 330 }] });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/T2 no está en finca/);
    expect(await contar(`select 1 from pesajes`)).toBe(0);
  });

  it('registrar_muerte saca al animal de la zona', async () => {
    await compraCanas();
    const peon = await llamar('peon', 'registrar_muerte', { arete: 'T1', fecha: '2026-12-01', motivo: 'rayo' });
    expect(peon.error).toBe(false);
    expect(peon.datos).not.toHaveProperty('perdida');
    expect(await cabezasEn('Bajo 1')).toBe(1);
    expect((await llamar('peon', 'buscar_animales', { estado: 'muerto' })).datos.animales.map((a: { arete: string }) => a.arete)).toEqual(['T1']);
  });

  it('registrar_muerte le dice la pérdida a quien ve dinero', async () => {
    await compraCanas();
    const r = await llamar('dueno', 'registrar_muerte', { arete: 'T1', fecha: '2026-12-01' });
    expect(r.datos.perdida).toBe(455000);
  });

  it('una muerte con fecha anterior a su último movimiento se rechaza', async () => {
    await compraCanas();
    await llamar('peon', 'mover_animales', { aretes: ['T2'], zona: 'Estabulado', fecha: '2026-12-10' });
    const r = await llamar('peon', 'registrar_muerte', { arete: 'T2', fecha: '2026-12-08' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/anterior a su último movimiento \(10\/12\/2026, a Estabulado\)/);
    expect(await cabezasEn('Estabulado')).toBe(1);
    expect((await llamar('peon', 'registrar_muerte', { arete: 'T2', fecha: '2026-12-10' })).error).toBe(false);
  });

  it('un animal muerto no se puede volver a matar ni mover', async () => {
    await compraCanas();
    await llamar('peon', 'registrar_muerte', { arete: 'T1', fecha: '2026-12-01' });
    expect((await llamar('peon', 'registrar_muerte', { arete: 'T1', fecha: '2026-12-02' })).texto).toMatch(/T1 no está en finca/);
    expect((await llamar('peon', 'mover_animales', { aretes: ['T1'], zona: 'Bajo 2', fecha: '2026-12-02' })).texto).toMatch(/T1 no está en finca/);
  });
});
