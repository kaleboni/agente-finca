import { describe, expect, it } from 'vitest';
import { costoUsd, nivelConsumo } from '../src/calculos/consumo.js';

const uso = (i: number, o: number, cr = 0, cw = 0) => ({ inputTokens: i, outputTokens: o, cacheReadTokens: cr, cacheWriteTokens: cw });

describe('costo de IA', () => {
  it('con los precios por millón de cada modelo', () => {
    expect(costoUsd('claude-opus-5-5', uso(1_000_000, 100_000))).toBe(6);
    expect(costoUsd('claude-haiku-5-5', uso(1_000_000, 1_000_000))).toBe(0.6);
    expect(costoUsd('claude-sonnet-5-5', uso(500_000, 100_000))).toBe(2);
  });

  it('la caché se cobra aparte: lectura barata, escritura a 1,25 veces la entrada', () => {
    expect(costoUsd('claude-opus-5-5', uso(0, 0, 1_000_000, 0))).toBe(0.2);
    expect(costoUsd('claude-opus-5-5', uso(0, 0, 0, 1_000_000))).toBe(5);
  });

  it('un modelo desconocido se cobra como Opus 5.5', () => {
    expect(costoUsd('otro-modelo', uso(1_000_000, 100_000))).toBe(6);
  });

  it('seis decimales', () => {
    expect(costoUsd('claude-opus-5-5', uso(1234, 567))).toBe(0.016276);
  });

  it('nivel del mes contra el tope', () => {
    expect(nivelConsumo(8, 10)).toEqual({ porcentaje: 80, nivel: 'aviso' });
    expect(nivelConsumo(7.99, 10)).toEqual({ porcentaje: 79.9, nivel: 'normal' });
    expect(nivelConsumo(10, 10)).toEqual({ porcentaje: 100, nivel: 'tope' });
    expect(nivelConsumo(50, null)).toEqual({ porcentaje: null, nivel: 'normal' });
    expect(nivelConsumo(1, 0)).toEqual({ porcentaje: null, nivel: 'normal' });
  });
});
