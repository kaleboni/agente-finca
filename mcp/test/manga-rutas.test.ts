import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal, zonaId } from './ayuda/db.js';

const SECRETO = 'secreto-manga-de-prueba-bien-largo-de-verdad';
let db: Db;
let servidor: Server;
let url: string;
let bajo1: string;

type Quien = 'dueno' | 'peon' | 'contador' | 'dueno2';
const tokenDe = (u: Quien) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' })
  .setSubject(IDS[u]).setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(SECRETO));
const cabeceras = async (u: Quien) => ({ Authorization: `Bearer ${await tokenDe(u)}`, 'X-Empresa': u === 'dueno2' ? IDS.otra : IDS.biv });
const get = async (u: Quien, ruta: string) => fetch(`${url}${ruta}`, { headers: await cabeceras(u) });
const pesar = async (u: Quien, cuerpo: unknown) => fetch(`${url}/manga/pesa`, {
  method: 'POST', headers: { ...(await cabeceras(u)), 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
});
const cuantasPesas = () => db.transaccion(async (tx) => Number((await tx.query<{ n: string }>(`select count(*) as n from pesajes`)).rows[0].n));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await sembrarAnimal(db, { arete: '101', zona: 'Bajo 1', pesoKg: 300, fecha: '2026-11-01' });
  await sembrarAnimal(db, { arete: '102', zona: 'Bajo 1', pesoKg: 250, fecha: '2026-11-01' });
  await sembrarAnimal(db, { arete: '201', zona: 'Centro', pesoKg: 400, fecha: '2026-11-01' });
  bajo1 = await zonaId(db, IDS.biv, 'Bajo 1');
  servidor = crearApp({ db, verificar: crearVerificador({ secreto: SECRETO }), hoy: () => '2026-11-25' });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise((r) => servidor.close(r));
});

describe('manga', () => {
  it('quien anota ve las zonas con animales y baja la lista de una', async () => {
    const zonas = (await (await get('dueno', '/manga/zonas')).json()).zonas;
    expect(zonas).toEqual(expect.arrayContaining([{ id: bajo1, nombre: 'Bajo 1', cabezas: 2 }, expect.objectContaining({ nombre: 'Centro', cabezas: 1 })]));
    expect(zonas).toHaveLength(2);
    const r = await get('dueno', `/manga/zona/${bajo1}`);
    expect(r.status).toBe(200);
    const d = await r.json();
    expect(d.zona).toEqual({ id: bajo1, nombre: 'Bajo 1' });
    expect(d.animales.map((a: { arete: string }) => a.arete).sort()).toEqual(['101', '102']);
    expect(d.animales.find((a: { arete: string }) => a.arete === '101')).toMatchObject({ tipo: 'Toro', ultimoPesoKg: 300, ultimaFecha: '2026-11-01' });
  });

  it('registra la pesa y con la misma clave no la duplica', async () => {
    const cuerpo = { clave: 'tel-1-abc', zonaId: bajo1, fecha: '2026-11-25', lineas: [{ arete: '101', pesoKg: 324 }, { arete: '102', pesoKg: 262 }] };
    const r1 = await pesar('dueno', cuerpo);
    expect(r1.status).toBe(201);
    const d1 = await r1.json();
    expect(d1.animales).toBe(2);
    expect(d1.pesos.find((p: { arete: string }) => p.arete === '101')).toMatchObject({ pesoKg: 324, diferenciaKg: 24, kgDia: 1 });
    const r2 = await pesar('dueno', cuerpo);
    expect(r2.status).toBe(200);
    expect((await r2.json()).pesajeId).toBe(d1.pesajeId);
    expect(await cuantasPesas()).toBe(1);
    const lista = await (await get('dueno', `/manga/zona/${bajo1}`)).json();
    expect(lista.animales.find((a: { arete: string }) => a.arete === '101')).toMatchObject({ ultimoPesoKg: 324, ultimaFecha: '2026-11-25' });
  });

  it('un arete que no está en la zona: 400 con los desconocidos y nada guardado', async () => {
    const r = await pesar('dueno', { clave: 'tel-2', zonaId: bajo1, fecha: '2026-11-25', lineas: [{ arete: '101', pesoKg: 320 }, { arete: '201', pesoKg: 410 }, { arete: '999', pesoKg: 300 }] });
    expect(r.status).toBe(400);
    const d = await r.json();
    expect(d.desconocidos).toEqual(['201', '999']);
    expect(d.error).toContain('no están en Bajo 1');
    expect(await cuantasPesas()).toBe(0);
  });

  it('pedido mal formado: 400', async () => {
    expect((await pesar('dueno', { clave: '', zonaId: bajo1, fecha: '2026-11-25', lineas: [{ arete: '101', pesoKg: 320 }] })).status).toBe(400);
    expect((await pesar('dueno', { clave: 'x', zonaId: bajo1, fecha: '25/11/2026', lineas: [{ arete: '101', pesoKg: 320 }] })).status).toBe(400);
    expect((await pesar('dueno', { clave: 'x', zonaId: bajo1, fecha: '2026-11-25', lineas: [{ arete: '101', pesoKg: -1 }] })).status).toBe(400);
    expect((await pesar('dueno', { clave: 'x', zonaId: bajo1, fecha: '2026-11-25', lineas: [] })).status).toBe(400);
  });

  it('el contador y el peón no pesan: 403 y nada guardado', async () => {
    expect((await get('peon', '/manga/zonas')).status).toBe(403);
    expect((await get('contador', '/manga/zonas')).status).toBe(403);
    const r = await pesar('contador', { clave: 'c', zonaId: bajo1, fecha: '2026-11-25', lineas: [{ arete: '101', pesoKg: 320 }] });
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe('Su puesto no registra pesas.');
    expect(await cuantasPesas()).toBe(0);
  });

  it('otra finca no ve ni pesa en esa zona: 404', async () => {
    expect((await get('dueno2', `/manga/zona/${bajo1}`)).status).toBe(404);
    expect((await pesar('dueno2', { clave: 'y', zonaId: bajo1, fecha: '2026-11-25', lineas: [{ arete: '101', pesoKg: 320 }] })).status).toBe(404);
    expect(await cuantasPesas()).toBe(0);
  });
});
