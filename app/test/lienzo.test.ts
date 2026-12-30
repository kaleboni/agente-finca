import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearLienzo } from '../src/mapa/lienzo.js';
import type { ZonaMapa } from '../src/mapa/colores.js';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('lienzo del mapa (Leaflet de verdad)', () => {
  it('acercar y alejar van abajo: arriba tapaban el aviso del mapa', () => {
    const div = document.body.appendChild(document.createElement('div'));
    const lienzo = crearLienzo(div, { alTocar: vi.fn() });
    expect(div.querySelector('.leaflet-bottom.leaflet-left .leaflet-control-zoom')).not.toBeNull();
    expect(div.querySelector('.leaflet-top .leaflet-control-zoom')).toBeNull();
    lienzo.destruir();
  });

  it('el nombre de una zona sale como texto, nunca como HTML (lo escribe la gente)', () => {
    const div = document.createElement('div');
    div.style.width = '400px';
    div.style.height = '400px';
    document.body.appendChild(div);
    const alTocar = vi.fn();
    const lienzo = crearLienzo(div, { alTocar });
    const nombre = '<img src=x onerror="window.__malo=1">Bajo 1';
    const zona: ZonaMapa = {
      id: 'z1', nombre, tipo: 'potrero', areaHa: 1, verde: null, nivel: null,
      geometria: { type: 'Polygon', coordinates: [[[-85.1, 10.4], [-85.099, 10.4], [-85.099, 10.401], [-85.1, 10.401], [-85.1, 10.4]]] },
    };
    lienzo.pintar([zona], null);
    const etiqueta = div.querySelector('.mapa-etiqueta');
    expect(etiqueta?.textContent).toBe(nombre);
    expect(div.querySelector('.mapa-etiqueta img')).toBeNull();
    lienzo.destruir();
  });
});
