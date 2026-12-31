import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Manga } from '../src/componentes/Manga.js';
import { colaEnMemoria, guardarZona, zonaGuardada, type Cola } from '../src/manga/cola.js';

// Lo guardado en el teléfono se abre de una vez y la lista de la finca llega después, a veces a media pesa.
const YO = { usuarioId: 'u-1', empresaId: 'e-1' };
const HOY = '2026-11-25';
const animal = (id: string, arete: string, ultimoPesoKg = 300) => ({ id, arete, tipo: 'Toro', ultimoPesoKg, ultimaFecha: '2026-11-01' });
const zona = (id: string, nombre: string, ...animales: ReturnType<typeof animal>[]) => ({ zona: { id, nombre }, animales });
const BAJO = zona('z1', 'Bajo 1', animal('a1', '101'), animal('a2', '102'), animal('a3', '103'));
const ALTO = zona('z2', 'Alto', animal('b1', '201'));
const LISTA = { zonas: [{ id: 'z2', nombre: 'Alto', cabezas: 1 }, { id: 'z1', nombre: 'Bajo 1', cabezas: 3 }] };

/** Cada pedido queda en espera hasta que la prueba lo contesta. */
let espera: Record<string, { bien(cuerpo: unknown, estado?: number): Promise<void>; sinRed(): Promise<void> }>;
let cola: Cola;
beforeEach(() => {
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
  cola = colaEnMemoria();
  espera = {};
  vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>((ok, mal) => {
    const soltar = (f: () => void) => act(async () => { f(); await new Promise((r) => setTimeout(r, 0)); });
    espera[url.replace('/api/manga/', '')] = {
      bien: (cuerpo, estado = 200) => soltar(() => ok(new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } }))),
      sinRed: () => soltar(() => mal(new TypeError('Failed to fetch'))),
    };
  })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const abrir = () => {
  const onCerrar = vi.fn();
  const vista = render(<Manga {...YO} cola={cola} hoy={HOY} onCerrar={onCerrar} onResultado={vi.fn()} />);
  return { u: userEvent.setup(), onCerrar, ...vista };
};
const pedido = (cual: string) => waitFor(() => { expect(espera[cual]).toBeTruthy(); return espera[cual]; });
const tocar = (u: ReturnType<typeof userEvent.setup>, name: string | RegExp) => u.click(screen.getByRole('button', { name }));
const kilos = async (u: ReturnType<typeof userEvent.setup>, n: string) => { for (const d of n) await tocar(u, d); };
const pesar = async (u: ReturnType<typeof userEvent.setup>, arete: string, n: string) => { await tocar(u, `Pesar ${arete}`); await kilos(u, n); await tocar(u, /^Anotar/); };
const porPesar = () => screen.getAllByRole('button', { name: /^Pesar / }).map((b) => b.textContent);
const borrador = () => JSON.parse(localStorage.getItem('manga-borrador:e-1:u-1') ?? 'null');

describe('la manga abre con lo que ya está en el teléfono', () => {
  it('las zonas guardadas salen sin esperar; las demás se suman al final, sin correr las que ya estaban', async () => {
    guardarZona({ ...BAJO, bajada: '2026-11-24' }, YO);
    abrir();
    const filas = () => screen.getAllByRole('button', { name: /animal/ }).map((b) => b.querySelector('.nombre-doc')!.textContent);
    expect(filas()).toEqual(['Bajo 1']);
    expect(screen.getByText('Buscando si hay más zonas…')).toBeTruthy();
    // Con la lista a medias, «Bajar todas» no bajaría todas.
    expect(screen.queryByRole('button', { name: /Bajar todas/ })).toBeNull();
    await (await pedido('zonas')).bien(LISTA);
    expect(filas()).toEqual(['Bajo 1', 'Alto']);
    expect(screen.queryByText('Buscando si hay más zonas…')).toBeNull();
    expect(screen.getByRole('button', { name: /Bajar todas/ })).toBeTruthy();
  });

  it('una zona guardada abre al tocarla, dice de cuándo es la lista y después se pone al día', async () => {
    guardarZona({ ...BAJO, bajada: '2026-11-24' }, YO);
    const { u } = abrir();
    await tocar(u, /Bajo 1/);
    expect(screen.getByText('0 de 3 pesados')).toBeTruthy();
    expect(screen.getByText(/La lista es del 24 nov/)).toBeTruthy();
    await (await pedido('zona/z1')).bien(zona('z1', 'Bajo 1', animal('a0', '099'), ...BAJO.animales));
    expect(screen.getByText('0 de 4 pesados')).toBeTruthy();
    expect(screen.queryByText(/La lista es del/)).toBeNull();
    // El nuevo va al final: ningún arete se corre debajo del dedo.
    expect(porPesar()).toEqual(['101', '102', '103', '099']);
    expect(zonaGuardada('z1', YO)).toMatchObject({ bajada: HOY, animales: [{ arete: '099' }, {}, {}, {}] });
  });

  it('una zona que no está guardada dice que se está bajando', async () => {
    const { u } = abrir();
    await (await pedido('zonas')).bien(LISTA);
    await tocar(u, /Alto/);
    expect(screen.getByRole('button', { name: /Alto/ }).textContent).toContain('Bajando la lista…');
    await (await pedido('zona/z2')).bien(ALTO);
    expect(screen.getByText('0 de 1 pesados')).toBeTruthy();
  });

  it('una zona sin guardar y sin señal: lo dice y la fila deja de bajar', async () => {
    const { u } = abrir();
    await (await pedido('zonas')).bien(LISTA);
    await tocar(u, /Alto/);
    await (await pedido('zona/z2')).sinRed();
    expect(screen.getByText(/esta zona no se ha bajado antes/)).toBeTruthy();
    expect(screen.queryByText('Bajando la lista…')).toBeNull();
  });
});

describe('una respuesta que llega tarde no toca lo que la persona está haciendo', () => {
  async function pesando() {
    guardarZona({ ...BAJO, bajada: '2026-11-24' }, YO);
    const a = abrir();
    await tocar(a.u, /Bajo 1/);
    await pesar(a.u, '101', '324');
    return { ...a, llega: async (...animales: ReturnType<typeof animal>[]) => (await pedido('zona/z1')).bien(zona('z1', 'Bajo 1', ...animales)) };
  }

  it('no borra lo pesado, ni en la pantalla ni en el teléfono', async () => {
    const { llega } = await pesando();
    await llega(...BAJO.animales);
    expect(screen.getByText('1 de 3 pesados')).toBeTruthy();
    expect(screen.getByText('101: 324 kg')).toBeTruthy();
    expect(borrador()).toMatchObject({ zonaId: 'z1', lineas: [{ arete: '101', pesoKg: 324 }] });
  });

  it('un animal ya pesado que no viene en la lista nueva se queda, y se avisa', async () => {
    const { u, llega } = await pesando();
    await llega(animal('a2', '102'), animal('a3', '103'));
    expect(screen.getByText('1 de 3 pesados')).toBeTruthy();
    const aviso = () => screen.queryByText(/La finca dice que 101 ya no está en Bajo 1/);
    expect(aviso()).toBeTruthy();
    expect(borrador().lineas).toEqual([{ arete: '101', pesoKg: 324 }]);
    // Se dice entre un animal y el otro, no mientras se pesa: ahí el lugar es para el aviso de ese animal.
    await tocar(u, 'Pesar 102');
    expect(aviso()).toBeNull();
    await kilos(u, '262');
    await tocar(u, 'Anotar');
    expect(aviso()).toBeTruthy();
  });

  it('si en la finca le corrigieron el arete, la pesa sigue siendo de ese animal', async () => {
    const { llega } = await pesando();
    await llega(animal('a1', '101-B'), animal('a2', '102'), animal('a3', '103'));
    expect(screen.getByText('101-B: 324 kg')).toBeTruthy();
    expect(porPesar()).toEqual(['102', '103']);
    expect(borrador().lineas).toEqual([{ arete: '101-B', pesoKg: 324 }]);
  });

  it('no cambia el animal puesto ni los kilos escritos, y sí su última pesa', async () => {
    const { u, llega } = await pesando();
    await tocar(u, 'Pesar 102');
    await kilos(u, '26');
    await llega(animal('a9', '099'), animal('a1', '101'), animal('a2', '102', 280), animal('a3', '103'));
    expect(screen.getByRole('button', { name: 'Pesar 102' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByLabelText('Kilos').textContent).toBe('26 kg');
    expect(screen.getByText(/última pesa 280 kg/)).toBeTruthy();
    await kilos(u, '2');
    await tocar(u, 'Anotar');
    expect(screen.getByText('102: 262 kg')).toBeTruthy();
  });

  it('si el animal puesto ya no viene en la lista, sigue puesto y lo avisa antes de anotar', async () => {
    const { u, llega } = await pesando();
    await tocar(u, 'Pesar 102');
    await kilos(u, '262');
    await llega(animal('a1', '101'), animal('a3', '103'));
    expect(screen.getByRole('button', { name: 'Pesar 102' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('note').textContent).toContain('102 ya no está en Bajo 1');
    await tocar(u, 'Anotar igual');
    expect(screen.getByText('102: 262 kg')).toBeTruthy();
  });

  it('con el arete escrito por sus últimos números, un animal nuevo con esos mismos números no lo reemplaza', async () => {
    guardarZona({ ...zona('z1', 'Bajo 1', animal('a1', '001589413'), animal('a2', '102')), bajada: '2026-11-24' }, YO);
    const { u } = abrir();
    await tocar(u, /Bajo 1/);
    await tocar(u, 'Escribir otro arete');
    await u.type(screen.getByLabelText('Arete'), '9413');
    await kilos(u, '310');
    await (await pedido('zona/z1')).bien(zona('z1', 'Bajo 1', animal('a1', '001589413'), animal('a2', '102'), animal('a7', '9413', 90)));
    await tocar(u, 'Anotar');
    expect(screen.getByText('001589413: 310 kg')).toBeTruthy();
  });

  it('no reemplaza la zona si la persona ya abrió otra, pero la deja guardada', async () => {
    guardarZona({ ...BAJO, bajada: '2026-11-24' }, YO);
    const { u } = abrir();
    await (await pedido('zonas')).bien(LISTA);
    await tocar(u, /Alto/);
    await tocar(u, /Bajo 1/);
    await pesar(u, '101', '324');
    await (await pedido('zona/z2')).bien(ALTO);
    expect(screen.getByText('1 de 3 pesados')).toBeTruthy();
    expect(zonaGuardada('z2', YO)?.animales).toHaveLength(1);
    // Y si la que se dejó atrás falla, no se dice nada de ella.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('entre dos zonas sin guardar gana la última que se tocó, aunque conteste primero la otra', async () => {
    const { u } = abrir();
    await (await pedido('zonas')).bien(LISTA);
    await tocar(u, /Alto/);
    await tocar(u, /Bajo 1/);
    await (await pedido('zona/z2')).bien(ALTO);
    expect(screen.getByText('¿Qué zona va a pesar?')).toBeTruthy();
    await (await pedido('zona/z1')).bien(BAJO);
    expect(screen.getByText('0 de 3 pesados')).toBeTruthy();
  });

  it('si falla la lista nueva se sigue con la guardada: sin señal lo dice arriba; si falla la finca, con su motivo', async () => {
    const { llega: _, u } = await pesando();
    await (await pedido('zona/z1')).bien({ error: 'Error interno.' }, 500);
    expect(screen.getByRole('alert').textContent).toBe('Error interno. Uso la lista guardada en el teléfono.');
    expect(screen.getByText('1 de 3 pesados')).toBeTruthy();
    cleanup();
    espera = {};
    abrir();
    await (await pedido('zona/z1')).sinRed();
    expect(screen.getByText('Sin señal')).toBeTruthy();
    expect(screen.getByText('1 de 3 pesados')).toBeTruthy();
    expect(u).toBeTruthy();
  });

  it('después de Terminar no revive el borrador: la pesa no se manda dos veces', async () => {
    const { u, llega } = await pesando();
    await tocar(u, 'Terminar');
    await pedido('pesa');
    expect(borrador()).toBeNull();
    await llega(...BAJO.animales, animal('a9', '099'));
    expect(borrador()).toBeNull();
    expect(await cola.pendientes()).toHaveLength(1);
  });

  it('con la manga ya cerrada no guarda nada (la persona pudo haber salido de su cuenta)', async () => {
    const { unmount, llega } = await pesando();
    unmount();
    localStorage.clear();
    await llega(...BAJO.animales);
    expect(localStorage.length).toBe(0);
  });

  it('una pesa que quedó de otro día sigue con la lista de ese día', async () => {
    guardarZona({ ...BAJO, bajada: '2026-11-24' }, YO);
    localStorage.setItem('manga-borrador:e-1:u-1', JSON.stringify({ zonaId: 'z1', fecha: '2026-11-24', lineas: [{ arete: '101', pesoKg: 324 }] }));
    abrir();
    await pedido('zonas');
    expect(screen.getByText('1 de 3 pesados')).toBeTruthy();
    expect(espera['zona/z1']).toBeUndefined();
  });
});

it('lo recién anotado se marca, y al deshacer no se marca el anterior', async () => {
  guardarZona({ ...BAJO, bajada: HOY }, YO);
  const { u } = abrir();
  await tocar(u, /Bajo 1/);
  await pesar(u, '101', '324');
  await pesar(u, '102', '310');
  expect(screen.getByText('102: 310 kg').className).toBe('recien');
  await tocar(u, 'Deshacer el último');
  expect(screen.getByText('101: 324 kg').className).toBe('');
});
