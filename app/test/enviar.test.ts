import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorRechazo } from '../src/manga/cola.js';
import { mandarPesa } from '../src/manga/enviar.js';

const p = { clave: 'k', usuarioId: 'u-1', empresaId: 'e-1', zonaId: 'z1', zonaNombre: 'Bajo 1', fecha: '2026-11-25', lineas: [{ arete: '999', pesoKg: 300 }], creada: 'x' };
beforeEach(() => localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' })));
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('mandarPesa', () => {
  it('un 400 con aretes desconocidos: ErrorRechazo que los trae', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'No se guardó la pesa: 999 no están en Bajo 1.', desconocidos: ['999'] }), { status: 400 })));
    const e = await mandarPesa(p).catch((x) => x);
    expect(e).toBeInstanceOf(ErrorRechazo);
    expect(e.desconocidos).toEqual(['999']);
  });
});
