import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const animal = (r: { datos: any }, arete: string) => r.datos.animales.find((a: { arete: string }) => a.arete === arete);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

/**
 * T1 y T2 todo noviembre en el estabulado; T3 en potrero. El mixer lleva 20 kg de coquito (₡200/kg) y 2 pacas (₡3.600)
 * por día para las 2 cabezas: a cada una 10 kg de coquito y 1 paca al día, ₡5.600 al día. Un gasto veterinario de ₡999
 * se reparte entre los tres. Se venden el 1 de diciembre (30 días).
 */
async function loteDeNoviembre(): Promise<string> {
  await sembrarAnimal(db, { arete: 'T1', zona: 'Estabulado', pesoKg: 300, precioKg: 1000 });
  await sembrarAnimal(db, { arete: 'T2', zona: 'Estabulado', pesoKg: 300, precioKg: 1000 });
  await sembrarAnimal(db, { arete: 'T3', zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
  await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-11-01', cantidad: 2000, costoUnitario: 200 });
  await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-11-01', cantidad: 300, costoUnitario: 3600 });
  await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-11-01', lineas: [{ insumo: 'Coquito', cantidadDiaria: 20 }, { insumo: 'Paca', cantidadDiaria: 2 }] });
  await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-11-30' });
  await llamar('admin', 'registrar_gasto', { fecha: '2026-11-10', categoria: 'veterinario', monto: 999, asignacion: 'animales', aretes: ['T1', 'T2', 'T3'] });
  const lote = await llamar('admin', 'crear_lote_venta', {
    fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 3.5, nLiquidacion: 'L-1',
    animales: [{ arete: 'T1', pesoKg: 360, precioKg: 1100 }, { arete: 'T2', pesoKg: 330, precioKg: 1100 }, { arete: 'T3', pesoKg: 320, precioKg: 1100 }],
  });
  expect(lote.error).toBe(false);
  return lote.datos.loteId;
}

describe('cierre_lote: permisos', () => {
  it('lo tienen dueño, administrador y contador; el peón no', async () => {
    for (const u of ['dueno', 'admin', 'contador'] as const) expect(await herramientasDe(db, u)).toContain('cierre_lote');
    expect(await herramientasDe(db, 'peon')).not.toContain('cierre_lote');
    const r = await llamar('peon', 'cierre_lote');
    expect(r.error).toBe(true);
    expect(r.texto).not.toMatch(/₡/);
  });
});

describe('cierre_lote', () => {
  it('sin lotes lo dice', async () => {
    const r = await llamar('contador', 'cierre_lote');
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/todavía no tiene lotes de venta/);
  });

  it('por animal y del lote, estimado mientras no se liquida', async () => {
    const loteId = await loteDeNoviembre();
    const r = await llamar('contador', 'cierre_lote');
    expect(r.error).toBe(false);
    expect(r.datos).toMatchObject({ loteId, estado: 'en_subasta', estimado: true, comparacion: null });
    expect(r.texto).toMatch(/no está liquidado/);
    expect(r.texto).toMatch(/ganancia .*\(estimada\)/);

    // T1: 60 kg en 30 días; ₡168.000 de alimento + ₡333 de gasto; 300 kg de coquito → conversión 5.
    expect(animal(r, 'T1')).toMatchObject({
      dias: 30, pesoIngresoKg: 300, pesoVentaKg: 360, kgGanados: 60, kgPorDia: 2, compra: 300_000,
      alimento: 168_000, otrosCostos: 333, costosFinca: 168_333, costoKgGanado: 2805.55, alimentoKg: 300, conversion: 5, diasEstabulado: 30,
    });
    expect(animal(r, 'T1').alimentoOtras).toEqual([{ insumo: 'Paca', unidad: 'paca', cantidad: 30 }]);
    expect(animal(r, 'T2')).toMatchObject({ kgGanados: 30, conversion: 10 });
    // T3 nunca estuvo en el estabulado: sin alimento ni conversión, solo su parte del gasto.
    expect(animal(r, 'T3')).toMatchObject({ kgGanados: 20, alimento: 0, otrosCostos: 333, alimentoKg: null, conversion: null });

    expect(r.datos.totales).toMatchObject({
      cabezas: 3, kgGanados: 110, conConversion: 2, alimentoKg: 600, conversion: 6.67, // 600 kg ÷ 90 kg de T1 y T2
      alimento: 336_000, otrosCostos: 999, costosFinca: 336_999, costoKgGanado: 3063.63,
    });
    expect(r.texto).toMatch(/T3: no estuvo en el estabulado/);
    expect(r.texto).toMatch(/60 pacas de Paca/);
  });

  it('la ganancia es la misma de la liquidación y del historial de ventas', async () => {
    await loteDeNoviembre();
    const r = await llamar('dueno', 'cierre_lote', { lote: 'L-1' });
    const h = await llamar('dueno', 'historial_ventas', { agrupar: 'animal' });
    for (const v of h.datos.ventas as { arete: string; ganancia: number; monto: number }[]) {
      expect(animal(r, v.arete)).toMatchObject({ ganancia: v.ganancia, ingreso: v.monto });
    }
    const lotes = await llamar('dueno', 'historial_ventas');
    expect(r.datos.totales.ganancia).toBe(lotes.datos.lotes[0].neto);
    expect(r.datos.totales.ingreso).toBe(lotes.datos.lotes[0].monto);
  });

  it('al liquidar deja de ser estimado y toma los kilos reales', async () => {
    await loteDeNoviembre();
    await llamar('admin', 'registrar_liquidacion_venta', { lote: 'L-1', animales: [{ arete: 'T2', pesoKg: 340 }] });
    const r = await llamar('admin', 'cierre_lote', { lote: 'L-1' });
    expect(r.datos).toMatchObject({ estado: 'liquidado', estimado: false });
    expect(r.texto).not.toMatch(/estimad/);
    expect(animal(r, 'T2')).toMatchObject({ pesoVentaKg: 340, kgGanados: 40, conversion: 7.5 });
  });

  it('compara con el lote liquidado anterior y elige por subasta o fecha', async () => {
    await loteDeNoviembre();
    await llamar('admin', 'registrar_liquidacion_venta', { lote: 'L-1' });
    await sembrarAnimal(db, { arete: 'T4', zona: 'Bajo 1', pesoKg: 280, precioKg: 1000, fecha: '2026-11-15' });
    await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-15', subasta: 'Upala', comisionPct: 3.5, animales: [{ arete: 'T4', pesoKg: 300, precioKg: 1200 }] });

    const ultimo = await llamar('contador', 'cierre_lote');
    expect(ultimo.datos).toMatchObject({ subasta: 'Upala', fecha: '2026-12-15' });
    expect(ultimo.datos.comparacion.lotes).toHaveLength(1);
    expect(ultimo.datos.comparacion.promedio).toMatchObject({ lotes: 1, conversion: 6.67 });
    expect(ultimo.texto).toMatch(/Contra el lote liquidado anterior: .*conversión — \(antes 6,67\)/);
    // T4 tiene compra pero nunca estuvo en el estabulado.
    expect(animal(ultimo, 'T4')).toMatchObject({ dias: 30, kgGanados: 20, conversion: null });

    expect((await llamar('contador', 'cierre_lote', { subasta: 'cañas' })).datos.nLiquidacion).toBe('L-1');
    expect((await llamar('contador', 'cierre_lote', { fecha: '2026-12-01' })).datos.nLiquidacion).toBe('L-1');
    const nada = await llamar('contador', 'cierre_lote', { fecha: '2026-12-02' });
    expect(nada.error).toBe(true);
    expect(nada.texto).toMatch(/No hay un lote del 02\/12\/2026/);
    expect((await llamar('contador', 'cierre_lote', { lote: 'NO-EXISTE' })).error).toBe(true);
  });

  it('dice qué falta: días fuera del estabulado, sin compra y mixer sin costo', async () => {
    // T5 pasa 10 días en potrero y 20 en el estabulado; T6 no tiene línea de compra; el coquito no tiene costo.
    const t5 = await sembrarAnimal(db, { arete: 'T5', zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
    await sembrarAnimal(db, { arete: 'T6', zona: 'Estabulado', pesoKg: 300 });
    await llamar('admin', 'mover_animales', { aretes: ['T5'], zona: 'Estabulado', fecha: '2026-11-11' });
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-11-01', cantidad: 2000 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-11-01', lineas: [{ insumo: 'Coquito', cantidadDiaria: 20 }] });
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-11-30' });
    await llamar('admin', 'crear_lote_venta', {
      fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'T5', pesoKg: 350, precioKg: 1100 }, { arete: 'T6', pesoKg: 350, precioKg: 1100 }],
    });
    expect(t5).toBeTruthy();
    const r = await llamar('dueno', 'cierre_lote');
    // T6: 10 días solo (20 kg al día) y 20 con T5 (10 kg al día) → 400 kg; T5: 20 días a 10 kg → 200 kg.
    expect(animal(r, 'T5')).toMatchObject({ diasEstabulado: 20, alimentoKg: 200, conversion: null });
    expect(animal(r, 'T6')).toMatchObject({ diasEstabulado: 30, alimentoKg: 400, conversion: 8, sinCompra: true });
    expect(r.datos.alimentoSinCosto).toEqual(['Coquito']);
    expect(r.texto).toMatch(/T5: pasó 10 días fuera del estabulado/);
    expect(r.texto).toMatch(/Sin costo de compra anotado: T6/);
    expect(r.texto).toMatch(/Coquito no tenía costo/);
  });
});
