import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const URL_SB = 'https://proyecto.supabase.co';
type Sesion = typeof import('../src/sesion.js');
let s: Sesion;

const respuesta = (estado: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } });
const tokenSb = (token: string, venceEnSeg: number) => ({ access_token: token, refresh_token: `r-${token}`, expires_at: venceEnSeg, user: { id: 'u-1' } });
const ahoraSeg = () => Math.floor(Date.now() / 1000);

beforeEach(async () => {
  localStorage.clear();
  vi.stubEnv('VITE_SUPABASE_URL', URL_SB);
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
  vi.resetModules();
  s = await import('../src/sesion.js');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Entra con un token que vence en `venceEnSeg` segundos desde ahora. */
async function entrarCon(venceEnSeg: number) {
  vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, tokenSb('t1', ahoraSeg() + venceEnSeg))));
  return s.entrar('dueno@finca.cr', 'clave');
}

describe('sesión con Supabase', () => {
  it('entra con correo y clave por la API de Supabase', async () => {
    const f = vi.fn(async () => respuesta(200, tokenSb('t1', ahoraSeg() + 3600)));
    vi.stubGlobal('fetch', f);
    expect(await s.entrar('Dueno@Finca.cr', 'clave')).toEqual({ token: 't1', email: 'dueno@finca.cr', usuarioId: 'u-1' });
    expect(f).toHaveBeenCalledWith(`${URL_SB}/auth/v1/token?grant_type=password`, expect.objectContaining({ method: 'POST' }));
  });

  it('lejos de vencer, no renueva', async () => {
    await entrarCon(3600);
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect(await s.tokenVigente()).toBe('t1');
    expect(f).not.toHaveBeenCalled();
  });

  it('por vencer, renueva y guarda el nuevo', async () => {
    await entrarCon(30);
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, tokenSb('t2', ahoraSeg() + 3600))));
    expect(await s.tokenVigente()).toBe('t2');
    expect(s.sesionGuardada()?.token).toBe('t2');
  });

  it('sin señal no cierra la sesión: avisa que intente de nuevo', async () => {
    await entrarCon(30);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(s.tokenVigente()).rejects.toThrow(/intente de nuevo/);
    expect(s.sesionGuardada()).not.toBeNull();
  });

  it('Supabase caído (503) tampoco cierra la sesión', async () => {
    await entrarCon(30);
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(503, { msg: 'caído' })));
    await expect(s.tokenVigente()).rejects.toThrow(/intente de nuevo/);
    expect(s.sesionGuardada()).not.toBeNull();
  });

  it('si Supabase rechaza la renovación, la sesión venció de verdad', async () => {
    await entrarCon(30);
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(400, { error: 'invalid_grant' })));
    await expect(s.tokenVigente()).rejects.toThrow(/venció/);
    expect(s.sesionGuardada()).toBeNull();
  });

  it('dos pedidos a la vez renuevan una sola vez', async () => {
    await entrarCon(30);
    const f = vi.fn(async () => respuesta(200, tokenSb('t2', ahoraSeg() + 3600)));
    vi.stubGlobal('fetch', f);
    expect(await Promise.all([s.tokenVigente(), s.tokenVigente()])).toEqual(['t2', 't2']);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('una clave equivocada no se confunde con falta de señal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(400, { error: 'invalid_grant' })));
    await expect(s.entrar('a@b.c', 'mala')).rejects.toThrow('El correo o la clave no coinciden.');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(s.entrar('a@b.c', 'buena')).rejects.toThrow(/señal|intente de nuevo/);
  });
});
