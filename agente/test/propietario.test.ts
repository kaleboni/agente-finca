import { describe, expect, it } from 'vitest';
import { mismoPropietario } from '../agent/lib/propietario.js';

describe('una conversación es de un usuario en una finca', () => {
  const dueno = { principalId: 'u-1', empresaId: 'e-1' };
  it('el primer turno la reclama', () => {
    expect(mismoPropietario(null, dueno)).toBe(true);
  });
  it('el mismo usuario en la misma finca sigue', () => {
    expect(mismoPropietario(dueno, { principalId: 'u-1', empresaId: 'e-1' })).toBe(true);
  });
  it('otro usuario, otra finca o sin usuario: no', () => {
    expect(mismoPropietario(dueno, { principalId: 'u-2', empresaId: 'e-1' })).toBe(false);
    expect(mismoPropietario(dueno, { principalId: 'u-1', empresaId: 'e-2' })).toBe(false);
    expect(mismoPropietario(dueno, null)).toBe(false);
  });
});
