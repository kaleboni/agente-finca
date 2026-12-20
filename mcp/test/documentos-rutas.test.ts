import { mkdtemp } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { almacenDisco, type Almacen } from '../src/documentos/almacen.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

const SECRETO = 'secreto-documentos-de-prueba-bien-largo';
let db: Db;
let almacen: Almacen;
let servidor: Server;
let url: string;

type Quien = 'dueno' | 'admin' | 'contador' | 'peon' | 'dueno2';
const tokenDe = (u: Quien) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' })
  .setSubject(IDS[u]).setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(SECRETO));
const empresaDe = (u: Quien) => (u === 'dueno2' ? IDS.otra : IDS.biv);
const cabeceras = async (u: Quien) => ({ Authorization: `Bearer ${await tokenDe(u)}`, 'X-Empresa': empresaDe(u) });

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 3]);
const PDF = new TextEncoder().encode('%PDF-1.4\n%prueba\n%%EOF\n');
const MINI = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 9, 9]);

async function subir(u: Quien, archivo: Uint8Array<ArrayBuffer>, nombre: string, extra: Record<string, string> = {}, miniatura?: Uint8Array<ArrayBuffer>) {
  const fd = new FormData();
  fd.append('archivo', new Blob([archivo]), nombre);
  if (miniatura) fd.append('miniatura', new Blob([miniatura]), 'mini.jpg');
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  return fetch(`${url}/documentos`, { method: 'POST', headers: { ...(await cabeceras(u)), 'X-Conversacion': 'wrun_1' }, body: fd });
}
const get = async (u: Quien, ruta: string) => fetch(`${url}${ruta}`, { headers: await cabeceras(u) });
const lista = async (u: Quien, q = '') => ((await (await get(u, `/documentos${q}`)).json()) as { documentos: { id: string; nombre: string }[] }).documentos.map((d) => d.nombre);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  almacen = almacenDisco(await mkdtemp(join(tmpdir(), 'docs-')));
  servidor = crearApp({ db, verificar: crearVerificador({ secreto: SECRETO }), almacen });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise((r) => servidor.close(r));
});

describe('subir', () => {
  it('una foto del peón: queda como foto sin plata y se baja igual', async () => {
    const r = await subir('peon', JPEG, 'potrero.jpg', {}, MINI);
    expect(r.status).toBe(201);
    const d = await r.json();
    expect(d).toMatchObject({ nombre: 'potrero.jpg', tipo: 'foto', mime: 'image/jpeg', tamano: JPEG.length, propio: true, conMiniatura: true, conversacion: 'wrun_1' });
    const archivo = await get('peon', `/documentos/${d.id}/archivo`);
    expect(archivo.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await archivo.arrayBuffer())).toEqual(JPEG);
    expect(new Uint8Array(await (await get('peon', `/documentos/${d.id}/miniatura`)).arrayBuffer())).toEqual(MINI);
  });

  it('con nota (la foto de algo anotado sin señal): se ve en el detalle y se encuentra buscando', async () => {
    const r = await subir('dueno', JPEG, 'foto.jpg', { nota: 'Muerte del 5562, 02/12/2026 09:15, anotada sin señal' });
    expect(r.status).toBe(201);
    const d = await r.json();
    expect((await (await get('dueno', `/documentos/${d.id}`)).json()).nota).toBe('Muerte del 5562, 02/12/2026 09:15, anotada sin señal');
    expect(await lista('dueno', '?texto=anotada%20sin%20senal')).toEqual(['foto.jpg']);
  });

  it('más de 20 MB: 413 y no queda nada', async () => {
    const grande = new Uint8Array(21 * 1024 * 1024);
    grande.set(JPEG);
    const r = await subir('dueno', grande, 'enorme.jpg');
    expect(r.status).toBe(413);
    expect((await r.json()).error).toBe('El archivo pasa de 20 MB.');
    expect(await lista('dueno')).toEqual([]);
  });

  it('un .exe con nombre de foto: 415', async () => {
    const r = await subir('dueno', new TextEncoder().encode('MZ\x90\0\x03\0\0\0\x04\0'), 'factura.jpg');
    expect(r.status).toBe(415);
    expect((await r.json()).error).toBe('Solo se aceptan fotos (JPG, PNG, WebP) y PDF.');
    expect(await lista('dueno')).toEqual([]);
  });

  it('sin archivo: 400', async () => {
    const fd = new FormData();
    fd.append('tipo', 'foto');
    const r = await fetch(`${url}/documentos`, { method: 'POST', headers: await cabeceras('dueno'), body: fd });
    expect(r.status).toBe(400);
  });
});

describe('quién ve qué', () => {
  it('una factura del dueño: el peón y otra finca reciben 404', async () => {
    const d = await (await subir('dueno', PDF, 'Factura Cañas.pdf', { tipo: 'factura_compra' })).json();
    expect(d).toMatchObject({ tipo: 'factura_compra', mime: 'application/pdf' });
    for (const u of ['peon', 'dueno2'] as const) {
      expect((await get(u, `/documentos/${d.id}`)).status).toBe(404);
      expect((await get(u, `/documentos/${d.id}/archivo`)).status).toBe(404);
      expect(await lista(u)).toEqual([]);
    }
    expect((await get('dueno', `/documentos/${d.id}`)).status).toBe(200);
  });

  it('pestañas y búsqueda sin tildes', async () => {
    await subir('dueno', JPEG, 'potrero.jpg');
    await subir('dueno', PDF, 'Factura Cañas.pdf', { tipo: 'factura_compra' });
    expect(await lista('dueno', '?pestana=fotos')).toEqual(['potrero.jpg']);
    expect(await lista('dueno', '?pestana=documentos')).toEqual(['Factura Cañas.pdf']);
    expect(await lista('dueno', '?pestana=generados')).toEqual([]);
    expect(await lista('dueno', '?texto=canas')).toEqual(['Factura Cañas.pdf']);
  });
});

describe('reenviar', () => {
  it('al contador sí (le aparece en recibidos y le llega un aviso); al peón no', async () => {
    const d = await (await subir('dueno', PDF, 'Factura.pdf', { tipo: 'factura_compra' })).json();
    const enviar = async (para: Quien) => fetch(`${url}/documentos/${d.id}/enviar`, {
      method: 'POST', headers: { ...(await cabeceras('dueno')), 'Content-Type': 'application/json' }, body: JSON.stringify({ usuarioId: IDS[para] }),
    });
    expect((await enviar('contador')).status).toBe(204);
    expect(await lista('contador', '?pestana=recibidos')).toEqual(['Factura.pdf']);
    const avisos = await db.transaccion(async (tx) => (await tx.query<{ texto: string }>(
      `select texto from notificaciones where usuario_id = $1 and tipo = 'documento'`, [IDS.contador])).rows);
    expect(avisos[0].texto).toMatch(/le mandó Factura\.pdf/);
    const alPeon = await enviar('peon');
    expect(alPeon.status).toBe(403);
    expect((await alPeon.json()).error).toBe('Esa persona no puede ver ese tipo de documento.');
    expect(await lista('peon', '?pestana=recibidos')).toEqual([]);
  });

  it('los miembros para elegir: los de la finca, sin uno mismo', async () => {
    const r = await (await get('dueno', '/miembros')).json();
    const ids = (r.miembros as { usuarioId: string; email: string; rol: string }[]).map((m) => m.usuarioId);
    expect(ids).toEqual(expect.arrayContaining([IDS.admin, IDS.contador, IDS.peon]));
    expect(ids).not.toContain(IDS.dueno);
    expect(ids).not.toContain(IDS.dueno2);
  });
});

describe('borrar', () => {
  it('el que lo subió lo borra y el archivo desaparece; otro no puede', async () => {
    const d = await (await subir('admin', JPEG, 'a.jpg')).json();
    const borrar = async (u: Quien) => fetch(`${url}/documentos/${d.id}`, { method: 'DELETE', headers: await cabeceras(u) });
    expect((await borrar('contador')).status).toBe(404);
    expect((await borrar('admin')).status).toBe(204);
    await expect(almacen.leer(`${IDS.biv}/${d.id}`)).rejects.toThrow();
    expect((await borrar('admin')).status).toBe(404);
  });
});

describe('la extensión la decide el servidor', () => {
  it('un PDF llamado factura.hta queda como factura.pdf', async () => {
    const d = await (await subir('dueno', PDF, 'factura.hta')).json();
    expect(d.nombre).toBe('factura.pdf');
    const sinExt = await (await subir('dueno', JPEG, 'potrero')).json();
    expect(sinExt.nombre).toBe('potrero.jpg');
  });
});
