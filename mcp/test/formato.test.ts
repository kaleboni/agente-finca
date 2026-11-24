import { describe, expect, it } from 'vitest';
import { colones, fecha, kg, tabla } from '../src/herramientas/formato.js';

describe('formato', () => {
  it('fecha, kilos y colones como la app vieja', () => {
    expect(fecha('2026-12-25')).toBe('25/12/2026');
    expect(kg(327)).toBe('327,0 kg');
    expect(colones(1050000)).toMatch(/^₡.*050.*000$/);
    expect(colones(5062.5)).toMatch(/^₡.*5.*063$/);
  });

  it('tabla de filas densas', () => {
    expect(tabla(['Arete', 'Zona'], [['A1', 'Bajo 1'], ['A|2', null]])).toBe(
      '| Arete | Zona |\n| --- | --- |\n| A1 | Bajo 1 |\n| A\\|2 | — |');
    expect(tabla(['Arete'], [])).toBe('(sin registros)');
  });
});
