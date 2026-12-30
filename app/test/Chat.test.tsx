import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eve simulado: cada prueba arma lo que devuelve useEveAgent y ve qué hace el Chat.
const agente = vi.hoisted(() => ({ actual: {} as Record<string, unknown> }));
vi.mock('eve/react', () => ({ useEveAgent: () => agente.actual }));
// La vista real de eve es una instantánea interna; aquí solo importa el estado de la conversación.
vi.mock('eve/events', async (original) => ({
  ...(await original<typeof import('eve/events')>()),
  session: (v: { session: { status: string } }) => v.session,
}));
vi.mock('../src/manga/cola.js', () => ({
  abrirCola: () => new Promise(() => undefined),
  programarReintentos: () => () => undefined,
  sincronizar: async () => undefined,
  sumarAvisos: (a: unknown[], b: unknown[]) => [...a, ...b],
}));

const { Chat } = await import('../src/componentes/Chat.js');

const error = (code: string, status: number, message: string) => Object.assign(new Error(message), { code, status });
const vista = (status: 'new' | 'open' | 'ended') => ({ session: { status } });

function armar(extra: Record<string, unknown> = {}) {
  agente.actual = {
    messages: [], status: 'idle', error: undefined, session: undefined, view: vista('new'),
    send: vi.fn(async () => ({})), respond: vi.fn(), newSession: vi.fn(),
    ...extra,
  };
  return agente.actual as { send: ReturnType<typeof vi.fn>; newSession: ReturnType<typeof vi.fn> };
}

const FINCA = { empresaId: 'e-1', nombre: 'BIV', rol: 'administrador' };
const pintar = () => render(
  <Chat usuarioId="u-1" finca={FINCA as never} onCambiarFinca={vi.fn()} onSalir={vi.fn()} puedeCambiar={false} onReiniciar={vi.fn()} />,
);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ notificaciones: [], consumo: null }), { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('el chat se recupera solo cuando la conversación muere (17-dic-2026)', () => {
  it('si al mandar la conversación ya no está activa, abre otra y manda el mismo mensaje ahí', async () => {
    const a = armar({ session: { sessionId: 'vieja' }, view: vista('open') });
    a.send.mockRejectedValueOnce(error('session_not_active', 409, 'The session is no longer active. Start a new session.'));
    pintar();
    await userEvent.type(screen.getByRole('textbox'), 'Cuántos kilogramos de alimento consume cada animal por día');
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(a.send).toHaveBeenCalledTimes(2));
    expect(a.newSession).toHaveBeenCalledTimes(1);
    expect(a.send.mock.calls[1][0]).toBe('Cuántos kilogramos de alimento consume cada animal por día');
    expect(screen.queryByText(/no longer/i)).toBeNull();
    expect(screen.getByText(/Seguimos en una nueva/)).toBeTruthy();
  });

  it('si la conversación ya terminó, abre otra ANTES de mandar (sin pedido perdido)', async () => {
    const a = armar({ session: { sessionId: 'vieja' }, view: vista('ended') });
    pintar();
    await userEvent.type(screen.getByRole('textbox'), 'Hola');
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(a.send).toHaveBeenCalledTimes(1));
    expect(a.newSession).toHaveBeenCalledTimes(1);
  });

  it('al abrir la app con una conversación caducada (410), abre otra y no muestra el error en inglés', async () => {
    localStorage.setItem('finca.chat.u-1.e-1', JSON.stringify({ sessionId: 'vieja' }));
    const a = armar({ error: error('session_expired', 410, 'Session history is no longer available.') });
    pintar();
    await waitFor(() => expect(a.newSession).toHaveBeenCalled());
    expect(screen.queryByText(/no longer available/i)).toBeNull();
    expect(localStorage.getItem('finca.chat.u-1.e-1')).toBeNull();
  });

  it('un corte de señal no abre otra conversación y se dice en español', async () => {
    const a = armar({ session: { sessionId: 's1' }, view: vista('open') });
    a.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    pintar();
    await userEvent.type(screen.getByRole('textbox'), 'Hola');
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    expect(await screen.findByText(/No hay señal/)).toBeTruthy();
    expect(a.newSession).not.toHaveBeenCalled();
    expect(a.send).toHaveBeenCalledTimes(1);
  });
});

describe('un mensaje que no se pudo responder', () => {
  const fallido = { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Hola hola' }], metadata: { status: 'failed' } };

  it('el aviso va debajo de la burbuja (no a la par, que la aplastaba) y trae «Intentar de nuevo»', async () => {
    const a = armar({ messages: [fallido], session: { sessionId: 's1' }, view: vista('ended') });
    const { container } = pintar();
    const aviso = screen.getByRole('alert');
    expect(aviso.closest('.turno-cuerpo')).toBeTruthy();
    expect(container.querySelector('.turno.usuario > .error')).toBeNull();
    await act(async () => { await userEvent.click(screen.getByRole('button', { name: 'Intentar de nuevo' })); });
    await waitFor(() => expect(a.send).toHaveBeenCalledWith('Hola hola', { clientContext: { continuarDe: 's1' } }));
    expect(a.newSession).toHaveBeenCalledTimes(1);
  });

  const usuario = (id: string, text: string) => ({ id, role: 'user', parts: [{ type: 'text', text }], metadata: { status: 'complete' } });
  const respuesta = { id: 'r2', role: 'assistant', parts: [{ type: 'text', text: 'Leí la factura.' }], metadata: { status: 'complete' } };
  const chat = () => <Chat usuarioId="u-1" finca={FINCA as never} onCambiarFinca={vi.fn()} onSalir={vi.fn()} puedeCambiar={false} onReiniciar={vi.fn()} />;
  const conFallo = (...antes: unknown[]) => armar({ messages: [...antes, fallido], session: { sessionId: 's1' }, view: vista('open') });

  // eve deja los envíos fallidos SIEMPRE al final de la lista, aunque después entren otros (26-dic-2026).
  it('cuando otro mensaje posterior sí entra, el fallido se quita aunque eve lo siga poniendo de último', () => {
    conFallo(usuario('m0', 'Buenas'));
    const { rerender } = render(chat());
    expect(screen.getByText('No se pudo responder este mensaje.')).toBeTruthy();
    conFallo(usuario('m0', 'Buenas'), usuario('m2', 'Le mando la factura otra vez'), respuesta);
    rerender(chat());
    expect(screen.queryByText('No se pudo responder este mensaje.')).toBeNull();
    expect(screen.queryByText('Hola hola')).toBeNull();
    expect(screen.getByText('Leí la factura.')).toBeTruthy();
  });

  it('mientras no entre otro, el aviso sigue (una respuesta del agente no lo quita)', () => {
    conFallo(usuario('m0', 'Buenas'));
    const { rerender } = render(chat());
    conFallo(usuario('m0', 'Buenas'), respuesta);
    rerender(chat());
    expect(screen.getByText('No se pudo responder este mensaje.')).toBeTruthy();
  });

  it('«Quitar» lo borra de la pantalla sin mandar nada', async () => {
    const a = conFallo(usuario('m0', 'Buenas'));
    render(chat());
    await userEvent.click(screen.getByRole('button', { name: 'Quitar' }));
    expect(screen.queryByText('Hola hola')).toBeNull();
    expect(screen.getByText('Buenas')).toBeTruthy();
    expect(a.send).not.toHaveBeenCalled();
  });

  it('con archivo no ofrece reintentar (mandaría el texto sin el archivo): pide mandarlo otra vez', () => {
    armar({ messages: [{ ...fallido, parts: [{ type: 'text', text: 'Le mando este documento.\n[file: Costo maiz almojo.pdf]' }] }], session: { sessionId: 's1' }, view: vista('open') });
    render(chat());
    expect(screen.queryByRole('button', { name: 'Intentar de nuevo' })).toBeNull();
    expect(screen.getByText(/Mande el archivo otra vez/)).toBeTruthy();
  });
});

describe('la barra de abajo', () => {
  const nombres = () => [...document.querySelectorAll('.barra-pestanas .pestana-nombre')].map((e) => e.textContent);
  const barra = (rol: string) => render(
    <Chat usuarioId="u-1" finca={{ ...FINCA, rol } as never} onCambiarFinca={vi.fn()} onSalir={vi.fn()} puedeCambiar={false} onReiniciar={vi.fn()} />,
  );

  it.each(['peon', 'contador'])('el agente queda en el centro para el puesto %s, con tres pestañas', (rol) => {
    armar();
    barra(rol);
    expect(nombres()).toEqual(['Documentos', 'Agente', 'Avisos']);
  });

  it('el agente lleva el logo de la app y empieza elegido', () => {
    armar();
    barra('peon');
    const agente = screen.getByRole('button', { name: 'Agente' });
    expect(agente.querySelector('.logo-app')).not.toBeNull();
    expect(agente.getAttribute('aria-current')).toBe('page');
  });

  it('los avisos se abren sobre toda la pantalla y no adentro de la barra', async () => {
    armar();
    barra('peon');
    await userEvent.click(screen.getByRole('button', { name: /^Avisos/ }));
    expect(screen.getByRole('dialog', { name: 'Avisos' }).closest('.barra-pestanas')).toBeNull();
  });

  it('sin red, la cabeza lo dice donde va el puesto', async () => {
    armar();
    barra('dueno');
    expect(screen.queryByText('Sin señal')).toBeNull();
    const red = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(screen.getByText('Sin señal')).toBeTruthy();
    red.mockRestore();
  });
});

describe('el inicio', () => {
  const avisos = [
    { id: '1', tipo: 'pesa', texto: 'Mañana toca pesar Bajo 1.', creadoEn: '2026-12-30T12:00:00Z', leida: false },
    { id: '2', tipo: 'insumo', texto: 'Quedan pacas para 12 días.', creadoEn: '2026-12-30T12:00:00Z', leida: false },
    { id: '3', tipo: 'retiro', texto: 'D09 salió de retiro.', creadoEn: '2026-12-29T12:00:00Z', leida: true },
  ];

  it('enseña el primer aviso sin leer y cuántos más hay; tocarlo abre los avisos', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => (String(u).endsWith('/leida') ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ notificaciones: avisos }), { status: 200 }))));
    armar();
    pintar();
    const fila = await screen.findByRole('button', { name: /Mañana toca pesar Bajo 1\. Y 1 aviso más/ });
    await userEvent.click(fila);
    expect((await screen.findByRole('dialog', { name: 'Avisos' })).textContent).toContain('Quedan pacas para 12 días.');
  });

  it('con la conversación empezada ya no está', () => {
    armar({ messages: [{ id: 'm', role: 'user', parts: [{ type: 'text', text: 'Hola' }], metadata: { status: 'complete' } }] });
    pintar();
    expect(screen.queryByText(/Qué hacemos hoy/)).toBeNull();
  });
});
