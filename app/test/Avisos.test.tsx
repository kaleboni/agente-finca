import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Avisos } from '../src/componentes/Avisos.js';
import { Consumo } from '../src/componentes/Consumo.js';

const json = (estado: number, cuerpo?: unknown) => new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), {
  status: estado, headers: { 'Content-Type': 'application/json' },
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('avisos', () => {
  it('muestra cuántos hay sin leer y al abrir los marca leídos', async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/notificaciones') {
        return json(200, { notificaciones: [
          { id: 'n1', tipo: 'pesa', texto: 'Toca pesar el Estabulado.', creadoEn: '2026-11-24T12:00:00Z', leida: false },
          { id: 'n2', tipo: 'insumo_bajo', texto: 'Quedan pacas para 3 días.', creadoEn: '2026-11-24T12:00:00Z', leida: false },
          { id: 'n3', tipo: 'zona_lista', texto: 'Panamá está listo.', creadoEn: '2026-11-20T12:00:00Z', leida: true },
        ] });
      }
      if (init?.method === 'POST') return json(204);
      return json(404, { error: 'no' });
    });
    vi.stubGlobal('fetch', f);
    render(<Avisos empresaId="e-1" />);
    const campana = await screen.findByRole('button', { name: /Avisos: 2 sin leer/ });
    expect(campana.textContent).toContain('2');
    await userEvent.click(campana);
    expect(screen.getByText('Toca pesar el Estabulado.')).toBeTruthy();
    expect(screen.getAllByText(/24 nov/).length).toBeGreaterThan(0);
    await waitFor(() => {
      const posts = f.mock.calls.filter(([, i]) => i?.method === 'POST').map(([u]) => u);
      expect(posts.sort()).toEqual(['/api/notificaciones/n1/leida', '/api/notificaciones/n2/leida']);
    });
  });

  it('mientras la hoja sigue abierta se ve cuáles eran nuevos, aunque ya estén leídos', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_: string, init?: RequestInit) => (init?.method === 'POST' ? json(204) : json(200, { notificaciones: [
      { id: 'n1', tipo: 'pesa', texto: 'Toca pesar.', creadoEn: '2026-11-24T12:00:00Z', leida: false },
      { id: 'n2', tipo: 'zona_lista', texto: 'Panamá está listo.', creadoEn: '2026-11-20T12:00:00Z', leida: true },
    ] }))));
    render(<Avisos empresaId="e-1" />);
    await userEvent.click(await screen.findByRole('button', { name: /1 sin leer/ }));
    await screen.findByRole('button', { name: /0 sin leer/ });
    const hoja = within(screen.getByRole('dialog', { name: 'Avisos' }));
    expect(hoja.getByText('Toca pesar.').parentElement?.textContent).toBe('Nuevo: Toca pesar.');
    expect(hoja.getByText('Panamá está listo.').parentElement?.textContent).toBe('Panamá está listo.');
  });

  it('como pestaña: la hoja se cierra con Listo y tocar un aviso lo pregunta en el chat', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/notificaciones') return json(200, { notificaciones: [
        { id: 'n1', tipo: 'pesa', texto: 'Toca pesar el Estabulado.', creadoEn: '2026-11-24T12:00:00Z', leida: false },
      ] });
      if (init?.method === 'POST') return json(204);
      return json(404, { error: 'no' });
    }));
    const onPreguntar = vi.fn();
    render(<Avisos empresaId="e-1" comoPestana onPreguntar={onPreguntar} />);
    const pestana = await screen.findByRole('button', { name: /Avisos: 1 sin leer/ });
    await userEvent.click(pestana);
    expect(screen.getByRole('dialog', { name: 'Avisos' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Listo' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(pestana);
    await userEvent.click(screen.getByRole('button', { name: /Toca pesar el Estabulado/ }));
    expect(onPreguntar).toHaveBeenCalledWith('Toca pesar el Estabulado.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('consumo de IA', () => {
  it('al tope, en rojo y con la frase del tope', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, { mes: '2026-11', costoMes: 10.4, topeUsd: 10, porcentaje: 104, nivel: 'tope', porModelo: [] })));
    render(<Consumo empresaId="e-1" rol="dueno" />);
    const t = await screen.findByText(/IA este mes/);
    expect(t.closest('p')?.textContent).toContain('US$ 10,40 de 10');
    expect(t.closest('.consumo')?.className).toContain('tope');
    expect(screen.getByText(/Se alcanzó el tope del mes/)).toBeTruthy();
  });

  it('normal: el monto y el porcentaje', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, { mes: '2026-11', costoMes: 3.2, topeUsd: 10, porcentaje: 32, nivel: 'normal', porModelo: [] })));
    render(<Consumo empresaId="e-1" rol="dueno" />);
    expect((await screen.findByText(/IA este mes/)).closest('p')?.textContent).toBe('IA este mes US$ 3,20 de 10 (32 %)');
  });

  it('el peón no lo ve ni lo pide', () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const { container } = render(<Consumo empresaId="e-1" rol="peon" />);
    expect(container.textContent).toBe('');
    expect(f).not.toHaveBeenCalled();
  });
});
