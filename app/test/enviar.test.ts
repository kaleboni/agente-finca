import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { colaEnMemoria, ErrorRechazo, type RegistroPendiente } from '../src/manga/cola.js';
import { mandarPendiente, mandarPesa, mandarRegistro } from '../src/manga/enviar.js';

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

describe('mandarRegistro (anotado sin señal)', () => {
  const foto = (n: string) => ({ archivo: new Blob([`foto-${n}`], { type: 'image/jpeg' }), miniatura: new Blob([`mini-${n}`], { type: 'image/jpeg' }) });
  const registro = (extra: Partial<RegistroPendiente> = {}): RegistroPendiente => ({
    clave: 'r1', usuarioId: 'u-1', empresaId: 'e-1', creada: 'x', tipo: 'muerte', ocurridoEn: '2026-12-02T09:15:00-06:00',
    datos: { arete: '5562', fecha: '2026-12-02', motivo: 'Culebra' }, resumen: ['Murió el 5562 (Culebra).'], ...extra,
  });
  type Llamada = { url: string; init: RequestInit };
  const simular = (respuestas: Record<string, (n: number) => Response>) => {
    const llamadas: Llamada[] = [];
    const cuenta: Record<string, number> = {};
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      llamadas.push({ url, init });
      cuenta[url] = (cuenta[url] ?? 0) + 1;
      return respuestas[url](cuenta[url]);
    }));
    return llamadas;
  };
  const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status });

  it('sube las fotos primero, cada una con su nota, deja la cola al día y después manda el registro', async () => {
    const cola = colaEnMemoria();
    const r = registro({ fotos: [foto('1'), foto('2')] });
    await cola.guardar(r);
    const llamadas = simular({
      '/api/documentos': () => json({ id: 'd' }, 201),
      '/api/sin-senal/registro': () => json({ texto: 'Registré la muerte de 5562 el 02/12/2026.', datos: {}, repetido: false }, 201),
    });
    expect(await mandarRegistro(r, cola)).toEqual({ texto: 'Registré la muerte de 5562 el 02/12/2026.', repetido: false });
    expect(llamadas.map((l) => l.url)).toEqual(['/api/documentos', '/api/documentos', '/api/sin-senal/registro']);
    const fd = llamadas[0].init.body as FormData;
    expect(fd.get('tipo')).toBe('foto');
    expect(fd.get('nota')).toMatch(/^Muerte del 02\/12\/2026 9:15.*, anotada sin señal: Murió el 5562 \(Culebra\)\.$/);
    expect(JSON.parse(llamadas[2].init.body as string)).toEqual({ clave: 'r1', tipo: 'muerte', ocurridoEn: '2026-12-02T09:15:00-06:00', datos: r.datos });
    const [guardado] = (await cola.pendientes()) as RegistroPendiente[];
    expect(guardado.fotos).toEqual([]);
    expect(guardado.fotosSubidas).toBe(2);
  });

  it('si se cae la señal en la segunda foto, la primera no se vuelve a subir y no cuenta como rechazo', async () => {
    const cola = colaEnMemoria();
    const r = registro({ fotos: [foto('1'), foto('2')] });
    await cola.guardar(r);
    simular({ '/api/documentos': (n) => { if (n === 2) throw new TypeError('Failed to fetch'); return json({ id: 'd' }, 201); }, '/api/sin-senal/registro': () => json({}, 500) });
    const e = await mandarRegistro(r, cola).catch((x) => x);
    expect(e).toBeInstanceOf(TypeError);
    expect(e).not.toBeInstanceOf(ErrorRechazo);
    const [guardado] = (await cola.pendientes()) as RegistroPendiente[];
    expect(guardado.fotos).toHaveLength(1);
    expect(guardado.fotosSubidas).toBe(1);
  });

  it('un 400 de la finca: ErrorRechazo con el motivo tal cual', async () => {
    const cola = colaEnMemoria();
    simular({ '/api/sin-senal/registro': () => json({ error: '5562 no está en finca.' }, 400) });
    const e = await mandarRegistro(registro(), cola).catch((x) => x);
    expect(e).toBeInstanceOf(ErrorRechazo);
    expect(e.message).toBe('5562 no está en finca.');
  });

  it('un 500 se reintenta luego (no es rechazo); la sesión vencida saca y no es rechazo', async () => {
    const cola = colaEnMemoria();
    simular({ '/api/sin-senal/registro': () => json({ error: 'Error interno.' }, 500) });
    expect(await mandarRegistro(registro(), cola).catch((x) => x)).not.toBeInstanceOf(ErrorRechazo);
    simular({ '/api/sin-senal/registro': () => json({ error: 'x' }, 401) });
    const e = await mandarRegistro(registro(), cola).catch((x) => x);
    expect(e).not.toBeInstanceOf(ErrorRechazo);
    expect(e.message).toContain('sigue guardado en el teléfono');
    expect(localStorage.getItem('finca.sesion')).toBeNull();
  });

  it('mandarPendiente: la pesa por la manga y el registro por su ruta, cada aviso con su ícono', async () => {
    const cola = colaEnMemoria();
    simular({
      '/api/manga/pesa': () => json({ pesajeId: 'p', zona: 'Bajo 1', animales: 1, promedioKg: 300, promedioGananciaDia: null }, 201),
      '/api/sin-senal/registro': () => json({ texto: 'ok', datos: {}, repetido: false }, 201),
    });
    expect(await mandarPendiente(p, cola)).toEqual({ icono: 'balanza', texto: 'Pesa de Bajo 1 mandada: 1 animales, promedio 300 kg.' });
    const aviso = await mandarPendiente(registro(), cola);
    expect(aviso.icono).toBe('libreta');
    expect(aviso.texto).toMatch(/^Muerte del 02\/12\/2026 9:15.* guardada en la finca: Murió el 5562 \(Culebra\)\.$/);
  });
});
