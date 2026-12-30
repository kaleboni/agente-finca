import { beforeEach, describe, expect, it, vi } from 'vitest';
import { salir } from '../src/sesion.js';
import {
  colaEnMemoria, corregirRechazada, esPesa, guardarCorregido, avisosVigentes, sumarAvisos, ErrorRechazo, guardarZona, programarReintentos, sincronizar, zonaGuardada, zonasGuardadas,
  type PesaPendiente, type RegistroPendiente,
} from '../src/manga/cola.js';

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

describe('pesa rechazada por el servidor', () => {
  it('guarda los aretes que no están y se puede reenviar sin ellos (los kilos de los demás no se pierden)', async () => {
    const c = colaEnMemoria();
    await c.guardar(pesa('a', ['101', '999', '102']));
    await sincronizar(c, async () => { throw new ErrorRechazo('No se guardó la pesa: 999 no están en Bajo 1.', ['999']); });
    const [r] = (await c.pendientes()) as PesaPendiente[];
    expect(r.desconocidos).toEqual(['999']);
    expect(await corregirRechazada(c, 'a')).toBe(2);
    const [arreglada] = (await c.pendientes()) as PesaPendiente[];
    expect(arreglada.lineas.map((l) => l.arete)).toEqual(['101', '102']);
    expect(arreglada.error).toBeUndefined();
    expect(arreglada.desconocidos).toBeUndefined();
    const mandadas: string[] = [];
    await sincronizar(c, async (p) => { mandadas.push(p.clave); });
    expect(mandadas).toEqual(['a']);
  });

  it('si no queda ningún arete bueno, corregir la quita', async () => {
    const c = colaEnMemoria();
    await c.guardar({ ...pesa('a', ['999']), error: 'x', desconocidos: ['999'] });
    expect(await corregirRechazada(c, 'a')).toBe(0);
    expect(await c.pendientes()).toEqual([]);
  });
});

describe('reintentos', () => {
  it('reintenta cada minuto y al volver a la app, y deja de hacerlo al cerrar', async () => {
    vi.useFakeTimers();
    let veces = 0;
    const parar = programarReintentos(() => { veces++; }, 60_000);
    vi.advanceTimersByTime(60_000);
    expect(veces).toBe(1);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
    expect(veces).toBe(3);
    parar();
    vi.advanceTimersByTime(120_000);
    window.dispatchEvent(new Event('online'));
    expect(veces).toBe(3);
    vi.useRealTimers();
  });
});

describe('avisos de la manga', () => {
  it('«se manda cuando haya señal» dura solo mientras ese registro esté por mandarse', () => {
    const llegado = { icono: 'libreta' as const, texto: 'Nota guardada en la finca' };
    const a = { icono: 'libreta' as const, texto: 'A', espera: 'a' };
    const b = { icono: 'balanza' as const, texto: 'B', espera: 'b' };
    expect(avisosVigentes([a, llegado, b], ['b'])).toEqual([llegado, b]);
    expect(avisosVigentes([a, llegado, b], [])).toEqual([llegado]);
  });

  it('no repite el mismo aviso', () => {
    const pesa = { icono: 'balanza' as const, texto: 'Pesa de Bajo 1 mandada' };
    const otra = { icono: 'libreta' as const, texto: 'Otra' };
    expect(sumarAvisos([pesa], [{ ...pesa }, otra])).toEqual([pesa, otra]);
  });
});

describe('salir', () => {
  it('avisa a la app que la sesión se cerró', () => {
    const oido = vi.fn();
    window.addEventListener('finca:sesion-cerrada', oido);
    salir();
    window.removeEventListener('finca:sesion-cerrada', oido);
    expect(oido).toHaveBeenCalledOnce();
  });
});

const registro = (clave: string, creada: string, extra: Partial<RegistroPendiente> = {}): RegistroPendiente => ({
  clave, usuarioId: 'u1', empresaId: 'e1', creada, tipo: 'movimiento', ocurridoEn: '2026-12-02T06:40:00-06:00',
  datos: { aretes: ['5560'], zona: 'Centro', fecha: '2026-12-02' }, resumen: ['5560 pasa a Centro.'], ...extra,
});

describe('registros del campo en la misma cola (Fase 4)', () => {
  it('pesas y registros salen en el orden en que se anotaron: el movimiento antes del tratamiento de esa zona', async () => {
    const c = colaEnMemoria();
    await c.guardar(registro('trat', '2026-12-02T12:50:00Z', { tipo: 'tratamiento', datos: { fecha: '2026-12-02', aplicaciones: [{ zona: 'Centro', productos: [{ producto: 'Ivermectina' }] }] } }));
    await c.guardar({ ...pesa('p'), creada: '2026-12-02T12:30:00Z' });
    await c.guardar(registro('mov', '2026-12-02T12:40:00Z'));
    const orden: string[] = [];
    const r = await sincronizar(c, async (p) => { orden.push(`${p.clave}:${esPesa(p) ? 'pesa' : p.tipo}`); });
    expect(r).toEqual({ mandadas: 3, fallidas: 0 });
    expect(orden).toEqual(['p:pesa', 'mov:movimiento', 'trat:tratamiento']);
    expect(await c.pendientes()).toEqual([]);
  });

  it('las pesas guardadas antes de la Fase 4 (sin tipo) siguen siendo pesas', () => {
    const vieja = pesa('a');
    expect('tipo' in vieja).toBe(false);
    expect(esPesa(vieja)).toBe(true);
    expect(esPesa(registro('r', 'x'))).toBe(false);
  });

  it('un registro rechazado queda con el motivo y los demás siguen; sin red, para y no pierde nada', async () => {
    const c = colaEnMemoria();
    await c.guardar(registro('a', '2026-12-02T12:00:00Z'));
    await c.guardar(registro('b', '2026-12-02T12:01:00Z'));
    await c.guardar(registro('c', '2026-12-02T12:02:00Z'));
    await sincronizar(c, async (p) => {
      if (p.clave === 'a') throw new ErrorRechazo('No se movió ninguno: 5560 ya está en Centro.');
      if (p.clave === 'c') throw new TypeError('Failed to fetch');
    });
    const quedan = await c.pendientes();
    expect(quedan.map((p) => [p.clave, p.error])).toEqual([['a', 'No se movió ninguno: 5560 ya está en Centro.'], ['c', undefined]]);
  });

  it('al rechazarse, se marca la versión de la cola: las fotos que ya subieron no vuelven', async () => {
    const c = colaEnMemoria();
    const foto = { archivo: new Blob(['f1']), miniatura: new Blob(['m1']) };
    await c.guardar(registro('a', 'x', { tipo: 'muerte', fotos: [foto, foto] }));
    await sincronizar(c, async (p) => {
      // Como mandarRegistro: sube las dos fotos (dejando la cola al día) y después el servidor rechaza el registro.
      await c.guardar({ ...(p as RegistroPendiente), fotos: [], fotosSubidas: 2 });
      throw new ErrorRechazo('No existe el arete 9999.');
    });
    const [r] = (await c.pendientes()) as RegistroPendiente[];
    expect(r.error).toBe('No existe el arete 9999.');
    expect(r.fotos).toEqual([]);
    expect(r.fotosSubidas).toBe(2);
  });

  it('corregido, se guarda con la misma clave y sin el error, y se vuelve a mandar', async () => {
    const c = colaEnMemoria();
    await c.guardar(registro('a', 'x', { error: 'No se movió ninguno.' }));
    let intentos = 0;
    await sincronizar(c, async () => { intentos++; });
    expect(intentos).toBe(0);
    await guardarCorregido(c, registro('a', 'x', { datos: { aretes: ['5561'], zona: 'Centro', fecha: '2026-12-02' }, error: 'No se movió ninguno.' }));
    const [r] = (await c.pendientes()) as RegistroPendiente[];
    expect(r.error).toBeUndefined();
    expect(r.datos.aretes).toEqual(['5561']);
    await sincronizar(c, async () => { intentos++; });
    expect(intentos).toBe(1);
  });

  it('corregirRechazada (quitar aretes) es solo para pesas: a un registro no le hace nada', async () => {
    const c = colaEnMemoria();
    await c.guardar(registro('a', 'x', { error: 'y' }));
    expect(await corregirRechazada(c, 'a')).toBe(0);
    expect(await c.pendientes()).toHaveLength(1);
  });
});
