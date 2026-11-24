import { describe, expect, it } from 'vitest';
import { hoyCR, textoPerfil, textoTope } from '../agent/lib/perfil.js';

const BIV = { nombre: 'BIV', region: 'pacifico_norte', canton: 'Cañas', perfil: 'Engorde de novillos.', rol: 'dueno', zonas: 12, animalesEnFinca: 46 };

describe('instrucciones de la finca', () => {
  it('el perfil, la fecha y el puesto', () => {
    const t = textoPerfil(BIV, '2026-11-24');
    expect(t).toContain('BIV');
    expect(t).toContain('Pacífico Norte');
    expect(t).toContain('Cañas');
    expect(t).toContain('Hoy es 24/11/2026');
    expect(t).toContain('Su puesto: dueño');
    expect(t).toContain('Engorde de novillos.');
    expect(t).toContain('12 zonas y 46 animales en finca');
  });

  it('una finca nueva (sin zonas ni perfil) pide la guía de arranque', () => {
    const t = textoPerfil({ ...BIV, perfil: '', zonas: 0, animalesEnFinca: 0 }, '2026-11-24');
    expect(t).toMatch(/arranque/);
  });

  it('el peón: nunca hablar de plata', () => {
    expect(textoPerfil({ ...BIV, rol: 'peon' }, '2026-11-24')).toMatch(/Su puesto: peón.*no ve montos/s);
  });

  it('el aviso del tope', () => {
    expect(textoTope('tope')).toMatch(/tope mensual de IA/);
    expect(textoTope('normal')).toBe('');
  });

  it('hoy en Costa Rica', () => {
    expect(hoyCR(new Date('2026-11-25T03:00:00Z'))).toBe('2026-11-24');
  });
});
