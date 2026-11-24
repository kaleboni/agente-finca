import { afterEach, describe, expect, it, vi } from 'vitest';
import { subirDocumento } from '../src/documentos/api.js';
import { medidasReducidas } from '../src/documentos/reducir.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('reducir fotos', () => {
  it('lado mayor a 1600, sin agrandar, conservando la proporción', () => {
    expect(medidasReducidas(4000, 3000, 1600)).toEqual({ ancho: 1600, alto: 1200 });
    expect(medidasReducidas(800, 600, 1600)).toEqual({ ancho: 800, alto: 600 });
    expect(medidasReducidas(1000, 3000, 1600)).toEqual({ ancho: 533, alto: 1600 });
    expect(medidasReducidas(4000, 3000, 320)).toEqual({ ancho: 320, alto: 240 });
  });
});

describe('subir un documento', () => {
  it('manda el formulario con el archivo, la miniatura y los encabezados de la finca y la conversación', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ id: 'd1', nombre: 'f.jpg' }), { status: 201 }));
    vi.stubGlobal('fetch', f);
    const d = await subirDocumento({
      token: 'tok', empresaId: 'e-1', conversacion: 'wrun_1', archivo: new Blob(['x']), nombre: 'f.jpg', miniatura: new Blob(['m']), tipo: 'foto',
    });
    expect(d).toEqual({ id: 'd1', nombre: 'f.jpg' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/documentos');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'X-Empresa': 'e-1', 'X-Conversacion': 'wrun_1' });
    const fd = init.body as FormData;
    expect((fd.get('archivo') as File).name).toBe('f.jpg');
    expect(fd.get('miniatura')).toBeInstanceOf(Blob);
    expect(fd.get('tipo')).toBe('foto');
  });

  it('el error del MCP llega con su mensaje', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'El archivo pasa de 20 MB.' }), { status: 413 })));
    await expect(subirDocumento({ token: 't', empresaId: 'e', archivo: new Blob(['x']), nombre: 'a.pdf' })).rejects.toThrow('El archivo pasa de 20 MB.');
  });
});
