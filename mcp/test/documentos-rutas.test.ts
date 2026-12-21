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
import { comoUsuario } from '../src/db/sesion.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { claveDe, xmlFactura, xmlRespuesta } from './ayuda/hacienda.js';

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
    expect((await r.json()).error).toBe('Solo se aceptan fotos (JPG, PNG, WebP), PDF y facturas electrónicas de Hacienda (XML).');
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

describe('facturas electrónicas (XML de Hacienda)', () => {
  const xml = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>;

  it('se aceptan: quedan como factura de plata, con nota para buscarlas y el resumen de lo que dicen', async () => {
    const r = await subir('dueno', xml(xmlFactura()), 'FE-123.XML');
    expect(r.status).toBe(201);
    const d = await r.json();
    expect(d).toMatchObject({ nombre: 'FE-123.xml', tipo: 'factura_gasto', mime: 'application/xml' });
    expect(d.hacienda).toMatchObject({
      clase: 'comprobante', tipo: 'Factura electrónica', consecutivo: '00100001010000000123', emisor: 'Agroveterinaria La Prueba S.A.',
      moneda: 'CRC', total: 176360, totalCrc: 176360, registrada: null,
    });
    expect(await lista('dueno', '?texto=la%20prueba')).toEqual(['FE-123.xml']);
    const detalle = await (await get('dueno', `/documentos/${d.id}`)).json();
    expect(detalle.nota).toBe('Factura electrónica 00100001010000000123 de Agroveterinaria La Prueba S.A.');
    expect(detalle.hacienda.lineas).toEqual([
      { numero: 1, descripcion: 'Concentrado para ganado 46 kg', cantidad: 10, unidad: 'Unid', total: 151500 },
      { numero: 2, descripcion: 'Desparasitante inyectable 500 ml', cantidad: 1, unidad: 'Unid', total: 24860 },
    ]);
  });

  it('el archivo se descarga y no puede correr nada en el navegador', async () => {
    const d = await (await subir('dueno', xml(xmlFactura()), 'f.xml')).json();
    const a = await get('dueno', `/documentos/${d.id}/archivo`);
    expect(a.headers.get('content-type')).toBe('application/xml');
    expect(a.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(a.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(await a.text()).toBe(xmlFactura());
  });

  it('otros XML no: ni de otra cosa, ni con DOCTYPE, ni alterados; y el peón no sube facturas', async () => {
    const otro = await subir('dueno', xml('<?xml version="1.0"?><Pedido/>'), 'pedido.xml');
    expect(otro.status).toBe(415);
    expect((await otro.json()).error).toBe('Ese XML no es una factura electrónica de Hacienda.');
    const bomba = await subir('dueno', xml('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY b "c">]><FacturaElectronica>&b;</FacturaElectronica>'), 'b.xml');
    expect(bomba.status).toBe(415);
    expect((await bomba.json()).error).toMatch(/DOCTYPE/);
    const alterada = await subir('dueno', xml(xmlFactura({ clave: claveDe({ numero: 999 }) })), 'a.xml');
    expect(alterada.status).toBe(415);
    expect((await alterada.json()).error).toMatch(/no cuadra con el consecutivo/);
    const peon = await subir('peon', xml(xmlFactura()), 'f.xml');
    expect(peon.status).toBe(403);
    expect((await peon.json()).error).toBe('Las facturas electrónicas las suben el dueño, el administrador o el contador.');
    expect(await lista('dueno')).toEqual([]);
  });

  it('la respuesta de Hacienda de una factura ya registrada queda guardada con ella', async () => {
    const clave = claveDe({});
    await comoUsuario(db, { usuarioId: IDS.dueno, canal: 'prueba' }, (tx) => tx.query(
      `insert into facturas_electronicas (empresa_id, clave, tipo, version, consecutivo, fecha_emision, emisor_nombre, emisor_cedula, moneda, tipo_cambio, total, lineas, documento_id)
       values ($1, $2, 'factura', '4.4', '00100001010000000123', now(), 'Agro', '3101999999', 'CRC', 1, 176360, '[]', gen_random_uuid())`, [IDS.biv, clave]));
    const r = await subir('dueno', xml(xmlRespuesta(clave, 'rechazado')), 'respuesta.xml');
    expect(r.status).toBe(201);
    const d = await r.json();
    expect(d.hacienda).toMatchObject({ clase: 'respuesta', estadoHacienda: 'rechazado', registrada: { el: expect.stringMatching(/^\d{2}\/\d{2}\/\d{4}$/), como: 'sin registros' } });
    const [f] = (await db.transaccion((tx) => tx.query<{ estado: string; doc: string; detalle: string }>(
      `select estado_hacienda as estado, respuesta_documento_id::text as doc, detalle_hacienda as detalle from facturas_electronicas`))).rows;
    expect(f).toMatchObject({ estado: 'rechazado', doc: d.id });
    expect(f.detalle).toMatch(/errores en el total/);
  });
});
