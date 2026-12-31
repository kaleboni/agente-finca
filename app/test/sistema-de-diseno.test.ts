import { describe, expect, it } from 'vitest';
import estilos from '../src/estilos.css?raw';
import icono from '../public/icono.svg?raw';
import hoja from '../src/componentes/Hoja.tsx?raw';
import iconos from '../src/componentes/Iconos.tsx?raw';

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

  // Los pares de letra y fondo que usa la app. 4,5 a 1 es lo mínimo para leer letra de este tamaño.
  const CLARO = reglas.match(/:root\s*\{([\s\S]*?)\n\}/)![1];
  const OSCURO = CLARO + reglas.match(/prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([\s\S]*?)\n {2}\}/)![1];
  type Color = [number, number, number, number];
  const color = (tema: string, nombre: string): Color => {
    const v = [...tema.matchAll(new RegExp(`--${nombre}:\\s*([^;]+);`, 'g'))].at(-1)![1].trim();
    if (v.startsWith('#')) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)).concat(1) as Color;
    return v.match(/[\d.]+/g)!.map(Number) as Color;
  };
  const sobre = (c: Color, fondo: Color): Color => [0, 1, 2].map((i) => c[i] * c[3] + fondo[i] * (1 - c[3])).concat(1) as Color;
  const luz = (c: Color) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contraste = (a: Color, b: Color) => (Math.max(luz(a), luz(b)) + 0.05) / (Math.min(luz(a), luz(b)) + 0.05);

  it.each([['claro', CLARO], ['oscuro', OSCURO]])('la letra se lee sobre su fondo en %s', (_n, tema) => {
    const fondo = color(tema, 'fondo');
    const papel = color(tema, 'papel');
    const pares: [string, string, Color][] = [
      ['rojo', 'relleno', sobre(color(tema, 'relleno'), fondo)], ['rojo', 'relleno', sobre(color(tema, 'relleno'), papel)],
      ['pasto', 'relleno', sobre(color(tema, 'relleno'), fondo)], ['pasto', 'relleno', sobre(color(tema, 'relleno'), papel)],
      ...['rojo', 'pasto', 'suave', 'tinta', 'ambar'].flatMap((l): [string, string, Color][] => [[l, 'fondo', fondo], [l, 'papel', papel]]),
      ['rojo', 'rojo-suave', color(tema, 'rojo-suave')], ['tinta', 'rojo-suave', color(tema, 'rojo-suave')],
      ['ambar', 'sabana-suave', color(tema, 'sabana-suave')], ['tinta', 'sabana-suave', color(tema, 'sabana-suave')],
      ['suave', 'brote', color(tema, 'brote')], ['pasto', 'brote', color(tema, 'brote')],
      ['sobre-lleno', 'lleno-arriba', color(tema, 'lleno-arriba')], ['sobre-lleno', 'lleno-abajo', color(tema, 'lleno-abajo')],
      ['sobre-rojo', 'rojo', color(tema, 'rojo')], ['sobre-sabana', 'sabana', color(tema, 'sabana')],
    ];
    const malos = pares.map(([l, f, c]) => [`${l} sobre ${f}`, Math.round(contraste(color(tema, l), c) * 100) / 100] as const).filter(([, n]) => n < 4.5);
    expect(malos).toEqual([]);
  });

  it('el logo de la barra es el mismo dibujo del ícono de la app', () => {
    const logo = iconos.slice(iconos.indexOf('export function LogoApp'));
    const trazos = (t: string) => [...t.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
    expect(trazos(logo)).toEqual(trazos(icono));
    expect(logo).toContain(icono.match(/<rect[^>]*fill="(#\w+)"/)![1]);
  });

  it('todo movimiento se apaga si el teléfono pide menos movimiento', () => {
    const quieto = reglas.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/)![1];
    expect(quieto).toMatch(/\*, \*::before, \*::after \{[^}]*animation-duration: 0\.01ms !important[^}]*transition-duration: 0\.01ms !important/);
    // Esa regla no quita las esperas: lo que arranca tarde tiene que ir donde sí hay permiso de moverse.
    const conPermiso = [...reglas.matchAll(/@media \(prefers-reduced-motion: no-preference\)\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('');
    for (const n of ['encoger', 'asomar', 'latir', 'dibujar']) {
      expect(conPermiso).toContain(`${n} `);
      expect(reglas.replace(conPermiso, '')).not.toMatch(new RegExp(`animation:[^;]*\\b${n}\\b`));
    }
  });

  it('la hoja baja más rápido de lo que sube, y su copia dura lo mismo que el movimiento', () => {
    const ms = (n: string) => Number(reglas.match(new RegExp(`animation: ${n} (\\d+)ms`))![1]);
    expect(ms('bajar')).toBeLessThan(ms('subir'));
    expect(ms('aclarar')).toBe(ms('bajar'));
    expect(Number(hoja.match(/BAJAR_MS = (\d+)/)![1])).toBe(ms('bajar'));
  });

  it('el renglón de la respuesta para cerca de 65 letras; las tablas y las tarjetas no', () => {
    expect(reglas).toMatch(/\.respuesta > :is\(p, ul, ol, h1, h2, h3, blockquote\) \{ max-width: 32rem; \}/);
  });

  it('la opción escogida lleva visto y borde; la otra, no', () => {
    expect(reglas).toMatch(/\.opciones-modo input:checked \+ span \{[^}]*border-color: var\(--pasto\)/);
    expect(reglas).toMatch(/\.opciones-modo input:not\(:checked\) \+ span \.icono \{ display: none; \}/);
  });

  it('ninguna medida de espacio va en rem', () => {
    const enRem = ['padding', 'gap', 'margin'].flatMap((p) => valores(p)).filter((v) => /rem/.test(v));
    expect(enRem).toEqual([]);
  });
});
