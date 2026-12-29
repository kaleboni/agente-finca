import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hoyCR, lineaDeHoy, textoPerfil, textoTope } from '../agent/lib/perfil.js';
import { opcionesDelModelo } from '../agent/lib/modelo.js';

const BIV = { nombre: 'BIV', region: 'pacifico_norte', canton: 'Cañas', perfil: 'Engorde de novillos.', rol: 'dueno', zonas: 12, animalesEnFinca: 46 };

describe('instrucciones de la finca', () => {
  it('lo que solo ve el dueño se dice así, no se inventa una razón (19-dic-2026: al administrador le dijo que la finca no guarda quién anota)', () => {
    const base = readFileSync(new URL('../agent/instructions.md', import.meta.url), 'utf8');
    expect(base).toMatch(/Quién anotó qué, el historial de cambios y el gasto de IA los ve solo el dueño: dígalo así\./);
  });

  it('el perfil y el puesto', () => {
    const t = textoPerfil(BIV);
    expect(t).toContain('BIV');
    expect(t).toContain('Pacífico Norte');
    expect(t).toContain('Cañas');
    expect(t).toContain('Su puesto: dueño');
    expect(t).toContain('Engorde de novillos.');
    expect(t).toContain('12 zonas y 46 animales en finca');
  });

  it('las instrucciones no traen la fecha: si cambian a mitad de la conversación, la API la rechaza (17-dic-2026)', () => {
    const t = textoPerfil(BIV);
    expect(t).not.toMatch(/Hoy es \d/);
    expect(t).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
    expect(t).toMatch(/fecha de hoy viene al inicio de cada mensaje/);
  });

  it('la fecha va en cada mensaje, en hora de Costa Rica', () => {
    expect(lineaDeHoy(new Date('2026-12-17T13:49:00Z'))).toMatch(/^Hoy es 17\/12\/2026/);
    expect(lineaDeHoy(new Date('2026-11-25T03:00:00Z'))).toMatch(/^Hoy es 24\/11\/2026/);
  });

  it('una finca nueva (sin zonas ni perfil) pide la guía de arranque', () => {
    const t = textoPerfil({ ...BIV, perfil: '', zonas: 0, animalesEnFinca: 0 });
    expect(t).toMatch(/arranque/);
    // Primero lo que la persona pide, y lo que falta se dice una vez: repetirlo en cada respuesta cansaba y confundía.
    expect(t).toMatch(/primero.*lo que la persona pide/i);
    expect(t).toMatch(/una sola vez/);
    expect(t).not.toMatch(/antes de cualquier otra cosa/);
  });

  it('el peón: nunca hablar de plata', () => {
    expect(textoPerfil({ ...BIV, rol: 'peon' })).toMatch(/Su puesto: peón.*no ve montos/s);
  });

  it('el aviso del tope', () => {
    expect(textoTope('tope')).toMatch(/tope mensual de IA/);
    expect(textoTope('normal')).toBe('');
  });

  it('hoy en Costa Rica', () => {
    expect(hoyCR(new Date('2026-11-25T03:00:00Z'))).toBe('2026-11-24');
  });
});

describe('opciones del modelo', () => {
  it('el razonamiento viejo que ya no calza se descarta en vez de tumbar la conversación', () => {
    expect(opcionesDelModelo().providerOptions.anthropic.thinking).toEqual({
      type: 'adaptive',
      blockBinding: { prefixMismatchBehavior: 'drop_block' },
    });
  });
});
