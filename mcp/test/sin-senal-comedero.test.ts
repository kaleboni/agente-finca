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

  it('una lectura vieja mandada sin señal no pisa una más nueva; una más nueva sí reemplaza', async () => {
    // A las 6 en el teléfono (sin señal) y a las 7 otra vez: vale la de las 7.
    expect((await mandar('admin', comedero('c-6', [{ lectura: 'vacio' }]))).status).toBe(201);
    const a7 = await mandar('admin', { ...comedero('c-7', [{ lectura: 'justo' }]), ocurridoEn: '2026-12-02T07:00:00-06:00' });
    expect((await a7.json()).texto).toMatch(/Reemplacé la lectura que ya había de ese día: Estabulado \(antes: vacío\)/);
    // La de las 6:30 llega tarde: no cambia nada y lo dice.
    const tarde = await mandar('admin', { ...comedero('c-630', [{ lectura: 'sobra', sobraPct: 30 }]), ocurridoEn: '2026-12-02T06:30:00-06:00' });
    expect(tarde.status).toBe(201);
    expect((await tarde.json()).texto).toMatch(/No cambié la lectura de Estabulado \(se quedó: justo; la que llegó decía: con sobra \(30 %\)\): ya había una anotada más tarde/);
    expect(await filas(`select lectura, to_char(ocurrido_en at time zone 'America/Costa_Rica', 'HH24:MI') as hora from lecturas_comedero`))
      .toEqual([{ lectura: 'justo', hora: '07:00' }]);
  });

  it('lo anotado en el chat (más tarde) no lo pisa la lectura del teléfono que llega después', async () => {
    // El chat anota «ahora» (después de las 6 de esa mañana); el teléfono manda la de las 6 cuando vuelve la señal.
    await db.transaccion(async (tx) => {
      const zona = (await tx.query<{ id: string }>(`select id from zonas where empresa_id = $1 and nombre = 'Estabulado'`, [IDS.biv])).rows[0].id;
      await tx.query(`insert into lecturas_comedero (empresa_id, fecha, zona_id, lectura) values ($1, $2, $3, 'justo')`, [IDS.biv, HOY, zona]);
    });
    const r = await mandar('admin', comedero('c-8', [{ lectura: 'vacio' }]));
    expect(r.status).toBe(201);
    expect((await r.json()).texto).toMatch(/No cambié la lectura de Estabulado/);
    expect(await filas(`select lectura from lecturas_comedero`)).toEqual([{ lectura: 'justo' }]);
  });

  it('dos envíos a la vez de la misma zona y día: ninguno queda rechazado, queda una sola lectura', async () => {
    const [a, b] = await Promise.all([
      mandar('admin', comedero('c-9', [{ lectura: 'vacio' }])),
      mandar('dueno', { ...comedero('c-10', [{ lectura: 'justo' }]), ocurridoEn: '2026-12-02T06:05:00-06:00' }),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(await filas(`select lectura from lecturas_comedero`)).toEqual([{ lectura: 'justo' }]);
  });

  it('sin la migración: la lectura queda rechazada (400, no 500) y lo demás se sigue guardando', async () => {
    await db.transaccion((tx) => tx.query(`drop table lecturas_comedero cascade`));
    const r = await mandar('admin', comedero('c-11', [{ lectura: 'vacio' }]));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/^No se guardó: el servidor todavía no tiene lista esta parte .*lo demás se sigue mandando\.$/);
    expect(await filas(`select 1 from registros_sin_senal`)).toEqual([]);
    const nota = await mandar('admin', { clave: 'n-1', tipo: 'nota', ocurridoEn: A_LAS_6, datos: { texto: 'Revisar la cerca del Bajo 1' } });
    expect(nota.status).toBe(201);
  });

  it('los datos del campo dicen el tipo de cada zona, para saber cuáles son del estabulado', async () => {
    const d = await (await fetch(`${url}/sin-senal/datos`, { headers: await cabeceras('admin') })).json();
    expect(d.zonas.filter((z: { tipo: string }) => z.tipo === 'estabulado').map((z: { nombre: string }) => z.nombre)).toEqual(['Estabulado']);
  });
});
