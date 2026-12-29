import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const agente = vi.hoisted(() => ({ actual: {} as Record<string, unknown>, opciones: {} as Record<string, unknown> }));
vi.mock('eve/react', () => ({ useEveAgent: (o: Record<string, unknown>) => { agente.opciones = o; return agente.actual; } }));
vi.mock('eve/events', async (original) => ({
  ...(await original<typeof import('eve/events')>()),
  session: (v: { session: { status: string } }) => v.session,
}));
vi.mock('../src/manga/cola.js', () => ({
  abrirCola: () => new Promise(() => undefined), programarReintentos: () => () => undefined,
  sincronizar: async () => undefined, sumarAvisos: (a: string[], b: string[]) => [...a, ...b],
}));
const pedidos = vi.hoisted(() => ({ hechos: [] as { ruta: string; body?: unknown }[], respuestas: {} as Record<string, unknown> }));
vi.mock('../src/api.js', () => ({
  api: async (ruta: string, o: { body?: unknown }) => {
    pedidos.hechos.push({ ruta, body: o.body });
    if (ruta in pedidos.respuestas) return pedidos.respuestas[ruta];
    throw new Error('sin señal');
  },
}));
vi.mock('../src/sesion.js', async (original) => ({ ...(await original<typeof import('../src/sesion.js')>()), tokenVigente: async () => 't' }));

const { Chat, claveChat } = await import('../src/componentes/Chat.js');
const { Conversaciones } = await import('../src/componentes/Conversaciones.js');
const { guardarConversacion } = await import('../src/conversaciones.js');

const muerta = Object.assign(new Error('The session is no longer active.'), { code: 'session_not_active', status: 409 });
const vista = (status: string) => ({ session: { status } });
function armar(extra: Record<string, unknown> = {}) {
  agente.actual = { messages: [], status: 'idle', error: undefined, session: undefined, view: vista('new'), send: vi.fn(async () => ({})), respond: vi.fn(), newSession: vi.fn(), ...extra };
  return agente.actual as { send: ReturnType<typeof vi.fn>; newSession: ReturnType<typeof vi.fn> };
}
const onReiniciar = vi.fn();
const chat = () => <Chat usuarioId="u-1" finca={{ empresaId: 'e-1', nombre: 'BIV', rol: 'dueno' }} onCambiarFinca={() => undefined} onSalir={() => undefined} puedeCambiar={false} onReiniciar={onReiniciar} />;
const escribir = async (texto: string) => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: texto } });
  await act(async () => { fireEvent.submit(screen.getByRole('textbox').closest('form')!); });
};
const m = (rol: string, texto: string) => ({ rol, texto, en: '2026-12-26T13:00:00Z' });

beforeEach(() => {
  localStorage.clear();
  pedidos.hechos = [];
  pedidos.respuestas = {
    '/conversaciones/dieta': { anteriores: [], mensajes: [m('persona', 'Dieta para los 26'), m('agente', 'Quedó en 100 kg por día.'), m('registro', 'Receta del mixer desde el 26/12/2026: suma 100,1 kg por día.')] },
    '/conversaciones/nueva/continua': undefined,
  };
});
afterEach(cleanup);

describe('una conversación que se cerró', () => {
  beforeEach(() => localStorage.setItem(claveChat('u-1', 'e-1'), JSON.stringify({ sessionId: 'dieta', streamIndex: 9 })));

  it('al volver a abrirla se ve lo que hablaron, no una pantalla en blanco', async () => {
    const a = armar({ error: muerta });
    render(chat());
    expect(await screen.findByText('Dieta para los 26')).toBeTruthy();
    expect(screen.getByText('Quedó en 100 kg por día.')).toBeTruthy();
    expect(screen.getByText('Quedó guardado.')).toBeTruthy();
    expect(screen.getByText(/aquí está lo que hablaron/)).toBeTruthy();
    expect(screen.queryByText(/Qué hacemos hoy/)).toBeNull();
    expect(a.newSession).toHaveBeenCalled();
  });

  it('el primer mensaje le dice al agente cuál sigue; el segundo ya no', async () => {
    const a = armar({ error: muerta });
    render(chat());
    await screen.findByText('Dieta para los 26');
    await escribir('¿Y la del 10 %?');
    expect(a.send).toHaveBeenLastCalledWith('¿Y la del 10 %?', { clientContext: { continuarDe: 'dieta' } });
    await escribir('gracias');
    expect(a.send).toHaveBeenLastCalledWith('gracias', undefined);
  });

  it('si se cae al mandar, manda el mismo mensaje en la nueva con lo de antes', async () => {
    const send = vi.fn().mockRejectedValueOnce(muerta).mockResolvedValue({});
    armar({ session: { sessionId: 'dieta', streamIndex: 9 }, view: vista('open'), send });
    render(chat());
    await escribir('¿Cuánto maíz queda?');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith('¿Cuánto maíz queda?', { clientContext: { continuarDe: 'dieta' } });
  });

  it('cuando la nueva ya existe, queda anotado a cuál siguió', async () => {
    armar({ error: muerta });
    const v = render(chat());
    await screen.findByText('Dieta para los 26');
    await escribir('hola');
    armar({ session: { sessionId: 'nueva', streamIndex: 1 }, view: vista('open') });
    v.rerender(chat());
    await waitFor(() => expect(pedidos.hechos).toContainEqual({ ruta: '/conversaciones/nueva/continua', body: { de: 'dieta' } }));
  });

  it('si cierra la app antes de escribir, al volver sigue ahí', async () => {
    armar({ error: muerta });
    render(chat());
    await screen.findByText('Dieta para los 26');
    cleanup();
    const a = armar();
    render(chat());
    expect(await screen.findByText('Dieta para los 26')).toBeTruthy();
    await escribir('sigamos');
    expect(a.send).toHaveBeenLastCalledWith('sigamos', { clientContext: { continuarDe: 'dieta' } });
  });

  it('«Nueva conversación» empieza limpia', async () => {
    const a = armar({ error: muerta });
    const v = render(chat());
    await screen.findByText('Dieta para los 26');
    fireEvent.click(screen.getByRole('button', { name: 'Nueva conversación' }));
    expect(screen.queryByText('Dieta para los 26')).toBeNull();
    armar({ send: a.send });
    v.rerender(chat());
    await escribir('otra cosa');
    expect(a.send).toHaveBeenLastCalledWith('otra cosa', undefined);
  });

  it('sin señal no se rompe: avisa y deja escribir', async () => {
    pedidos.respuestas = {};
    armar({ error: muerta });
    render(chat());
    expect(await screen.findByText(/La conversación anterior se cerró/)).toBeTruthy();
  });
});

describe('la lista de conversaciones', () => {
  const lista = (onElegir = vi.fn()) => { render(<Conversaciones usuarioId="u-1" empresaId="e-1" onElegir={onElegir} onNueva={() => undefined} onCerrar={() => undefined} />); return onElegir; };

  it('trae las del servidor, aunque este teléfono no las tenga', async () => {
    pedidos.respuestas['/conversaciones'] = { conversaciones: [{ id: 'dieta', titulo: 'Dieta para los 26', actualizada: '2026-12-26T13:00:00Z', mensajes: 3 }] };
    guardarConversacion('u-1', 'e-1', { id: 'vieja', cursor: { sessionId: 'vieja' }, titulo: 'La de antes', actualizada: '2026-12-20T10:00:00Z' });
    const elegir = lista();
    fireEvent.click(await screen.findByText('Dieta para los 26'));
    expect(elegir).toHaveBeenCalledWith(expect.objectContaining({ id: 'dieta', cursor: { sessionId: 'dieta', streamIndex: 0 } }));
    expect(screen.getByText('La de antes')).toBeTruthy();
    // La del servidor no se borra por accidente; la que solo está en el teléfono sí se puede quitar.
    expect(screen.queryByRole('button', { name: 'Quitar Dieta para los 26' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Quitar La de antes' })).toBeTruthy();
  });

  it('sin señal muestra las de este teléfono', async () => {
    guardarConversacion('u-1', 'e-1', { id: 'vieja', cursor: { sessionId: 'vieja' }, titulo: 'La de antes', actualizada: '2026-12-20T10:00:00Z' });
    lista();
    expect(await screen.findByText('La de antes')).toBeTruthy();
  });
});
