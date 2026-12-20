import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const agente = vi.hoisted(() => ({ actual: {} as Record<string, unknown> }));
vi.mock('eve/react', () => ({ useEveAgent: () => agente.actual }));
vi.mock('eve/events', async (original) => ({
  ...(await original<typeof import('eve/events')>()),
  session: (v: { session: { status: string } }) => v.session,
}));
// La cola de verdad, en memoria: así el chat sabe que este teléfono puede anotar en el campo.
vi.mock('../src/manga/cola.js', async (original) => {
  const real = await original<typeof import('../src/manga/cola.js')>();
  return { ...real, abrirCola: async () => real.colaEnMemoria(), programarReintentos: () => () => undefined };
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
    expect(textoPendientes({ pesas: 2, otros: 0 })).toBe('⚖️ 2 pesas pendientes de mandar: se manda sola cuando haya señal.');
    expect(textoPendientes({ pesas: 1, otros: 2 })).toBe('📋 3 registros del campo pendientes de mandar: se mandan solos cuando haya señal.');
    expect(textoPendientes({ pesas: 0, otros: 1 })).toBe('📋 1 registro del campo pendiente de mandar: se mandan solos cuando haya señal.');
  });

  it('salir borra la lista del campo guardada en el teléfono', () => {
    const yo = { usuarioId: 'u-1', empresaId: 'e-1' };
    guardarDatosCampo({ zonas: [], medicamentos: [], animales: [], bajada: 'x' }, yo);
    expect(datosCampoGuardados(yo)).not.toBeNull();
    salir();
    expect(datosCampoGuardados(yo)).toBeNull();
  });
});
