import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agrupar, cuando, diaCorto, diaLargo, diasDesde, fechaLegible, mesDe } from '../src/fechas.js';

// Las 11 de la noche del 30 de diciembre en Costa Rica: en Londres ya es 31.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-31T05:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('las fechas, como se dicen en la finca', () => {
  it('hoy lleva la hora; ayer, la palabra; lo demás, el día', () => {
    expect(cuando('2026-12-30T13:10:00Z')).toMatch(/7:10/);
    expect(cuando('2026-12-30T04:00:00Z')).toBe('Ayer');
    expect(cuando('2026-12-24T15:00:00Z')).toBe('24 dic');
    expect(cuando('2025-12-24T15:00:00Z')).toBe('24 dic 2025');
  });

  it('cuenta los días en la hora de Costa Rica, no en la de Londres', () => {
    expect(diasDesde('2026-12-31T04:59:00Z')).toBe(0);
    expect(diasDesde('2026-12-23')).toBe(7);
  });

  it('una fecha sin hora no se corre al día de antes', () => {
    expect(diaCorto('2026-12-01')).toBe('1 dic');
    expect(mesDe('2026-12-01')).toBe('Diciembre');
    expect(fechaLegible('2026-12-30')).toBe('hoy, mié 30 dic');
    expect(diaLargo('2026-12-30', 35)).toBe('3 de febrero');
  });

  it('agrupa lo seguido y respeta el orden', () => {
    expect(agrupar([1, 1, 2, 1], String)).toEqual([{ nombre: '1', de: [1, 1] }, { nombre: '2', de: [2] }, { nombre: '1', de: [1] }]);
  });
});
