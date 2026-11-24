import { createServer, type Server } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { almacenDisco, almacenSupabase, crearAlmacen, rutaDocumento } from '../src/documentos/almacen.js';
import { reconocerArchivo } from '../src/documentos/tipos-archivo.js';
import { ErrorFinca } from '../src/errores.js';

const bytes = (...b: number[]) => new Uint8Array(b);
const E = '00000000-0000-0000-0000-0000000000e1';
const D = '11111111-2222-3333-4444-555555555555';

describe('almacén en disco', () => {
  it('guarda, lee y borra', async () => {
    const a = almacenDisco(await mkdtemp(join(tmpdir(), 'almacen-')));
    const ruta = rutaDocumento(E, D);
    await a.guardar(ruta, bytes(1, 2, 3), 'application/pdf');
    expect(await a.leer(ruta)).toEqual(bytes(1, 2, 3));
    await a.borrar(ruta);
    await a.borrar(ruta);
    await expect(a.leer(ruta)).rejects.toBeInstanceOf(ErrorFinca);
  });

  it('solo acepta rutas finca/id (sin subir de carpeta ni rutas absolutas)', async () => {
    const a = almacenDisco(await mkdtemp(join(tmpdir(), 'almacen-')));
    for (const mala of ['../x', 'C:/x', '/etc/passwd', `${E}/../../x`, 'cualquier/cosa', `${E}/${D}/x`]) {
      await expect(a.guardar(mala, bytes(1), 'image/jpeg'), mala).rejects.toThrow(/ruta/i);
    }
    expect(rutaDocumento(E, D, true)).toBe(`${E}/${D}-mini`);
  });
});

describe('reconocer archivos por sus primeros bytes', () => {
  it('JPEG, PNG, WebP y PDF', () => {
    expect(reconocerArchivo(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0)))?.toEqual({ mime: 'image/jpeg', extension: 'jpg' });
    expect(reconocerArchivo(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toEqual({ mime: 'image/png', extension: 'png' });
    expect(reconocerArchivo(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toEqual({ mime: 'image/webp', extension: 'webp' });
    expect(reconocerArchivo(new TextEncoder().encode('%PDF-1.7\n'))).toEqual({ mime: 'application/pdf', extension: 'pdf' });
  });

  it('un .exe o algo muy corto no', () => {
    expect(reconocerArchivo(new TextEncoder().encode('MZ\x90\0\x03\0\0\0'))).toBeNull();
    expect(reconocerArchivo(bytes(0xff, 0xd8))).toBeNull();
  });
});

describe('almacén en Supabase Storage', () => {
  let servidor: Server;
  let url = '';
  const guardados = new Map<string, { bytes: Buffer; tipo: string }>();
  const pedidos: { metodo?: string; url?: string; auth?: string; upsert?: string }[] = [];

  beforeAll(async () => {
    servidor = createServer((req, res) => {
      pedidos.push({ metodo: req.method, url: req.url, auth: req.headers.authorization, upsert: req.headers['x-upsert'] as string | undefined });
      const ruta = decodeURIComponent((req.url ?? '').replace('/storage/v1/object/documentos/', ''));
      if (req.method === 'POST') {
        const partes: Buffer[] = [];
        req.on('data', (d) => partes.push(d)).on('end', () => {
          guardados.set(ruta, { bytes: Buffer.concat(partes), tipo: req.headers['content-type'] ?? '' });
          res.writeHead(200).end('{}');
        });
        return;
      }
      if (req.method === 'GET') {
        const g = guardados.get(ruta);
        if (!g) return void res.writeHead(404).end('{"error":"not_found"}');
        return void res.writeHead(200, { 'Content-Type': g.tipo }).end(g.bytes);
      }
      if (req.method === 'DELETE') {
        guardados.delete(ruta);
        return void res.writeHead(200).end('[]');
      }
      res.writeHead(405).end();
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => servidor.close(r));
  });

  it('guarda con la llave de servicio, lee y borra', async () => {
    const a = almacenSupabase({ url, llave: 'llave-servicio', bucket: 'documentos' });
    const ruta = rutaDocumento(E, D);
    await a.guardar(ruta, bytes(9, 8, 7), 'image/jpeg');
    expect(pedidos.at(-1)).toMatchObject({ metodo: 'POST', auth: 'Bearer llave-servicio', upsert: 'true' });
    expect(guardados.get(ruta)?.tipo).toBe('image/jpeg');
    expect(await a.leer(ruta)).toEqual(bytes(9, 8, 7));
    await a.borrar(ruta);
    await expect(a.leer(ruta)).rejects.toBeInstanceOf(ErrorFinca);
  });

  it('crearAlmacen elige según ALMACEN', () => {
    expect(() => crearAlmacen({ ALMACEN: 'supabase' })).toThrow(/SUPABASE_URL|SUPABASE_SERVICE_KEY/);
    expect(crearAlmacen({ ALMACEN: 'supabase', SUPABASE_URL: url, SUPABASE_SERVICE_KEY: 'x' })).toBeTruthy();
    expect(crearAlmacen({ ARCHIVOS_DIR: tmpdir() })).toBeTruthy();
  });
});
