import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { colorDe, GRIS_NUBES, enEscala, lineasVerde, NIVELES, type Poligono, type ZonaMapa } from '../src/mapa/colores.js';

// jsdom no dibuja mapas: el lienzo de Leaflet se cambia por uno que anota lo que la pantalla le pide.
const lienzo = vi.hoisted(() => ({
  llamadas: [] as { que: string; args: unknown[] }[],
  alTocar: null as ((id: string) => void) | null,
  alTerminar: null as ((p: unknown) => void) | null,
  dibujo: null as unknown,
}));
vi.mock('../src/mapa/lienzo.js', () => ({
  crearLienzo: (_div: HTMLElement, o: { alTocar(id: string): void }) => {
    lienzo.alTocar = o.alTocar;
    const anota = (que: string) => (...args: unknown[]) => { lienzo.llamadas.push({ que, args }); };
    return {
      fondoEsri: anota('fondoEsri'), fondoImagen: anota('fondoImagen'), pintar: anota('pintar'), centrar: anota('centrar'),
      marcarUbicacion: anota('marcarUbicacion'), corregir: anota('corregir'), cancelar: anota('cancelar'), destruir: anota('destruir'),
      dibujar: (alTerminar: (p: unknown) => void) => { lienzo.llamadas.push({ que: 'dibujar', args: [] }); lienzo.alTerminar = alTerminar; },
      dibujoActual: () => lienzo.dibujo,
    };
  },
}));
const { default: Mapa } = await import('../src/componentes/Mapa.js');

const cuadro: Poligono = { type: 'Polygon', coordinates: [[[-85.1, 10.4], [-85.099, 10.4], [-85.099, 10.401], [-85.1, 10.401], [-85.1, 10.4]]] };
const verde = (extra: Partial<NonNullable<ZonaMapa['verde']>> = {}): NonNullable<ZonaMapa['verde']> => ({
  ultima: { fecha: '2026-12-18', ndvi: 0.45, pctValido: 96 }, ultimaImagen: { fecha: '2026-12-18', estado: 'ok' },
  promedio: 0.7, cambio: -0.25, comparado: 'mucho_menos_verde', lecturas: 6, ...extra,
});
const ZONAS: ZonaMapa[] = [
  { id: 'z1', nombre: 'Bajo 1', tipo: 'potrero', geometria: cuadro, areaHa: 1.2, verde: verde(), nivel: 'regular' },
  { id: 'z2', nombre: 'Bajo 2', tipo: 'potrero', geometria: null, areaHa: null, verde: null, nivel: null },
  { id: 'z3', nombre: 'Panamá Afuera', tipo: 'potrero', geometria: cuadro, areaHa: 3, nivel: null,
    verde: verde({ ultima: null, ultimaImagen: { fecha: '2026-12-20', estado: 'sin_dato' }, promedio: null, comparado: 'sin_historia', lecturas: 0 }) },
];
const datos = (extra: Record<string, unknown> = {}) => ({
  zonas: ZONAS, centro: [-85.1, 10.4], puedeDibujar: false, llaveEsri: null,
  epoca: { epoca: 'seca', momento: 'entrada de la seca', texto: 'En el Pacífico Norte la seca empieza en diciembre.' }, ...extra,
});

const json = (estado: number, cuerpo?: unknown) => new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } });
let pedidos: { url: string; metodo: string; cuerpo?: string; empresa?: string }[] = [];
function servidor(rutas: (url: string, metodo: string, cuerpo?: string) => Response | undefined) {
  pedidos = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const cuerpo = typeof init?.body === 'string' ? init.body : undefined;
    pedidos.push({ url, metodo: init?.method ?? 'GET', cuerpo, empresa: (init?.headers as Record<string, string> | undefined)?.['X-Empresa'] });
    return rutas(url, init?.method ?? 'GET', cuerpo) ?? json(404, { error: 'no' });
  }));
}
const foto = () => new Response(new Blob(['jpeg']), { status: 200, headers: { 'Content-Type': 'image/jpeg', 'X-Caja': '[-85.11,10.39,-85.09,10.41]', 'X-Fecha': '2026-12-20' } });

beforeEach(() => {
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
  vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: vi.fn(() => 'blob:fondo'), revokeObjectURL: vi.fn() }));
  lienzo.llamadas = [];
  lienzo.dibujo = null;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const abrir = (o: { onPreguntar?: (t: string) => void } = {}) =>
  render(<Mapa empresaId="biv" onCerrar={() => undefined} onPreguntar={o.onPreguntar ?? (() => undefined)} />);

describe('colores del verde', () => {
  it('cada nivel tiene su color; las nubes van en gris y sin lectura no se pinta', () => {
    expect(colorDe(ZONAS[0])).toBe(NIVELES.find((n) => n.nivel === 'regular')?.color);
    expect(colorDe(ZONAS[2])).toBe(GRIS_NUBES);
    expect(colorDe({ nivel: null, verde: null })).toBeNull();
  });

  it('la escala reparte los cinco colores igual y no se sale de sus orillas', () => {
    expect([0, 0.25, 0.4, 0.55, 0.7, 0.9].map(enEscala)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(enEscala(0.475)).toBe(50);
    expect([-0.2, 1].map(enEscala)).toEqual([0, 100]);
  });

  it('explica en palabras de la finca: sin dato son nubes, no pasto malo', () => {
    expect(lineasVerde(ZONAS[0])).toEqual(['Verde 0,45, regular (foto del 18/12/2026).', 'Mucho menos verde que de costumbre (su promedio es 0,70).']);
    expect(lineasVerde(ZONAS[2])).toEqual(['La foto del 20/12/2026 salió con nubes: todavía sin dato (no quiere decir pasto malo).']);
    expect(lineasVerde(ZONAS[1])).toEqual(['Todavía no está dibujado en el mapa.']);
  });
});

describe('Mapa de potreros', () => {
  it('sin llave de Esri, el fondo es la foto de Sentinel-2 que arma el MCP, puesta en su caja', async () => {
    servidor((url) => (url === '/api/mapa' ? json(200, datos()) : url === '/api/mapa/fondo' ? foto() : undefined));
    abrir();
    expect(await screen.findByText(/Foto del satélite Sentinel-2 del 20\/12\/2026/)).toBeTruthy();
    expect(lienzo.llamadas.find((l) => l.que === 'fondoImagen')?.args).toEqual(['blob:fondo', [-85.11, 10.39, -85.09, 10.41]]);
    expect(lienzo.llamadas.some((l) => l.que === 'fondoEsri')).toBe(false);
    expect(pedidos.every((p) => p.empresa === 'biv')).toBe(true);
  });

  it('con la llave de Esri usa sus cuadros y no pide la foto', async () => {
    servidor((url) => (url === '/api/mapa' ? json(200, datos({ llaveEsri: 'llave-de-prueba' })) : undefined));
    abrir();
    expect(await screen.findByText('Imagen satelital de Esri.')).toBeTruthy();
    expect(lienzo.llamadas.find((l) => l.que === 'fondoEsri')?.args).toEqual(['llave-de-prueba']);
    expect(pedidos.map((p) => p.url)).toEqual(['/api/mapa']);
  });

  it('sin ubicación de la finca lo dice, y «Mi ubicación» manda el punto en el cuerpo, no en la dirección', async () => {
    servidor((url, metodo) => {
      if (url === '/api/mapa') return json(200, datos({ centro: null, zonas: [ZONAS[1]] }));
      if (url === '/api/mapa/fondo') return metodo === 'POST' ? foto() : json(404, { error: 'La finca todavía no tiene ubicación: use «Mi ubicación» en el mapa o pídale al agente que la guarde.' });
    });
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
      geolocation: { getCurrentPosition: (ok: (p: unknown) => void) => ok({ coords: { latitude: 10.4, longitude: -85.1 } }) },
    }));
    abrir();
    expect(await screen.findByText(/todavía no tiene ubicación/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Mi ubicación/ }));
    await screen.findByText(/Foto del satélite Sentinel-2/);
    const pedido = pedidos.find((p) => p.metodo === 'POST');
    expect(pedido).toMatchObject({ url: '/api/mapa/fondo', cuerpo: JSON.stringify({ lon: -85.1, lat: 10.4 }) });
    expect(lienzo.llamadas.find((l) => l.que === 'marcarUbicacion')?.args).toEqual([[-85.1, 10.4]]);
  });

  it('el peón ve el verde y la época, y puede preguntar al agente, pero no dibuja', async () => {
    servidor((url) => (url === '/api/mapa' ? json(200, datos()) : url === '/api/mapa/fondo' ? foto() : undefined));
    const onPreguntar = vi.fn();
    abrir({ onPreguntar });
    const lista = await screen.findByRole('list', { name: 'Zonas' });
    expect(within(lista).getAllByRole('button').map((b) => b.textContent)).toEqual(['Bajo 10,45 regular', 'Panamá Afuerasin dato (nubes)', 'Bajo 2sin dibujar']);
    expect(screen.getByText('Época: entrada de la seca')).toBeTruthy();
    await userEvent.click(within(lista).getByRole('button', { name: /Bajo 1/ }));
    const tarjeta = screen.getByRole('article', { name: 'Bajo 1' });
    expect(within(tarjeta).getByText('Mucho menos verde que de costumbre (su promedio es 0,70).')).toBeTruthy();
    expect(within(tarjeta).queryByRole('button', { name: /Corregir|Dibujar|Borrar/ })).toBeNull();
    // Dónde está hoy en la escala, dicho también para quien no ve los colores.
    expect(within(tarjeta).getByText('0,45')).toBeTruthy();
    expect(within(tarjeta).getAllByRole('listitem').find((l) => l.getAttribute('aria-current'))?.textContent).toBe('regular');
    await userEvent.click(within(tarjeta).getByRole('button', { name: /Preguntar al agente/ }));
    expect(onPreguntar).toHaveBeenCalledWith('¿Cómo está el pasto de Bajo 1? ¿Ya está listo para entrar?');
    // Al tocar un potrero en el mapa también se abre su tarjeta.
    lienzo.alTocar?.('z3');
    expect(await screen.findByRole('article', { name: 'Panamá Afuera' })).toBeTruthy();
  });

  it('el dueño dibuja un potrero: toca las esquinas, guarda y ve las hectáreas', async () => {
    let guardado = false;
    servidor((url, metodo) => {
      if (url === '/api/mapa') return json(200, datos({ puedeDibujar: true, zonas: guardado ? [{ ...ZONAS[1], geometria: cuadro, areaHa: 1.21 }] : ZONAS }));
      if (url === '/api/mapa/fondo') return foto();
      if (url === '/api/zonas/z2/geometria' && metodo === 'PUT') {
        guardado = true;
        return json(200, { id: 'z2', nombre: 'Bajo 2', geometria: cuadro, areaHa: 1.21 });
      }
    });
    abrir();
    await userEvent.click(await screen.findByRole('button', { name: /Bajo 2/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Dibujar Bajo 2' }));
    expect(screen.getByText(/Toque cada esquina del potrero/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Guardar dibujo' })).toBeNull();
    lienzo.dibujo = cuadro;
    lienzo.alTerminar?.(cuadro);
    await userEvent.click(await screen.findByRole('button', { name: 'Guardar dibujo' }));
    expect(await screen.findByText('Guardado: Bajo 2, 1,21 ha.')).toBeTruthy();
    expect(pedidos.find((p) => p.metodo === 'PUT')?.cuerpo).toBe(JSON.stringify({ geometria: cuadro }));
    expect(pedidos.filter((p) => p.url === '/api/mapa')).toHaveLength(2);
  });

  it('si el servidor rechaza el dibujo, dice por qué y que no se guardó, y deja seguir corrigiendo', async () => {
    servidor((url, metodo) => {
      if (url === '/api/mapa') return json(200, datos({ puedeDibujar: true }));
      if (url === '/api/mapa/fondo') return foto();
      if (metodo === 'PUT') return json(400, { error: 'Las orillas del dibujo se cruzan: mueva las esquinas para que no quede en forma de 8. No se guardó nada.' });
    });
    abrir();
    await userEvent.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Corregir o borrar el dibujo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Corregir dibujo' }));
    expect(lienzo.llamadas.find((l) => l.que === 'corregir')?.args).toEqual(['z1']);
    lienzo.dibujo = cuadro;
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/se cruzan.*No se guardó nada/);
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeTruthy();
  });

  it('mientras corrige un potrero, tocar otro en el mapa no cambia de zona: lo guardado va al que se corrige', async () => {
    servidor((url, metodo) => {
      if (url === '/api/mapa') return json(200, datos({ puedeDibujar: true }));
      if (url === '/api/mapa/fondo') return foto();
      if (metodo === 'PUT') return json(200, { id: 'z1', nombre: 'Bajo 1', geometria: cuadro, areaHa: 1.2 });
    });
    abrir();
    await userEvent.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Corregir o borrar el dibujo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Corregir dibujo' }));
    lienzo.alTocar?.('z3');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('article', { name: 'Bajo 1' })).toBeTruthy();
    lienzo.dibujo = cuadro;
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText(/Guardado: Bajo 1/);
    expect(pedidos.filter((p) => p.metodo === 'PUT').map((p) => p.url)).toEqual(['/api/zonas/z1/geometria']);
    // Con «¿Borrar?» abierto, tocar otra zona cierra la pregunta: no queda apuntando a la otra.
    await userEvent.click(screen.getByRole('button', { name: 'Corregir o borrar el dibujo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Borrar dibujo' }));
    lienzo.alTocar?.('z3');
    expect(await screen.findByRole('article', { name: 'Panamá Afuera' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sí, borrar el dibujo' })).toBeNull();
  });

  it('al corregir, el aviso de que falta la ubicación se quita (tapaba las esquinas) y después vuelve', async () => {
    servidor((url) => {
      if (url === '/api/mapa') return json(200, datos({ puedeDibujar: true }));
      if (url === '/api/mapa/fondo') return json(404, { error: 'La finca todavía no tiene ubicación.' });
      return undefined;
    });
    render(<Mapa empresaId="e-1" onCerrar={vi.fn()} onPreguntar={vi.fn()} />);
    expect(await screen.findByText(/todavía no tiene ubicación/)).toBeTruthy();
    lienzo.alTocar?.('z1');
    await userEvent.click(await screen.findByRole('button', { name: 'Corregir o borrar el dibujo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Corregir dibujo' }));
    expect(screen.queryByText(/todavía no tiene ubicación/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByText(/todavía no tiene ubicación/)).toBeTruthy();
  });

  it('borrar un dibujo pide confirmar y manda el dibujo vacío', async () => {
    servidor((url, metodo) => {
      if (url === '/api/mapa') return json(200, datos({ puedeDibujar: true }));
      if (url === '/api/mapa/fondo') return foto();
      if (metodo === 'PUT') return json(200, { id: 'z1', nombre: 'Bajo 1', geometria: null, areaHa: null });
    });
    abrir();
    await userEvent.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Corregir o borrar el dibujo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Borrar dibujo' }));
    expect(pedidos.some((p) => p.metodo === 'PUT')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Sí, borrar el dibujo' }));
    expect(await screen.findByText('Se borró el dibujo de Bajo 1.')).toBeTruthy();
    expect(pedidos.find((p) => p.metodo === 'PUT')?.cuerpo).toBe(JSON.stringify({ geometria: null }));
  });
});
