import { describe, expect, it } from 'vitest';
import {
  consumoDiarioPromedio, costoMezcla, costoPromedio, diasQueAlcanza, existencias, type MovInsumo,
} from '../src/calculos/insumos.js';

function diasDe(desde: string, hasta: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${desde}T00:00:00Z`); d <= new Date(`${hasta}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

describe('cálculos de insumos', () => {
  it('de 300 pacas quedan 200 el 25 de diciembre', () => {
    const movs: MovInsumo[] = [{ fecha: '2026-12-01', tipo: 'entrada', cantidad: 300 },
      ...diasDe('2026-12-01', '2026-12-25').map((f): MovInsumo => ({ fecha: f, tipo: 'salida', cantidad: 2 })),
      { fecha: '2026-12-10', tipo: 'salida', cantidad: 50 }];
    expect(existencias(movs, '2026-12-25')).toBe(200);
    expect(consumoDiarioPromedio(movs, '2026-12-25')).toBe(2);
    expect(diasQueAlcanza(200, 2)).toBe(100);
  });

  it('existencias ignoran lo que viene después de la fecha', () => {
    const movs: MovInsumo[] = [{ fecha: '2026-12-01', tipo: 'entrada', cantidad: 300 }, { fecha: '2026-12-05', tipo: 'salida', cantidad: 10 }];
    expect(existencias(movs, '2026-12-04')).toBe(300);
    expect(existencias(movs)).toBe(290);
  });

  it('un ajuste negativo resta', () => {
    expect(existencias([{ fecha: '2026-12-01', tipo: 'entrada', cantidad: 10 }, { fecha: '2026-12-02', tipo: 'ajuste', cantidad: -3 }])).toBe(7);
  });

  it('sin consumo no hay días', () => {
    expect(diasQueAlcanza(10, 0)).toBeNull();
    expect(consumoDiarioPromedio([], '2026-12-25')).toBe(0);
  });

  it('días que alcanza redondea hacia abajo', () => {
    expect(diasQueAlcanza(7, 2)).toBe(3);
    expect(diasQueAlcanza(-1, 2)).toBe(0);
  });

  it('costo promedio ponderado', () => {
    expect(costoPromedio([{ cantidad: 300, costoUnitario: 3500 }, { cantidad: 100, costoUnitario: 3900 }])).toBe(3600);
    expect(costoPromedio([])).toBeNull();
  });

  it('mezcla con todo su costo', () => {
    expect(costoMezcla([{ insumoId: 'paca', cantidad: 2 }, { insumoId: 'coquito', cantidad: 50 }],
      new Map([['paca', 3600], ['coquito', 250]])))
      .toEqual({ total: 19700, incompleto: false, sinCosto: [] });
  });

  it('mezcla con un insumo sin costo queda incompleta', () => {
    expect(costoMezcla([{ insumoId: 'paca', cantidad: 2 }, { insumoId: 'coquito', cantidad: 50 }],
      new Map<string, number | null>([['paca', 3600], ['coquito', null]])))
      .toEqual({ total: 7200, incompleto: true, sinCosto: ['coquito'] });
  });
});
