import { describe, expect, it } from 'vitest';
import { aColones, costoPorUnidad, repartirNota, repartirProporcional } from '../src/calculos/facturas.js';

const suma = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

describe('montos de la factura en colones', () => {
  it('con el tipo de cambio de la factura, a dos decimales', () => {
    expect(aColones(113, 506.25)).toBe(57206.25);
    expect(aColones(176360, 1)).toBe(176360);
    expect(aColones(0.333, 3)).toBe(1);
  });

  it('costo por unidad: lo pagado entre la cantidad', () => {
    expect(costoPorUnidad(151500, 10)).toBe(15150);
    expect(costoPorUnidad(100, 3)).toBe(33.33);
  });
});

describe('repartir en proporción', () => {
  it('suma exacto aunque no divida parejo', () => {
    const p = repartirProporcional(100, [1, 1, 1]);
    expect(suma(p)).toBe(100);
    expect(p.sort()).toEqual([33.33, 33.33, 33.34]);
    expect(repartirProporcional(1000, [300, 100])).toEqual([750, 250]);
  });

  it('montos negativos (nota de crédito) también suman exacto', () => {
    const p = repartirProporcional(-10, [2, 1]);
    expect(suma(p)).toBe(-10);
    expect(p).toEqual([-6.67, -3.33]);
  });

  it('pesos en cero no reciben; todos en cero, parejo; sin pesos, nada', () => {
    expect(repartirProporcional(50, [0, 5])).toEqual([0, 50]);
    expect(repartirProporcional(10, [0, 0])).toEqual([5, 5]);
    expect(repartirProporcional(10, [])).toEqual([]);
  });
});

describe('a qué registros le toca una nota de crédito o débito', () => {
  const originales = [
    { cabys: '111', descripcion: 'Concentrado', registroId: 'r1', tabla: 'insumo_movimientos', monto: 150000 },
    { cabys: '222', descripcion: 'Desparasitante', registroId: 'r2', tabla: 'gastos', monto: 25000 },
    { cabys: '222', descripcion: 'Vitamina', registroId: 'r3', tabla: 'gastos', monto: 5000 },
  ];

  it('por CABYS, y si hay varias con el mismo, por descripción', () => {
    expect(repartirNota([{ cabys: '111', descripcion: 'x', monto: 15000 }], originales)).toEqual([{ registroId: 'r1', tabla: 'insumo_movimientos', monto: 15000 }]);
    expect(repartirNota([{ cabys: '222', descripcion: 'VITAMINA ', monto: 1000 }], originales)).toEqual([{ registroId: 'r3', tabla: 'gastos', monto: 1000 }]);
  });

  it('mismo CABYS sin descripción igual: entre esas líneas, en proporción', () => {
    expect(repartirNota([{ cabys: '222', descripcion: 'otro', monto: 600 }], originales)).toEqual([
      { registroId: 'r2', tabla: 'gastos', monto: 500 }, { registroId: 'r3', tabla: 'gastos', monto: 100 },
    ]);
  });

  it('sin CABYS que coincida: toda la factura en proporción; varias líneas al mismo registro se suman', () => {
    const r = repartirNota([{ cabys: null, descripcion: 'Descuento', monto: 1800 }, { cabys: '111', descripcion: 'x', monto: 100 }], originales);
    expect(r).toEqual([
      { registroId: 'r1', tabla: 'insumo_movimientos', monto: 1600 },
      { registroId: 'r2', tabla: 'gastos', monto: 250 },
      { registroId: 'r3', tabla: 'gastos', monto: 50 },
    ]);
    expect(suma(r.map((x) => x.monto))).toBe(1900);
    expect(repartirNota([{ cabys: '1', descripcion: '', monto: 5 }], [])).toEqual([]);
  });
});
