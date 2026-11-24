import { describe, expect, it } from 'vitest';
import {
  liquidarLote, parametrosVenta, precioActualizado, precioMercadoVigente, precioMinimo, redondear2, rentabilidad, repartir,
  type PrecioMercado, type VentaLiquidada,
} from '../src/calculos/dinero.js';

const v = (fecha: string, comisionPct: number | null, flete: number): VentaLiquidada => ({ fecha, comisionPct, flete });
let n = 0;
const precio = (fecha: string, alcance: PrecioMercado['alcance'], precioKg: number, extra: Partial<PrecioMercado> = {}): PrecioMercado =>
  ({ fecha, orden: String(++n).padStart(6, '0'), alcance, animalId: null, tipo: null, precioKg, ...extra });
const NOVILLO = { id: 'a1', tipo: 'Novillo', precioKgCompra: 1450 };

describe('cálculos de dinero', () => {
  it('reparto como la app vieja', () => {
    expect(repartir(1000, 3)).toBe(333.33);
    expect(repartir(1000, 0)).toBe(0);
    expect(redondear2(1.005 * 1000)).toBe(1005);
  });

  it('parámetros de venta', () => {
    expect(parametrosVenta([])).toEqual({ comisionPct: 3.5, fletePromedio: 0 });
    expect(parametrosVenta([v('2026-09-01', 3, 10000), v('2026-10-01', null, 20000), v('2026-11-01', 4, 30000)]))
      .toEqual({ comisionPct: 4, fletePromedio: 20000 });
    expect(parametrosVenta([v('2026-11-01', null, 30000), v('2026-09-01', 3, 10000)]))
      .toEqual({ comisionPct: 3, fletePromedio: 20000 });
  });

  it('parámetros de venta usan solo las últimas 20', () => {
    const viejas = Array.from({ length: 5 }, (_, i) => v(`2025-01-0${i + 1}`, 9, 100000));
    const nuevas = Array.from({ length: 20 }, (_, i) => v(`2026-02-${String(i + 1).padStart(2, '0')}`, 3, 10000));
    expect(parametrosVenta([...viejas, ...nuevas])).toEqual({ comisionPct: 3, fletePromedio: 10000 });
  });

  it('precio mínimo', () => {
    expect(precioMinimo({ totalCompra: 600000, costos: 50000, pesoKg: 400 }, { comisionPct: 3.5, fletePromedio: 10000 }))
      .toBeCloseTo(1709.84, 2);
    expect(precioMinimo({ totalCompra: 1, costos: 0, pesoKg: 0 }, { comisionPct: 3.5, fletePromedio: 0 })).toBeNull();
    expect(precioMinimo({ totalCompra: 1, costos: 0, pesoKg: 400 }, { comisionPct: 100, fletePromedio: 0 })).toBeNull();
  });

  it('liquidación de un lote', () => {
    const r = liquidarLote([
      { pesoKg: 450, precioKg: 1500, flete: 5000, totalCompra: 600000, costos: 30000 },
      { pesoKg: 500, precioKg: 1500, flete: 5000, totalCompra: 650000, costos: 20000 }], 3.5, 20000);
    expect(r.monto).toBe(1425000);
    expect(r.comision).toBe(49875);
    expect(r.adelanto).toBe(20000);
    expect(r.flete).toBe(10000);
    expect(r.totalCompra).toBe(1250000);
    expect(r.costos).toBe(50000);
    expect(r.neto).toBe(45125);
    expect(r.porAnimal.map((x) => x.neto)).toEqual([5062.5, 40062.5]);
    expect(r.porAnimal[0]).toEqual({ monto: 675000, comision: 24937.5, adelanto: 10000, neto: 5062.5 });
  });

  it('un lote vacío no divide entre cero', () => {
    expect(liquidarLote([], 3.5, 0)).toMatchObject({ monto: 0, comision: 0, neto: 0, porAnimal: [] });
  });

  it('el precio de mercado más reciente gana', () => {
    const precios = [precio('2026-09-01', 'animal', 1600, { animalId: 'a1' }), precio('2026-10-01', 'global', 1400),
      precio('2026-11-01', 'tipo', 1500, { tipo: 'Novillo' })];
    expect(precioMercadoVigente(NOVILLO, precios)).toEqual({ precioKg: 1500, desde: '2026-11-01', fuente: 'tipo' });
  });

  it('el mismo día gana el último registrado; los de otro animal u otro tipo no cuentan', () => {
    const precios = [precio('2026-11-01', 'global', 1400), precio('2026-11-01', 'animal', 1650, { animalId: 'a1' }),
      precio('2026-12-01', 'animal', 9999, { animalId: 'a2' }), precio('2026-12-01', 'tipo', 8888, { tipo: 'Toro' })];
    expect(precioMercadoVigente(NOVILLO, precios)).toEqual({ precioKg: 1650, desde: '2026-11-01', fuente: 'animal' });
  });

  it('sin precios se usa el de compra', () => {
    expect(precioMercadoVigente(NOVILLO, [])).toEqual({ precioKg: 1450, desde: null, fuente: 'compra' });
  });

  it('precio actualizado como la app vieja: precio propio de mercado o ya pesado', () => {
    expect(precioActualizado('compra', false)).toBe(false);
    expect(precioActualizado('compra', true)).toBe(true);
    expect(precioActualizado('tipo', false)).toBe(true);
  });

  it('rentabilidad', () => {
    expect(rentabilidad({ totalCompra: 600000, costos: 50000, pesoKg: 450, precioMercadoKg: 1500, fechaIngreso: '2026-08-01' }, '2026-11-01'))
      .toEqual({ valorMercado: 675000, ganancia: 25000, dias: 92, porDia: 271.74 });
    expect(rentabilidad({ totalCompra: 600000, costos: 0, pesoKg: 450, precioMercadoKg: 1500, fechaIngreso: '2026-11-01' }, '2026-11-01'))
      .toMatchObject({ dias: 0, porDia: null });
  });
});
