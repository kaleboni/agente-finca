import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

// La lectura de comedero desde «Anotar en el campo»: entra por la misma ruta y corre la misma herramienta del chat.
const SECRETO = 'secreto-sin-senal-de-prueba-bien-largo';
const HOY = '2026-12-02';
const A_LAS_6 = '2026-12-02T06:00:00-06:00';
let db: Db;
let servidor: Server;
let url: string;

type Quien = 'dueno' | 'admin' | 'peon';
const tokenDe = (u: Quien) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' })
  .setSubject(IDS[u]).setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(SECRETO));
const cabeceras = async (u: Quien) => ({ Authorization: `Bearer ${await tokenDe(u)}`, 'X-Empresa': IDS.biv, 'Content-Type': 'application/json' });
const mandar = async (u: Quien, cuerpo: unknown) => fetch(`${url}/sin-senal/registro`, { method: 'POST', headers: await cabeceras(u), body: JSON.stringify(cuerpo) });
const filas = async <T>(sql: string) => db.transaccion(async (tx) => (await tx.query<T>(sql)).rows);
const comedero = (clave: string, lecturas: Record<string, unknown>[]) => ({ clave, tipo: 'comedero', ocurridoEn: A_LAS_6, datos: { fecha: HOY, lecturas } });

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  servidor = crearApp({ db, verificar: crearVerificador({ secreto: SECRETO }), hoy: () => HOY });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise((r) => servidor.close(r));
});

describe('lectura de comedero sin señal', () => {
  it('entra con el canal sin_senal y la hora; reenviada no se duplica', async () => {
    const r1 = await mandar('admin', comedero('c-1', [{ lectura: 'sobra', sobraPct: 20 }]));
    expect(r1.status).toBe(201);
    expect((await r1.json()).texto).toContain('Comedero del 02/12/2026');
    const r2 = await mandar('admin', comedero('c-1', [{ lectura: 'sobra', sobraPct: 20 }]));
    expect(r2.status).toBe(200);
    expect(await filas(`select lectura, sobra_pct, canal, to_char(ocurrido_en at time zone 'America/Costa_Rica', 'HH24:MI') as hora from lecturas_comedero`))
      .toEqual([{ lectura: 'sobra', sobra_pct: 20, canal: 'sin_senal', hora: '06:00' }]);
    expect(await filas(`select tipo from registros_sin_senal`)).toEqual([{ tipo: 'comedero' }]);
  });

  it('una zona que no es del estabulado se rechaza con las palabras del chat; el peón no anota', async () => {
    const r = await mandar('dueno', comedero('c-2', [{ zona: 'Bajo 1', lectura: 'vacio' }]));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/Bajo 1 no es del estabulado/);
    expect((await mandar('peon', comedero('c-3', [{ lectura: 'vacio' }]))).status).toBe(403);
    expect(await filas(`select 1 from lecturas_comedero`)).toEqual([]);
  });

  it('los datos del campo dicen el tipo de cada zona, para saber cuáles son del estabulado', async () => {
    const d = await (await fetch(`${url}/sin-senal/datos`, { headers: await cabeceras('admin') })).json();
    expect(d.zonas.filter((z: { tipo: string }) => z.tipo === 'estabulado').map((z: { nombre: string }) => z.nombre)).toEqual(['Estabulado']);
  });
});
