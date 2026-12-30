import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const agente = vi.hoisted(() => ({ actual: {} as Record<string, unknown> }));
/** Lo que haría el reloj de la app o la vuelta de la señal: intentar mandar lo pendiente. */
const reloj = vi.hoisted(() => ({ intentar: () => undefined as void }));
vi.mock('eve/react', () => ({ useEveAgent: () => agente.actual }));
vi.mock('eve/events', async (original) => ({
  ...(await original<typeof import('eve/events')>()),
  session: (v: { session: { status: string } }) => v.session,
}));
// La cola de verdad, en memoria: así el chat sabe que este teléfono puede anotar en el campo.
vi.mock('../src/manga/cola.js', async (original) => {
  const real = await original<typeof import('../src/manga/cola.js')>();
  return { ...real, abrirCola: async () => real.colaEnMemoria(), programarReintentos: (f: () => void) => { reloj.intentar = f; return () => undefined; } };
});

const { Chat, textoPendientes } = await import('../src/componentes/Chat.js');
const { salir } = await import('../src/sesion.js');
const { guardarDatosCampo, datosCampoGuardados } = await import('../src/campo/datos.js');

const pintar = (rol: string) => {
  agente.actual = { messages: [], status: 'idle', error: undefined, session: undefined, view: { session: { status: 'new' } }, send: vi.fn(), respond: vi.fn(), newSession: vi.fn() };
  render(<Chat usuarioId="u-1" finca={{ empresaId: 'e-1', nombre: 'BIV', rol } as never} onCambiarFinca={vi.fn()} onSalir={vi.fn()} puedeCambiar={false} onReiniciar={vi.fn()} />);
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
  // El consumo de IA (solo el dueño lo pide) no importa aquí: que conteste que no.
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/consumo/')
    ? new Response(JSON.stringify({ error: 'no' }), { status: 403 })
    : new Response(JSON.stringify({ notificaciones: [] }), { status: 200 }))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('anotar en el campo desde el chat', () => {
  it('el dueño y el administrador ven «Anotar en el campo»', async () => {
    pintar('administrador');
    expect(await screen.findByRole('button', { name: 'Anotar en el campo' })).toBeTruthy();
    cleanup();
    pintar('dueno');
    expect(await screen.findByRole('button', { name: 'Anotar en el campo' })).toBeTruthy();
  });

  it('el peón y el contador no lo ven (tampoco la manga)', async () => {
    for (const rol of ['peon', 'contador']) {
      pintar(rol);
      await screen.findByRole('button', { name: 'Menú' });
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByRole('button', { name: 'Anotar en el campo' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Manga' })).toBeNull();
      cleanup();
    }
  });

  it('lo pendiente: solo pesas como antes; con registros del campo, todo junto', () => {
    expect(textoPendientes({ pesas: 2, otros: 0 })).toBe('2 pesas pendientes de mandar: se manda sola cuando haya señal.');
    expect(textoPendientes({ pesas: 1, otros: 2 })).toBe('3 registros del campo pendientes de mandar: se mandan solos cuando haya señal.');
    expect(textoPendientes({ pesas: 0, otros: 1 })).toBe('1 registro del campo pendiente de mandar: se mandan solos cuando haya señal.');
  });

  describe('una nota anotada sin señal: el color y las palabras dicen en qué va', () => {
    let registro: () => Response | Promise<Response>;
    const anotar = async () => {
      registro = () => { throw new TypeError('Failed to fetch'); };
      const otras = globalThis.fetch;
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).includes('/sin-senal/registro')) return registro();
        if (String(url).includes('/sin-senal/')) throw new TypeError('Failed to fetch');
        return otras(url, init);
      }));
      pintar('administrador');
      await userEvent.click(await screen.findByRole('button', { name: 'Anotar en el campo' }));
      await userEvent.click(screen.getByRole('button', { name: /^Nota/ }));
      await userEvent.type(screen.getByLabelText('Qué hay que recordar'), 'Revisar la cerca');
      await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
      await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
      await screen.findByText(/1 registro del campo pendiente de mandar/);
    };
    const franja = (texto: RegExp) => screen.getAllByText(texto).map((e) => e.closest('.avisos-manga')?.className).filter(Boolean);

    it('por mandar: dorado', async () => {
      await anotar();
      expect(franja(/pendiente de mandar/)).toEqual(['avisos-manga espera']);
      expect(franja(/en cuanto haya señal/)).toEqual(['avisos-manga espera']);
    });

    it('al llegar a la finca: verde, y ya no dice que falta mandarla', async () => {
      await anotar();
      registro = () => new Response(JSON.stringify({ texto: 'ok', repetido: false }), { status: 201 });
      act(() => reloj.intentar());
      await waitFor(() => expect(franja(/guardada en la finca/)).toEqual(['avisos-manga']));
      expect(screen.queryByText(/en cuanto haya señal|pendiente de mandar/)).toBeNull();
    });

    it('si la finca no la acepta: rojo, y se quita el aviso de que se iba a mandar', async () => {
      await anotar();
      registro = () => new Response(JSON.stringify({ error: 'Esa zona no existe.' }), { status: 400 });
      act(() => reloj.intentar());
      await waitFor(() => expect(franja(/Esa zona no existe/)).toEqual(['avisos-manga rechazadas']));
      expect(screen.queryByText(/en cuanto haya señal|pendiente de mandar/)).toBeNull();
    });

    it('si se anota mientras se está mandando lo anterior, se revisa otra vez al terminar', async () => {
      await anotar();
      let soltar!: (r: Response) => void;
      registro = () => new Promise<Response>((ok) => { soltar = ok; });
      act(() => reloj.intentar());
      await waitFor(() => expect(soltar).toBeTruthy());
      act(() => reloj.intentar());
      registro = () => new Response(JSON.stringify({ texto: 'ok', repetido: false }), { status: 201 });
      await act(async () => soltar(new Response('{}', { status: 503 })));
      await waitFor(() => expect(franja(/guardada en la finca/)).toEqual(['avisos-manga']));
    });
  });

  it('salir borra la lista del campo guardada en el teléfono', () => {
    const yo = { usuarioId: 'u-1', empresaId: 'e-1' };
    guardarDatosCampo({ zonas: [], medicamentos: [], animales: [], bajada: 'x' }, yo);
    expect(datosCampoGuardados(yo)).not.toBeNull();
    salir();
    expect(datosCampoGuardados(yo)).toBeNull();
  });
});
