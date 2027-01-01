import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Manga } from '../src/componentes/Manga.js';
import { colaEnMemoria, guardarZona, type Cola } from '../src/manga/cola.js';

const json = (estado: number, cuerpo?: unknown) => new Response(JSON.stringify(cuerpo ?? {}), { status: estado, headers: { 'Content-Type': 'application/json' } });
const ZONA = {
  zona: { id: 'z1', nombre: 'Bajo 1' },
  animales: [
    { id: 'a1', arete: '101', tipo: 'Toro', ultimoPesoKg: 300, ultimaFecha: '2026-11-01' },
    { id: 'a2', arete: '102', tipo: 'Novilla', ultimoPesoKg: 250, ultimaFecha: '2026-11-01' },
  ],
  bajada: '2026-11-24',
};

let pedidos: { url: string; metodo: string; cuerpo?: string }[] = [];
let cola: Cola;
const sinRed = () => vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

beforeEach(() => {
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
  cola = colaEnMemoria();
  pedidos = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const abrir = (onResultado = vi.fn()) => {
  render(<Manga usuarioId="u-1" empresaId="e-1" cola={cola} hoy="2026-11-25" onCerrar={vi.fn()} onResultado={onResultado} />);
  return onResultado;
};

async function anotar(u: ReturnType<typeof userEvent.setup>, arete: string, kilos: string) {
  // El campo sale al tocar «Otro»: lo normal es tocar el arete de la fila.
  if (!screen.queryByLabelText('Arete')) await u.click(screen.getByRole('button', { name: 'Escribir otro arete' }));
  await u.clear(screen.getByLabelText('Arete'));
  await u.type(screen.getByLabelText('Arete'), arete);
  for (const d of kilos) await u.click(screen.getByRole('button', { name: d }));
}

describe('manga', () => {
  it('sin señal: usa la zona guardada, pesa, deshace y deja la pesa pendiente en el teléfono', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    const onResultado = abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    expect(screen.getByText('0 de 2 pesados')).toBeTruthy();

    await anotar(u, '101', '324');
    expect(screen.getByText('+24 kg en 24 días')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Anotar' }));
    expect(screen.getByText('1 de 2 pesados')).toBeTruthy();

    await anotar(u, '102', '262');
    await u.click(screen.getByRole('button', { name: 'Anotar' }));
    expect(screen.getByText('2 de 2 pesados')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Deshacer el último' }));
    expect(screen.getByText('1 de 2 pesados')).toBeTruthy();

    await u.click(screen.getByRole('button', { name: 'Terminar' }));
    await waitFor(() => expect(onResultado).toHaveBeenCalled());
    const quedan = await cola.pendientes();
    expect(quedan).toHaveLength(1);
    // El aviso queda atado a esa pesa: vale solo mientras siga por mandarse.
    expect(onResultado.mock.calls[0][0]).toEqual({ icono: 'balanza', texto: 'Pesa de Bajo 1: 1 animal (pendiente de mandar).', espera: quedan[0].clave });
    expect(quedan[0]).toMatchObject({ usuarioId: 'u-1', empresaId: 'e-1', zonaId: 'z1', fecha: '2026-11-25', lineas: [{ arete: '101', pesoKg: 324 }] });
    expect(quedan[0].clave).toBeTruthy();
  });

  it('los kilos con decimales se ven con coma, como se escriben en Costa Rica', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '101', '324,5');
    expect(screen.getByText('+24,5 kg en 24 días')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Anotar' }));
    expect(screen.getByText('101: 324,5 kg')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d\.\d kg/);
  });

  it('un arete que no está en la zona no se puede anotar', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '201', '410');
    expect(screen.getByText('201 no está en esta zona')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Anotar' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('al terminar manda solo la pesa recién hecha, no las de otro usuario guardadas en el teléfono', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    await cola.guardar({ clave: 'ajena', usuarioId: 'u-2', empresaId: 'e-9', zonaId: 'zx', zonaNombre: 'Otra', fecha: '2026-11-20', lineas: [{ arete: '9', pesoKg: 1 }], creada: '2026-11-20T00:00:00Z' });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      pedidos.push({ url, metodo: init?.method ?? 'GET', cuerpo: typeof init?.body === 'string' ? init.body : undefined });
      if (url === '/api/manga/pesa') return json(201, { pesajeId: 'p1', zona: 'Bajo 1', animales: 1, promedioKg: 324, promedioGananciaDia: null, pesos: [] });
      throw new TypeError('Failed to fetch');
    }));
    const u = userEvent.setup();
    const onResultado = abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '101', '324');
    await u.click(screen.getByRole('button', { name: 'Anotar' }));
    await u.click(screen.getByRole('button', { name: 'Terminar' }));
    await waitFor(() => expect(onResultado).toHaveBeenCalled());
    const envios = pedidos.filter((p) => p.url === '/api/manga/pesa');
    expect(envios).toHaveLength(1);
    expect(JSON.parse(envios[0].cuerpo!).zonaId).toBe('z1');
    expect((await cola.pendientes()).map((p) => p.clave)).toEqual(['ajena']);
  });

  it('con señal: baja la zona, manda la pesa con su clave y la cola queda vacía', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      pedidos.push({ url, metodo: init?.method ?? 'GET', cuerpo: typeof init?.body === 'string' ? init.body : undefined });
      if (url === '/api/manga/zonas') return json(200, { zonas: [{ id: 'z1', nombre: 'Bajo 1', cabezas: 2 }] });
      if (url === '/api/manga/zona/z1') return json(200, { zona: ZONA.zona, animales: ZONA.animales });
      if (url === '/api/manga/pesa') return json(201, { pesajeId: 'p1', zona: 'Bajo 1', animales: 1, promedioKg: 324, promedioGananciaDia: 1, pesos: [] });
      return json(404);
    }));
    const u = userEvent.setup();
    const onResultado = abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await screen.findByText('0 de 2 pesados');
    await anotar(u, '101', '324');
    await u.click(screen.getByRole('button', { name: 'Anotar' }));
    await u.click(screen.getByRole('button', { name: 'Terminar' }));
    await waitFor(() => expect(onResultado).toHaveBeenCalled());
    const envio = pedidos.find((p) => p.url === '/api/manga/pesa');
    expect(envio?.metodo).toBe('POST');
    expect(JSON.parse(envio!.cuerpo!)).toMatchObject({ zonaId: 'z1', fecha: '2026-11-25', lineas: [{ arete: '101', pesoKg: 324 }], clave: expect.any(String) });
    expect(onResultado.mock.calls[0][0]).toEqual({ icono: 'balanza', texto: 'Pesa de Bajo 1 mandada: 1 animal, promedio 324 kg, 1 kg/día de ganancia.' });
    expect(await cola.pendientes()).toEqual([]);
  });

  it('si la finca no acepta la pesa no da un aviso de guardado: queda en la cola con su motivo', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/manga/pesa') return json(400, { error: '101 no está en Bajo 1.' });
      throw new TypeError('Failed to fetch');
    }));
    const u = userEvent.setup();
    const onResultado = abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '101', '324');
    await u.click(screen.getByRole('button', { name: 'Anotar' }));
    await u.click(screen.getByRole('button', { name: 'Terminar' }));
    await waitFor(() => expect(onResultado).toHaveBeenCalledWith(null));
    expect((await cola.pendientes())[0].error).toBe('101 no está en Bajo 1.');
  });

  it('lo anotado queda en el teléfono: al volver a abrir la manga se sigue donde quedó', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '101', '324');
    await u.click(screen.getByRole('button', { name: 'Anotar' }));
    cleanup();
    abrir();
    expect(await screen.findByText(/Seguimos con la pesa de Bajo 1 que quedó sin terminar \(1 animal\)/)).toBeTruthy();
    // Con unos kilos puestos, aunque falte el arete, el aviso se quita: en un teléfono chico los dejaba escondidos.
    await u.click(screen.getByRole('button', { name: '2' }));
    expect(screen.queryByText(/Seguimos con la pesa/)).toBeNull();
    expect(screen.getByLabelText('Kilos').textContent).toBe('2 kg');
    await u.click(screen.getByRole('button', { name: 'Borrar' }));
    expect(screen.getByText(/Seguimos con la pesa/)).toBeTruthy();
    // Con un animal puesto también ya cumplió: junto con el del peso empujaban «Anotar» fuera de la pantalla.
    await u.click(screen.getByRole('button', { name: 'Pesar 102' }));
    expect(screen.queryByText(/Seguimos con la pesa/)).toBeNull();
    expect(screen.getByText('1 de 2 pesados')).toBeTruthy();
    expect(screen.getByText('101: 324 kg')).toBeTruthy();
  });

  it('el arete de SENASA se acepta con espacios o con sus últimos 4 dígitos; también tocándolo', async () => {
    guardarZona({ ...ZONA, animales: [...ZONA.animales, { id: 'a4', arete: '00-158-9413', tipo: 'Toro', ultimoPesoKg: 400, ultimaFecha: '2026-11-05' }] }, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '00 158 9413', '410');
    expect(screen.getByText('+10 kg en 20 días')).toBeTruthy();
    await anotar(u, '9413', '');
    expect(screen.getByText('+10 kg en 20 días')).toBeTruthy();
    await u.clear(screen.getByLabelText('Arete'));
    await u.click(screen.getByRole('button', { name: 'Pesar 102' }));
    expect(screen.getByRole('button', { name: 'Pesar 102' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(/última pesa 250 kg/)).toBeTruthy();
  });

  it('un peso muy distinto del último se puede anotar, pero primero lo avisa', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '101', '30');
    expect(screen.getByRole('note').textContent).toMatch(/^Revise 101: .*90 % menos que la última pesa/);
    await u.click(screen.getByRole('button', { name: 'Anotar igual' }));
    expect(screen.getByText('1 de 2 pesados')).toBeTruthy();
  });

  it('aretes con letras (210-B): el campo acepta texto', async () => {
    guardarZona({ ...ZONA, animales: [...ZONA.animales, { id: 'a3', arete: '210-B', tipo: 'Vaca', ultimoPesoKg: 351, ultimaFecha: '2026-11-15' }] }, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await u.click(screen.getByRole('button', { name: 'Escribir otro arete' }));
    expect(screen.getByLabelText('Arete').getAttribute('inputmode')).toBe('text');
    await anotar(u, '210-b', '360');
    expect(screen.getByText('+9 kg en 10 días')).toBeTruthy();
  });

  it('si se pesó ayer dice «en 1 día»', async () => {
    guardarZona({ ...ZONA, animales: [{ ...ZONA.animales[0], ultimoPesoKg: 320, ultimaFecha: '2026-11-24' }] }, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '101', '321');
    expect(screen.getByText('+1 kg en 1 día')).toBeTruthy();
  });

  it('kilos fuera de lo normal: lo dice en vez de solo apagar Anotar', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '101', '3240');
    expect(screen.getByText('Revise los kilos: 3240 kg es demasiado.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Anotar' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sesión vencida: lo dice, no «sin señal»', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: 'token' })));
    abrir();
    expect(await screen.findByText('Su sesión venció. Vuelva a entrar.')).toBeTruthy();
    expect(screen.queryByText(/Sin señal/)).toBeNull();
  });

  it('el servidor falla (500): muestra su error, no «sin señal»', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(500, { error: 'Error interno.' })));
    abrir();
    expect(await screen.findByText('Error interno.')).toBeTruthy();
    expect(screen.queryByText(/Sin señal/)).toBeNull();
  });

  it('un solo botón lleno: «Terminar» pasa abajo cuando ya se pesaron todos', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    expect(screen.getByRole('button', { name: 'Terminar' }).className).toBe('enlace');
    for (const [a, k] of [['101', '324'], ['102', '262']]) {
      await u.click(screen.getByRole('button', { name: `Pesar ${a}` }));
      for (const d of k) await u.click(screen.getByRole('button', { name: d }));
      await u.click(screen.getByRole('button', { name: 'Anotar' }));
    }
    const terminar = screen.getAllByRole('button', { name: 'Terminar' });
    expect(terminar).toHaveLength(1);
    expect(terminar[0].className).toContain('boton');
    expect(screen.queryByRole('button', { name: 'Anotar' })).toBeNull();
  });

  it('tocando el avance se ven todos los que ya se pesaron', async () => {
    guardarZona(ZONA, { usuarioId: 'u-1', empresaId: 'e-1' });
    sinRed();
    const u = userEvent.setup();
    abrir();
    await u.click(await screen.findByRole('button', { name: /Bajo 1/ }));
    await anotar(u, '101', '324');
    await u.click(screen.getByRole('button', { name: 'Anotar' }));
    await u.click(screen.getByRole('button', { name: /1 de 2 pesados/ }));
    expect(screen.getByRole('dialog', { name: 'Pesados en Bajo 1' }).textContent).toContain('101324 kg');
  });
});
