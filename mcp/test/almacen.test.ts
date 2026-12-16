import { createServer, type Server } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { almacenDisco, almacenSupabase, crearAlmacen, rutaDocumento, rutaSandbox } from '../src/documentos/almacen.js';
import { reconocerArchivo } from '../src/documentos/tipos-archivo.js';
import { ErrorFinca } from '../src/errores.js';

const bytes = (...b: number[]) => new Uint8Array(b);
const E = '00000000-0000-0000-0000-0000000000e1';
const D = '11111111-2222-3333-4444-555555555555';
const S = 'a'.repeat(32);
const S2 = 'b'.repeat(32);
const A1 = '1'.repeat(64);
const A2 = '2'.repeat(64);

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

  it('guarda los adjuntos del agente en eve/<conversación>/<archivo> y borra la carpeta entera', async () => {
    const a = almacenDisco(await mkdtemp(join(tmpdir(), 'almacen-')));
    const uno = rutaSandbox(S, A1);
    const dos = rutaSandbox(S, A2);
    const otra = rutaSandbox(S2, A1);
    for (const r of [uno, dos, otra]) await a.guardar(r, bytes(4, 5), 'application/octet-stream');
    expect(await a.leer(dos)).toEqual(bytes(4, 5));
    await a.borrarCarpeta(rutaSandbox(S));
    await expect(a.leer(uno)).rejects.toBeInstanceOf(ErrorFinca);
    await expect(a.leer(dos)).rejects.toBeInstanceOf(ErrorFinca);
    expect(await a.leer(otra)).toEqual(bytes(4, 5));
    await a.borrarCarpeta(rutaSandbox(S));
  });

  it('las rutas de adjuntos son solo hash: nada de subir de carpeta ni borrar otra cosa', async () => {
    const a = almacenDisco(await mkdtemp(join(tmpdir(), 'almacen-')));
    for (const mala of [`eve/${S}`, `eve/${S}/../x`, `eve/${S}/${A1}/x`, `eve/abc/${A1}`, `eve/${S.toUpperCase()}/${A1}x`]) {
      await expect(a.guardar(mala, bytes(1), 'image/jpeg'), mala).rejects.toThrow(/ruta/i);
    }
    for (const mala of ['eve', `eve/${S}/${A1}`, `${E}`, '../eve', `eve/${S}/..`]) {
      await expect(a.borrarCarpeta(mala), mala).rejects.toThrow(/carpeta/i);
    }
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
      const cuerpoJson = (fn: (b: Record<string, unknown>) => unknown) => {
        const partes: Buffer[] = [];
        req.on('data', (d) => partes.push(d)).on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(fn(JSON.parse(Buffer.concat(partes).toString()))));
        });
      };
      if (req.method === 'POST' && req.url === '/storage/v1/object/list/documentos') {
        return cuerpoJson((b) => [...guardados.keys()]
          .filter((k) => k.startsWith(`${b.prefix as string}/`))
          .slice(b.offset as number, (b.offset as number) + (b.limit as number))
          .map((k) => ({ name: k.slice((b.prefix as string).length + 1) })));
      }
      if (req.method === 'DELETE' && req.url === '/storage/v1/object/documentos') {
        return cuerpoJson((b) => (b.prefixes as string[]).map((k) => (guardados.delete(k), { name: k })));
      }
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

  it('borra la carpeta de adjuntos de una conversación: lista por prefijo y borra en lote', async () => {
    const a = almacenSupabase({ url, llave: 'llave-servicio', bucket: 'documentos' });
    for (let i = 0; i < 3; i++) await a.guardar(rutaSandbox(S, String(i).repeat(64)), bytes(i), 'application/octet-stream');
    await a.guardar(rutaSandbox(S2, A1), bytes(7), 'application/octet-stream');
    await a.borrarCarpeta(rutaSandbox(S));
    expect([...guardados.keys()].filter((k) => k.startsWith(`eve/${S}/`))).toEqual([]);
    expect(await a.leer(rutaSandbox(S2, A1))).toEqual(bytes(7));
    expect(pedidos.filter((p) => p.metodo === 'DELETE').at(-1)).toMatchObject({ auth: 'Bearer llave-servicio' });
    await a.borrarCarpeta(rutaSandbox(S));
  });

  it('crearAlmacen elige según ALMACEN', () => {
    expect(() => crearAlmacen({ ALMACEN: 'supabase' })).toThrow(/SUPABASE_URL|SUPABASE_SERVICE_KEY/);
    expect(crearAlmacen({ ALMACEN: 'supabase', SUPABASE_URL: url, SUPABASE_SERVICE_KEY: 'x' })).toBeTruthy();
    expect(crearAlmacen({ ARCHIVOS_DIR: tmpdir() })).toBeTruthy();
  });
});
