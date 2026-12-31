import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Auditoría del 27-dic-2026: lo que está en una tarjeta sin tocar «Guardar» NO está en la finca, y la app tiene que decirlo.
const agente = vi.hoisted(() => ({ actual: {} as Record<string, unknown> }));
vi.mock('eve/react', () => ({ useEveAgent: () => agente.actual }));
vi.mock('eve/events', async (original) => ({
  ...(await original<typeof import('eve/events')>()),
  session: (v: { session: { status: string } }) => v.session,
  showsActivity: () => true,
}));
vi.mock('../src/manga/cola.js', () => ({
  abrirCola: () => new Promise(() => undefined),
  programarReintentos: () => () => undefined,
  sincronizar: async () => undefined,
  sumarAvisos: (a: unknown[], b: unknown[]) => [...a, ...b],
}));

const { Chat } = await import('../src/componentes/Chat.js');

type Falso = Record<'send' | 'respond' | 'newSession', ReturnType<typeof vi.fn>>;
const tarjeta = (id: string, name: string, input: Record<string, unknown>) => ({
  type: 'tool', kind: 'tool', callId: `c-${id}`, name: `finca__${name}`, state: 'awaiting-input', input,
  interaction: { interactionId: id, status: 'open', request: { kind: 'approval' } },
});
const carga = tarjeta('i1', 'cargar_inventario', { zona: 'Panamá Afuera', animales: [{ arete: '101', pesoKg: 250 }] });
const gasto = tarjeta('i2', 'registrar_gasto', { monto: 1 });
const borrar = tarjeta('i3', 'eliminar_registro', { tabla: 'animales', id: 'x' });

function abrir(...partes: unknown[]): Falso {
  agente.actual = {
    status: 'idle', error: undefined, session: { sessionId: 's1' }, view: { session: { status: 'open' } },
    messages: [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Meta estos animales' }], metadata: { status: 'complete' } },
      { id: 'm2', role: 'assistant', parts: partes, metadata: { status: 'complete' } },
    ],
    send: vi.fn(async () => ({})), respond: vi.fn(async () => ({})), newSession: vi.fn(),
  };
  render(<Chat usuarioId="u-1" finca={{ empresaId: 'e-1', nombre: 'BIV', rol: 'administrador' } as never} onCambiarFinca={vi.fn()} onSalir={vi.fn()} puedeCambiar={false} onReiniciar={vi.fn()} />);
  return agente.actual as unknown as Falso;
}
const escribir = async (t: string) => {
  await userEvent.type(screen.getByRole('textbox', { name: 'Mensaje' }), t);
  await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ notificaciones: [], consumo: null }), { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('una tarjeta sin confirmar no está guardada', () => {
  it('lo dice junto al cuadro de escribir, y con varias dice cuántas', () => {
    abrir(carga);
    expect(screen.getByText(/Todavía no está guardado/)).toBeTruthy();
    cleanup();
    abrir(carga, gasto);
    expect(screen.getByText(/2 tarjetas sin guardar/)).toBeTruthy();
  });

  describe('al abrirse', () => {
    const alto = (el: HTMLElement) => (el.matches('[data-por-confirmar]') ? altoTarjeta : el.matches('.chat-techo') ? 70 : el.matches('.chat-pie') ? 200 : 0);
    let altoTarjeta = 0;
    const alFinal = vi.fn();
    beforeEach(() => {
      alFinal.mockClear();
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return alto(this); });
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(780);
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { return { top: this.matches('[data-por-confirmar]') ? 400 : 0 } as DOMRect; });
      Element.prototype.scrollIntoView = alFinal;
    });
    afterEach(() => {
      vi.restoreAllMocks();
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });
    const corre = () => document.querySelector<HTMLElement>('.chat-corre')!;

    it('si no cabe entera, se ve desde su título, que dice a qué animal es', () => {
      altoTarjeta = 600;
      abrir(carga);
      expect(corre().scrollTop).toBe(400 - 70 - 8);
      expect(alFinal).not.toHaveBeenCalled();
    });

    it('si cabe, la conversación queda al final, como siempre', () => {
      altoTarjeta = 400;
      abrir(carga);
      expect(alFinal).toHaveBeenCalled();
      expect(corre().scrollTop).toBe(0);
    });
  });

  it.each(['si', 'Sí, guárdelo', 'dele', 'ok', 'Está bien así, gracias'])('«%s» por escrito guarda la tarjeta, en vez de sacar otra igual', async (t) => {
    const a = abrir(carga);
    await escribir(t);
    await waitFor(() => expect(a.respond).toHaveBeenCalledWith([{ interactionId: 'i1', optionId: 'approve' }]));
    expect(a.send).not.toHaveBeenCalled();
  });

  it.each(['si pero el 101 pesa 260', 'no', 'no, así no', 'gracias', 'si no es mucho pedir'])('«%s» no guarda: va al agente', async (t) => {
    const a = abrir(carga);
    await escribir(t);
    await waitFor(() => expect(a.send).toHaveBeenCalled());
    expect(a.respond).not.toHaveBeenCalled();
  });

  it.each([['varias tarjetas', [carga, gasto]], ['una de borrar', [borrar]]])('con %s, un «sí» escrito no confirma nada: pide tocar el botón', async (_n, partes) => {
    const a = abrir(...partes);
    await escribir('sí');
    expect(await screen.findByText(/toque el botón/i)).toBeTruthy();
    expect(a.respond).not.toHaveBeenCalled();
    expect(a.send).not.toHaveBeenCalled();
  });

  it('un botón de sugerencia del agente («Sí, guárdelo») no confirma: con una tarjeta abierta ni se muestra', () => {
    const a = abrir({ type: 'text', text: 'Revise.\n\n» Sí, guárdelo' }, carga);
    expect(screen.queryByRole('button', { name: 'Sí, guárdelo' })).toBeNull();
    expect(a.respond).not.toHaveBeenCalled();
  });

  it('si «Guardar» no llega (sin señal), la tarjeta lo dice y se puede tocar otra vez', async () => {
    const a = abrir(carga);
    a.respond.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/No llegó/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(a.respond).toHaveBeenCalledTimes(2));
  });

  it('si la conversación murió con la tarjeta abierta, abre otra y avisa que eso no se guardó', async () => {
    const a = abrir(carga);
    a.respond.mockRejectedValueOnce(Object.assign(new Error('Session history is no longer available.'), { code: 'session_expired', status: 410 }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(a.newSession).toHaveBeenCalled());
    expect(screen.getByText(/no se guardó.*cargar inventario/i)).toBeTruthy();
  });

  it('al abrir otra conversación con una tarjeta sin tocar, dice qué quedó sin guardar', async () => {
    abrir(carga);
    await userEvent.click(screen.getByRole('button', { name: 'Nueva conversación' }));
    expect(screen.getByText(/no se guardó.*cargar inventario/i)).toBeTruthy();
  });
});

describe('de la tarjeta al recibo', () => {
  const con = (state: string, status: string, extra: Record<string, unknown> = {}) => {
    const t = tarjeta('i9', 'registrar_gasto', { montoCrc: 5000 });
    return { ...t, state, interaction: { ...t.interaction, status, outcome: 'accepted' }, ...extra };
  };
  const pintar = (parte: unknown) => {
    agente.actual = { ...agente.actual, messages: [(agente.actual.messages as unknown[])[0], { id: 'm2', role: 'assistant', parts: [parte], metadata: { status: 'complete' } }] };
    return <Chat usuarioId="u-1" finca={{ empresaId: 'e-1', nombre: 'BIV', rol: 'administrador' } as never} onCambiarFinca={vi.fn()} onSalir={vi.fn()} puedeCambiar={false} onReiniciar={vi.fn()} />;
  };

  it('aceptar no es guardar: la tarjeta se queda en «Guardando…» y el recibo sale solo cuando la finca contesta', async () => {
    abrir(gasto);
    cleanup();
    const { container, rerender } = render(pintar(con('awaiting-input', 'open')));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    rerender(pintar(con('running', 'settled')));
    expect(screen.getByRole('region', { name: /Confirmar/ }).textContent).toContain('Guardando…');
    expect(screen.queryByRole('button', { name: 'Guardar' })).toBeNull();
    expect(container.querySelector('.recibo')).toBeNull();
    rerender(pintar(con('completed', 'settled', { output: { mensaje: 'Gasto registrado.' } })));
    expect(screen.queryByRole('region', { name: /Confirmar/ })).toBeNull();
    expect(container.querySelector('.recien-guardado > .recibo')?.textContent).toContain('Guardado. Gasto registrado.');
  });

  it('si la finca no lo guardó, no hay recibo', () => {
    abrir(gasto);
    cleanup();
    const { container, rerender } = render(pintar(con('running', 'settled')));
    rerender(pintar(con('completed', 'settled', { output: { isError: true, content: [] } })));
    expect(container.querySelector('.recibo')).toBeNull();
    rerender(pintar(con('failed', 'settled')));
    expect(container.querySelector('.recibo')).toBeNull();
  });
});
