import { beforeEach, describe, expect, it } from 'vitest';
import { salir } from '../src/sesion.js';
import { colaEnMemoria, ErrorRechazo, guardarZona, sincronizar, zonaGuardada, zonasGuardadas, type PesaPendiente } from '../src/manga/cola.js';

const YO = { usuarioId: 'u1', empresaId: 'e1' };

const pesa = (clave: string, aretes = ['101']): PesaPendiente => ({
  clave, usuarioId: 'u1', empresaId: 'e1', zonaId: 'z1', zonaNombre: 'Bajo 1', fecha: '2026-11-25',
  lineas: aretes.map((a) => ({ arete: a, pesoKg: 300 })), creada: `2026-11-25T10:0${clave.length}:00Z`,
});

describe('cola de pesas', () => {
  it('guarda y lista en el orden en que se crearon', async () => {
    const c = colaEnMemoria();
    await c.guardar(pesa('b'));
    await c.guardar(pesa('aa'));
    expect((await c.pendientes()).map((p) => p.clave)).toEqual(['b', 'aa']);
    await c.quitar('b');
    expect((await c.pendientes()).map((p) => p.clave)).toEqual(['aa']);
  });

  it('sin red no se pierde nada', async () => {
    const c = colaEnMemoria();
    await c.guardar(pesa('a'));
    await c.guardar(pesa('bb'));
    const r = await sincronizar(c, async () => { throw new TypeError('Failed to fetch'); });
    expect(r).toEqual({ mandadas: 0, fallidas: 2 });
    expect(await c.pendientes()).toHaveLength(2);
  });

  it('una que pasa y otra que el servidor rechaza: queda solo la rechazada, marcada para revisar', async () => {
    const c = colaEnMemoria();
    await c.guardar(pesa('a'));
    await c.guardar(pesa('bb'));
    const mandadas: string[] = [];
    const r = await sincronizar(c, async (p) => {
      if (p.clave === 'bb') throw new ErrorRechazo('No se guardó la pesa: 999 no están en Bajo 1.');
      mandadas.push(p.clave);
    });
    expect(r).toEqual({ mandadas: 1, fallidas: 1 });
    expect(mandadas).toEqual(['a']);
    const quedan = await c.pendientes();
    expect(quedan.map((p) => [p.clave, p.error])).toEqual([['bb', 'No se guardó la pesa: 999 no están en Bajo 1.']]);
    // Una rechazada no se vuelve a mandar sola: espera que alguien la corrija.
    let intentos = 0;
    await sincronizar(c, async () => { intentos++; });
    expect(intentos).toBe(0);
  });

  it('si se cae la red a medias, para y deja el resto en orden', async () => {
    const c = colaEnMemoria();
    for (const k of ['a', 'bb', 'ccc']) await c.guardar(pesa(k));
    const r = await sincronizar(c, async (p) => { if (p.clave !== 'a') throw new TypeError('Failed to fetch'); });
    expect(r).toEqual({ mandadas: 1, fallidas: 2 });
    expect((await c.pendientes()).map((p) => p.clave)).toEqual(['bb', 'ccc']);
  });
});

describe('pesas de otro usuario en el mismo teléfono', () => {
  it('sincronizar con filtro solo manda las que pasan el filtro y deja las otras', async () => {
    const c = colaEnMemoria();
    await c.guardar(pesa('a'));
    await c.guardar({ ...pesa('bb'), usuarioId: 'u2' });
    const mandadas: string[] = [];
    const r = await sincronizar(c, async (p) => { mandadas.push(p.clave); }, (p) => p.usuarioId === 'u1');
    expect(r).toEqual({ mandadas: 1, fallidas: 0 });
    expect(mandadas).toEqual(['a']);
    expect((await c.pendientes()).map((p) => p.clave)).toEqual(['bb']);
  });
});

describe('zona guardada para trabajar sin señal', () => {
  beforeEach(() => localStorage.clear());
  it('guarda la lista de la zona y la devuelve', () => {
    const z = { zona: { id: 'z1', nombre: 'Bajo 1' }, animales: [{ id: 'a', arete: '101', tipo: 'Toro', ultimoPesoKg: 300, ultimaFecha: '2026-11-01' }], bajada: '2026-11-25' };
    expect(zonaGuardada('z1', YO)).toBeNull();
    guardarZona(z, YO);
    expect(zonaGuardada('z1', YO)).toEqual(z);
    expect(zonasGuardadas(YO)).toEqual([{ id: 'z1', nombre: 'Bajo 1', cabezas: 1 }]);
  });

  it('la zona guardada es de su usuario y su finca, y se borra al salir', () => {
    const z = { zona: { id: 'z1', nombre: 'Bajo 1' }, animales: [], bajada: '2026-11-25' };
    guardarZona(z, YO);
    expect(zonaGuardada('z1', { usuarioId: 'u2', empresaId: 'e1' })).toBeNull();
    expect(zonasGuardadas({ usuarioId: 'u1', empresaId: 'e2' })).toEqual([]);
    salir();
    expect(zonaGuardada('z1', YO)).toBeNull();
  });
});
