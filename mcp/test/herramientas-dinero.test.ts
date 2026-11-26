import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);

async function costosDe(arete: string): Promise<number> {
  return db.transaccion(async (tx) => Number((await tx.query<{ t: number | null }>(
    `select sum(c.monto) as t from costos_animal c join animales a on a.id = c.animal_id where a.arete = $1 and c.concepto = 'gasto'`,
    [arete])).rows[0].t ?? 0));
}

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('gastos', () => {
  it('gasto por zona se reparte solo entre los que están ahí', async () => {
    for (const arete of ['T1', 'T2', 'T3']) await sembrarAnimal(db, { arete, zona: 'Bajo 1', fecha: '2026-11-01' });
    await sembrarAnimal(db, { arete: 'OTRO', zona: 'Bajo 2', fecha: '2026-11-01' });
    await llamar('admin', 'registrar_muerte', { arete: 'T3', fecha: '2026-12-19' });
    const r = await llamar('admin', 'registrar_gasto', { fecha: HOY, categoria: 'veterinario', monto: 1000, asignacion: 'zona', zona: 'Bajo 1' });
    expect(r.error).toBe(false);
    expect(r.datos.reparto).toEqual({ animales: 2, porAnimal: 500 });
    expect(await costosDe('T1')).toBe(500);
    expect(await costosDe('T3')).toBe(0);
    expect(await costosDe('OTRO')).toBe(0);
  });

  it('gasto por aretes y gasto general', async () => {
    for (const arete of ['T1', 'T2', 'T3']) await sembrarAnimal(db, { arete, zona: 'Bajo 1' });
    await llamar('admin', 'registrar_gasto', { fecha: HOY, categoria: 'veterinario', monto: 1000, asignacion: 'animales', aretes: ['T1', 'T2', 'T3'] });
    expect(await costosDe('T1')).toBe(333.33);
    const g = await llamar('admin', 'registrar_gasto', { fecha: HOY, categoria: 'combustible', monto: 20000, asignacion: 'general' });
    expect(g.datos.reparto).toBeNull();
    expect(await costosDe('T1')).toBe(333.33);
  });

  it('gasto a una zona sin animales: error y nada guardado', async () => {
    const r = await llamar('admin', 'registrar_gasto', { fecha: HOY, categoria: 'veterinario', monto: 1000, asignacion: 'zona', zona: 'Bajo 2' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No hay animales en Bajo 2/);
    expect((await llamar('dueno', 'resumen_gastos', { desde: '2026-12-01', hasta: HOY })).datos.total).toBe(0);
  });

  it('el contador consulta gastos pero no registra', async () => {
    const nombres = await herramientasDe(db, 'contador');
    expect(nombres).toEqual(expect.arrayContaining(['resumen_gastos', 'rentabilidad', 'historial_ventas', 'costo_estabulado']));
    expect(nombres).not.toContain('registrar_gasto');
    expect(nombres).not.toContain('mover_animales');
  });

  it('resumen de gastos por categoría y por zona', async () => {
    await sembrarAnimal(db, { arete: 'T1', zona: 'Bajo 1' });
    await llamar('admin', 'registrar_gasto', { fecha: '2026-12-05', categoria: 'veterinario', monto: 1000, asignacion: 'zona', zona: 'Bajo 1' });
    await llamar('admin', 'registrar_gasto', { fecha: '2026-12-06', categoria: 'combustible', monto: 20000, asignacion: 'general' });
    await llamar('admin', 'registrar_gasto', { fecha: '2026-11-06', categoria: 'combustible', monto: 99999, asignacion: 'general' });
    const cat = await llamar('contador', 'resumen_gastos', { desde: '2026-12-01', hasta: HOY });
    expect(cat.datos.total).toBe(21000);
    expect(cat.datos.grupos).toEqual([{ grupo: 'combustible', monto: 20000, n: 1 }, { grupo: 'veterinario', monto: 1000, n: 1 }]);
    const zona = await llamar('contador', 'resumen_gastos', { desde: '2026-12-01', hasta: HOY, agrupar: 'zona' });
    expect(zona.datos.grupos).toEqual([{ grupo: 'General', monto: 20000, n: 1 }, { grupo: 'Bajo 1', monto: 1000, n: 1 }]);
    const animal = await llamar('contador', 'resumen_gastos', { desde: '2026-12-01', hasta: HOY, agrupar: 'animal' });
    expect(animal.datos.grupos).toEqual([{ grupo: 'T1', monto: 1000, n: 1 }]);
  });
});

describe('precios', () => {
  it('fijar_precio_mercado por tipo cambia el valor de los animales', async () => {
    await sembrarAnimal(db, { arete: 'N1', zona: 'Bajo 1', tipo: 'Novillo', precioKg: 1450 });
    await sembrarAnimal(db, { arete: 'T1', zona: 'Bajo 1', tipo: 'Toro', precioKg: 1450 });
    const r = await llamar('admin', 'fijar_precio_mercado', { alcance: 'tipo', tipo: 'novillo', precioKg: 1600, fecha: '2026-12-10' });
    expect(r.error).toBe(false);
    const animales = (await llamar('dueno', 'buscar_animales')).datos.animales;
    expect(animales.find((a: { arete: string }) => a.arete === 'N1').precioMercado).toEqual({ precioKg: 1600, desde: '2026-12-10', fuente: 'tipo' });
    expect(animales.find((a: { arete: string }) => a.arete === 'T1').precioMercado.fuente).toBe('compra');
  });

  it('fijar_precio_mercado de un animal necesita el arete', async () => {
    const r = await llamar('admin', 'fijar_precio_mercado', { alcance: 'animal', precioKg: 1600, fecha: '2026-12-10' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/arete/);
  });

  it('rentabilidad ordena por ganancia', async () => {
    await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1', precioKg: 1500, pesoKg: 300, fecha: '2026-08-01' });
    await sembrarAnimal(db, { arete: 'A2', zona: 'Bajo 1', precioKg: 1700, pesoKg: 300, fecha: '2026-08-01' });
    await llamar('admin', 'fijar_precio_mercado', { alcance: 'global', precioKg: 1600, fecha: '2026-12-10' });
    const r = await llamar('contador', 'rentabilidad', { orden: 'ganancia' });
    expect(r.datos.animales.map((a: { arete: string; ganancia: number }) => [a.arete, a.ganancia])).toEqual([['A1', 30000], ['A2', -30000]]);
    expect(r.datos.totales).toMatchObject({ animales: 2, inversion: 960000, valorMercado: 960000, ganancia: 0 });
  });

  it('referencias por tipo salen de las ventas liquidadas', async () => {
    for (const [arete, fecha] of [['N1', '2026-10-01'], ['N2', '2026-10-01']]) {
      await sembrarAnimal(db, { arete, zona: 'Bajo 1', tipo: 'Novillo', precioKg: 1400, pesoKg: 300, fecha });
    }
    for (const [arete, precioKg, fecha, n] of [['N1', 1500, '2026-11-15', 'L-1'], ['N2', 1600, '2026-12-15', 'L-2']] as const) {
      await llamar('admin', 'crear_lote_venta', { fecha, subasta: 'Cañas', comisionPct: 3.5, nLiquidacion: n, animales: [{ arete, pesoKg: 400, precioKg }] });
      await llamar('admin', 'registrar_liquidacion_venta', { lote: n });
    }
    await llamar('admin', 'registrar_referencia_precio', { fecha: '2026-12-18', fuente: 'planta', lugar: 'El Arreo', tipo: 'Novillo', base: 'canal', precioKg: 2900 });
    const r = await llamar('contador', 'referencias_precio', { tipo: 'Novillo' });
    expect(r.datos.tipos).toEqual([{ tipo: 'Novillo', ultima: { precioKg: 1600, lugar: 'Cañas', fecha: '2026-12-15' }, promedio90: 1550, n: 2 }]);
    expect(r.datos.anotadas).toEqual([{ fecha: '2026-12-18', fuente: 'planta', lugar: 'El Arreo', tipo: 'Novillo', base: 'canal', precioKg: 2900 }]);
  });
});

describe('ventas', () => {
  it('lote de venta con avisos de mínimo y documentos', async () => {
    await sembrarAnimal(db, { arete: 'T1', zona: 'Bajo 1', precioKg: 1500, pesoKg: 300, iv: false });
    await sembrarAnimal(db, { arete: 'T2', zona: 'Bajo 1', precioKg: 1500, pesoKg: 300 });
    const r = await llamar('admin', 'crear_lote_venta', {
      fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 3.5,
      animales: [{ arete: 'T1', pesoKg: 320, precioKg: 1400 }, { arete: 'T2', pesoKg: 400, precioKg: 1600 }],
    });
    expect(r.error).toBe(false);
    expect(r.datos.bajoMinimo).toEqual(['T1']);
    expect(r.datos.sinDocumentos).toEqual([{ arete: 'T1', falta: ['IV'] }]);
    expect(r.datos.liquidacion.monto).toBe(320 * 1400 + 400 * 1600);
    expect(r.datos.textoWhatsApp.split('\n')[0]).toBe('Lote 15/12/2026 · Cañas');
    expect(r.datos.textoWhatsApp).toMatch(/T1 · Toro · 320,0 kg/);
    const quedan = (await llamar('peon', 'ganado_por_zona')).datos.zonas.find((z: { zona: string }) => z.zona === 'Bajo 1').cabezas;
    expect(quedan).toBe(0);
    expect((await llamar('peon', 'buscar_animales', { estado: 'vendido' })).datos.animales).toHaveLength(2);
  });

  it('no se vende un animal que no está en finca', async () => {
    await sembrarAnimal(db, { arete: 'T1', zona: 'Bajo 1' });
    await llamar('admin', 'registrar_muerte', { arete: 'T1', fecha: '2026-12-01' });
    const r = await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'T1', pesoKg: 320, precioKg: 1400 }] });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/T1 no está en finca/);
  });

  it('una venta con fecha anterior al último movimiento del animal se rechaza', async () => {
    const t1 = await sembrarAnimal(db, { arete: 'T1', zona: 'Bajo 1', fecha: '2026-11-01' });
    const { moverEnBase } = await import('./ayuda/db.js');
    await moverEnBase(db, t1, 'Bajo 2', '2026-12-10');
    const r = await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-05', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'T1', pesoKg: 320, precioKg: 1400 }] });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/T1: la fecha es anterior a su último movimiento/);
  });

  it('liquidación recalcula el neto', async () => {
    await sembrarAnimal(db, { arete: 'T1', zona: 'Bajo 1', precioKg: 1500, pesoKg: 400 });
    await sembrarAnimal(db, { arete: 'T2', zona: 'Bajo 1', precioKg: 1625, pesoKg: 400 });
    await llamar('admin', 'registrar_gasto', { fecha: '2026-12-01', categoria: 'veterinario', monto: 30000, asignacion: 'animales', aretes: ['T1'] });
    await llamar('admin', 'registrar_gasto', { fecha: '2026-12-01', categoria: 'veterinario', monto: 20000, asignacion: 'animales', aretes: ['T2'] });
    const lote = await llamar('admin', 'crear_lote_venta', {
      fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 3, animales: [{ arete: 'T1', pesoKg: 440, precioKg: 1450 }, { arete: 'T2', pesoKg: 490, precioKg: 1450 }] });
    const r = await llamar('admin', 'registrar_liquidacion_venta', {
      lote: lote.datos.loteId, nLiquidacion: 'LQ-9', comisionPct: 3.5, adelanto: 20000,
      animales: [{ arete: 'T1', pesoKg: 450, precioKg: 1500, flete: 5000 }, { arete: 't2', pesoKg: 500, precioKg: 1500, flete: 5000 }] });
    expect(r.error).toBe(false);
    expect(r.datos.liquidacion).toMatchObject({ monto: 1425000, comision: 49875, neto: 45125 });
    expect(r.datos.liquidacion.porAnimal.map((x: { neto: number }) => x.neto)).toEqual([5062.5, 40062.5]);
    const h = await llamar('contador', 'historial_ventas', { agrupar: 'lote' });
    expect(h.datos.lotes).toEqual([expect.objectContaining({ estado: 'liquidado', nLiquidacion: 'LQ-9', animales: 2, monto: 1425000, neto: 45125 })]);
    const porAnimal = await llamar('contador', 'historial_ventas', { agrupar: 'animal', texto: 'T2' });
    expect(porAnimal.datos.ventas).toEqual([expect.objectContaining({
      arete: 'T2', pesoCompraKg: 400, pesoVentaKg: 500, precioKgCompra: 1625, precioKgVenta: 1500, costos: 20000, ganancia: 40062.5 })]);
  });

  it('liquidar un lote que no existe: error', async () => {
    const r = await llamar('admin', 'registrar_liquidacion_venta', { lote: 'NO-EXISTE' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No encontré el lote NO-EXISTE/);
  });

  it('liquidar con un arete que no es del lote: error', async () => {
    await sembrarAnimal(db, { arete: 'T1', zona: 'Bajo 1', precioKg: 1500 });
    await sembrarAnimal(db, { arete: 'T2', zona: 'Bajo 1', precioKg: 1500 });
    const lote = await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'T1', pesoKg: 400, precioKg: 1500 }] });
    const r = await llamar('admin', 'registrar_liquidacion_venta', { lote: lote.datos.loteId, animales: [{ arete: 'T2', precioKg: 1600 }] });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/T2 no está en ese lote/);
  });
});
