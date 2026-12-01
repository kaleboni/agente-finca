import { afterEach, describe, expect, it } from 'vitest';
import { modeloPara } from '../agent/lib/modelo.js';

const antes = process.env.AGENTE_MODELO;
afterEach(() => {
  if (antes === undefined) delete process.env.AGENTE_MODELO;
  else process.env.AGENTE_MODELO = antes;
});

describe('modelo del turno', () => {
  it('Sonnet 5.5 por defecto, también en aviso', () => {
    delete process.env.AGENTE_MODELO;
    expect(modeloPara('normal')).toBe('claude-sonnet-5-5');
    expect(modeloPara('aviso')).toBe('claude-sonnet-5-5');
  });

  it('al llegar al tope, Haiku 5.5', () => {
    expect(modeloPara('tope')).toBe('claude-haiku-5-5');
  });

  it('AGENTE_MODELO cambia el modelo base, no el del tope', () => {
    process.env.AGENTE_MODELO = 'claude-opus-5-5';
    expect(modeloPara('normal')).toBe('claude-opus-5-5');
    expect(modeloPara('tope')).toBe('claude-haiku-5-5');
  });
});
