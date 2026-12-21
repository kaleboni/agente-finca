import { describe, expect, it } from 'vitest';
import { agrandar, areaHa, areaM2, cajaDe, dentroDeHuella, medidasM, puntoDentro, revisarPoligono, type Poligono, type Punto } from '../src/calculos/geometria.js';
import { potreroDePrueba } from './ayuda/satelite.js';

// Un cuadrado de unos 100 m × 100 m cerca de Cañas (10,45° N): 1 ha.
const LAT = 10.45;
const LON = -85.12;
const dLat = 100 / 111_320;
const dLon = 100 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const cuadrado: Punto[] = [[LON, LAT], [LON + dLon, LAT], [LON + dLon, LAT + dLat], [LON, LAT + dLat], [LON, LAT]];
const pol = (anillo: Punto[], ...huecos: Punto[][]) => ({ type: 'Polygon', coordinates: [anillo, ...huecos] });
const motivo = (g: unknown) => {
  const r = revisarPoligono(g);
  return r.ok ? null : r.motivo;
};

describe('dibujo de una zona', () => {
  it('mide el área sobre la Tierra: un cuadrado de 100 m da 1 ha', () => {
    const r = revisarPoligono(pol(cuadrado));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.areaHa).toBeCloseTo(1, 1);
    // Diez veces más ancho, diez hectáreas.
    const ancho: Punto[] = [[LON, LAT], [LON + 10 * dLon, LAT], [LON + 10 * dLon, LAT + dLat], [LON, LAT + dLat], [LON, LAT]];
    expect(areaHa(pol(ancho) as Poligono)).toBeCloseTo(10, 0);
  });

  it('mide sobre el elipsoide: un cuadrado de 100 m en la cuadrícula UTM mide 9997,6 m² en el terreno', () => {
    // A 205 km del meridiano central de la zona 16, la cuadrícula UTM estira 1,000118 veces: 10 000 / 1,000118² = 9997,6.
    expect(areaM2(potreroDePrueba('A').coordinates[0])).toBeCloseTo(9997.6, 0);
  });

  it('lo deja limpio: cierra la orilla, quita esquinas repetidas, redondea a un centímetro y lo pone contra el reloj', () => {
    const abierto = [[LON, LAT], [LON, LAT], [LON, LAT + dLat], [LON + dLon, LAT + dLat], [LON + dLon + 1e-9, LAT]];
    const r = revisarPoligono(pol(abierto as Punto[]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const anillo = r.poligono.coordinates[0];
    expect(anillo).toHaveLength(5);
    expect(anillo[0]).toEqual(anillo[4]);
    for (const [x, y] of anillo) {
      expect(Math.round(x * 1e7) / 1e7).toBe(x);
      expect(Math.round(y * 1e7) / 1e7).toBe(y);
    }
    // Se dibujó con las agujas del reloj: queda al revés (contra el reloj, como pide GeoJSON).
    let s = 0;
    for (let i = 0; i < anillo.length - 1; i++) s += anillo[i][0] * anillo[i + 1][1] - anillo[i + 1][0] * anillo[i][1];
    expect(s).toBeGreaterThan(0);
  });

  it('no acepta dibujos inválidos y dice por qué', () => {
    expect(motivo(null)).toBe('El dibujo no es un polígono.');
    expect(motivo({ type: 'Point', coordinates: [LON, LAT] })).toBe('El dibujo no es un polígono.');
    expect(motivo({ type: 'Polygon', coordinates: 'x' })).toBe('El dibujo no es un polígono.');
    // Un potrero en forma de 8 (las orillas se cruzan).
    const ocho: Punto[] = [[LON, LAT], [LON + dLon, LAT + dLat], [LON + dLon, LAT], [LON, LAT + dLat], [LON, LAT]];
    expect(motivo(pol(ocho))).toMatch(/se cruzan/);
    // Una esquina que toca otra orilla también cuenta como cruce.
    const toca: Punto[] = [[LON, LAT], [LON + 2 * dLon, LAT], [LON + dLon, LAT + dLat], [LON + dLon, LAT], [LON + 0.5 * dLon, LAT + dLat], [LON, LAT]];
    expect(motivo(pol(toca))).toMatch(/se cruzan/);
    expect(motivo(pol(cuadrado, [[LON + dLon / 4, LAT + dLat / 4], [LON + dLon / 2, LAT + dLat / 4], [LON + dLon / 2, LAT + dLat / 2], [LON + dLon / 4, LAT + dLat / 4]])))
      .toBe('Dibuje la zona con una sola orilla, sin huecos ni partes sueltas.');
    expect(motivo(pol([[LON, LAT], [LON + dLon, LAT], [LON, LAT]]))).toBe('Una zona necesita al menos 3 esquinas.');
    expect(motivo(pol([[LON, LAT], [LON + dLon, LAT], [LON + dLon, LAT], [LON, LAT]]))).toBe('Una zona necesita al menos 3 esquinas.');
    expect(motivo(pol([[LON, LAT], ['a', LAT], [LON, LAT + dLat], [LON, LAT]] as unknown as Punto[]))).toBe('Una esquina del dibujo no tiene coordenadas.');
    expect(motivo(pol([[LON, LAT], [Number.NaN, LAT], [LON, LAT + dLat], [LON, LAT]]))).toBe('Una esquina del dibujo no tiene coordenadas.');
    // En Nicaragua (o con latitud y longitud al revés).
    expect(motivo(pol(cuadrado.map(([x, y]) => [x, y + 2] as Punto)))).toBe('El dibujo queda fuera de Costa Rica.');
    expect(motivo(pol(cuadrado.map(([x, y]) => [y, x] as Punto)))).toBe('El dibujo queda fuera de Costa Rica.');
    // Muy chico (un metro) y muy grande (más de 5000 ha).
    expect(motivo(pol(cuadrado.map(([x, y]) => [LON + (x - LON) / 100, LAT + (y - LAT) / 100] as Punto)))).toMatch(/demasiado pequeño/);
    expect(motivo(pol(cuadrado.map(([x, y]) => [LON + (x - LON) * 80, LAT + (y - LAT) * 80] as Punto)))).toMatch(/demasiado grande/);
    // Demasiadas esquinas.
    const muchas = Array.from({ length: 1200 }, (_, i) => {
      const a = (2 * Math.PI * i) / 1200;
      return [LON + Math.cos(a) * dLon, LAT + Math.sin(a) * dLat] as Punto;
    });
    expect(motivo(pol([...muchas, muchas[0]]))).toMatch(/demasiadas esquinas/);
  });

  it('cajas, medidas y si un punto cae adentro', () => {
    const c = cajaDe([pol(cuadrado) as Poligono]);
    expect(c[0]).toBeCloseTo(LON, 9);
    expect(c[3]).toBeCloseTo(LAT + dLat, 9);
    const m = medidasM(agrandar(c, 50));
    expect(m.ancho).toBeCloseTo(200, -1);
    expect(m.alto).toBeCloseTo(200, -1);
    expect(puntoDentro(LON + dLon / 2, LAT + dLat / 2, cuadrado)).toBe(true);
    expect(puntoDentro(LON - dLon / 2, LAT + dLat / 2, cuadrado)).toBe(false);
    // La huella de una imagen puede venir en varias partes (y con huecos).
    const multi = { type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]], [cuadrado, [[LON + dLon / 4, LAT + dLat / 4], [LON + 3 * dLon / 4, LAT + dLat / 4], [LON + 3 * dLon / 4, LAT + 3 * dLat / 4], [LON + dLon / 4, LAT + dLat / 4]]]] };
    expect(dentroDeHuella(LON + dLon / 10, LAT + dLat / 2, multi)).toBe(true);
    expect(dentroDeHuella(LON + 0.6 * dLon, LAT + 0.4 * dLat, multi)).toBe(false);
    expect(dentroDeHuella(LON, LAT, null)).toBe(false);
  });
});
