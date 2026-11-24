import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api.js';
import { entrar, salir, sesionGuardada, tokenVigente } from '../src/sesion.js';

const respuesta = (estado: number, cuerpo: unknown) => new Response(estado === 204 ? null : JSON.stringify(cuerpo), {
  status: estado, headers: { 'Content-Type': 'application/json' },
});

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sesión de desarrollo (sin Supabase)', () => {
  it('entrar llama POST /api/dev/entrar y guarda la sesión', async () => {
    const f = vi.fn(async () => respuesta(200, { token: 'tok-1', usuarioId: 'u-1' }));
    vi.stubGlobal('fetch', f);
    const s = await entrar('dueno@demo.local', 'lo-que-sea');
    expect(f).toHaveBeenCalledWith('/api/dev/entrar', expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'dueno@demo.local' }) }));
    expect(s).toEqual({ token: 'tok-1', email: 'dueno@demo.local', usuarioId: 'u-1' });
    expect(sesionGuardada()).toEqual(s);
    expect(await tokenVigente()).toBe('tok-1');
  });

  it('un correo que no existe da el error de la API y no guarda nada', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(401, { error: 'No hay un usuario con ese correo.' })));
    await expect(entrar('nadie@demo.local', '')).rejects.toThrow('No hay un usuario con ese correo.');
    expect(sesionGuardada()).toBeNull();
  });

  it('salir borra la sesión', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, { token: 't', usuarioId: 'u' })));
    await entrar('a@b.c', '');
    salir();
    expect(sesionGuardada()).toBeNull();
  });
});

describe('api', () => {
  it('manda el token y la finca', async () => {
    const f = vi.fn(async () => respuesta(200, { ok: 1 }));
    vi.stubGlobal('fetch', f);
    expect(await api('/perfil', { token: 'tok', empresaId: 'e-1' })).toEqual({ ok: 1 });
    expect(f).toHaveBeenCalledWith('/api/perfil', expect.objectContaining({
      method: 'GET', headers: expect.objectContaining({ Authorization: 'Bearer tok', 'X-Empresa': 'e-1' }),
    }));
  });

  it('con 401 borra la sesión y avisa que venció', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, { token: 't', usuarioId: 'u' })));
    await entrar('a@b.c', '');
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(401, { error: 'x' })));
    await expect(api('/yo', { token: 't' })).rejects.toThrow('Su sesión venció');
    expect(sesionGuardada()).toBeNull();
  });

  it('otros errores traen el mensaje del MCP', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(403, { error: 'Solo el dueño ve el consumo de IA.' })));
    await expect(api('/consumo/mio', { token: 't' })).rejects.toThrow('Solo el dueño ve el consumo de IA.');
  });
});
