import { describe, expect, it } from 'vitest';
import estilos from '../src/estilos.css?raw';

// Vea docs/sistema-de-diseno.md: las medidas salen de las variables de :root, no se escriben sueltas.
const reglas = estilos.replace(/\/\*[\s\S]*?\*\//g, '');
const valores = (propiedad: string) => [...reglas.matchAll(new RegExp(`(?<![\\w-])${propiedad}:\\s*([^;}]+)`, 'g'))].map((m) => m[1].trim());

describe('sistema de diseño', () => {
  it('lee los estilos de verdad', () => {
    expect(valores('font-size').length).toBeGreaterThan(20);
  });

  it('la letra usa solo los tamaños del sistema', () => {
    const sueltos = valores('font-size').filter((v) => !/^var\(--t-[\w-]+\)$/.test(v));
    // La base de toda la app y el mínimo de 16 px de los campos (para que el iPhone no acerque la pantalla).
    expect(sueltos).toEqual(['106.25%', 'max(16px, var(--t-cuerpo))']);
  });

  it('los radios salen del sistema', () => {
    const sueltos = valores('border-radius').flatMap((v) => v.replace(/var\([^)]*\)/g, '').match(/\d*\.?\d+(px|rem)/g) ?? []);
    expect(sueltos).toEqual([]);
  });

  it('ninguna medida de espacio va en rem', () => {
    const enRem = ['padding', 'gap', 'margin'].flatMap((p) => valores(p)).filter((v) => /rem/.test(v));
    expect(enRem).toEqual([]);
  });
});
