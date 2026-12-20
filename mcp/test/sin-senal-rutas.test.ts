import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, zonaId } from './ayuda/db.js';
import { llamar as llamarEn } from './ayuda/mcp.js';

const SECRETO = 'secreto-sin-senal-de-prueba-bien-largo';
const HOY = '2026-12-02';
const A_LAS_640 = '2026-12-02T06:40:00-06:00';
let db: Db;
let servidor: Server;
let url: string;

type Quien = 'dueno' | 'admin' | 'peon' | 'contador';
const tokenDe = (u: Quien) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' })
  .setSubject(IDS[u]).setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(SECRETO));
const cabeceras = async (u: Quien) => ({ Authorization: `Bearer ${await tokenDe(u)}`, 'X-Empresa': IDS.biv, 'Content-Type': 'application/json' });
const mandar = async (u: Quien, cuerpo: unknown) => fetch(`${url}/sin-senal/registro`, { method: 'POST', headers: await cabeceras(u), body: JSON.stringify(cuerpo) });
const datosDe = async (u: Quien) => fetch(`${url}/sin-senal/datos`, { headers: await cabeceras(u) });
const llamar = (h: string, args: Record<string, unknown>) => llamarEn(db, 'dueno', h, args, HOY);
const filas = async <T>(sql: string, params: unknown[] = []) => db.transaccion(async (tx) => (await tx.query<T>(sql, params)).rows);
const cuantos = async (tabla: string) => Number((await filas<{ n: string }>(`select count(*) as n from ${tabla}`))[0].n);

const ivermectina = (clave: string, extra: Record<string, unknown> = {}) => ({
  clave, tipo: 'tratamiento', ocurridoEn: A_LAS_640,
  datos: { fecha: HOY, aplicaciones: [{ aretes: ['5560', '5561'], productos: [{ producto: 'Ivermectina', cantidad: 10, unidad: 'cc', retiroDias: 35 }], motivo: 'rutina' }], ...extra },
});

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await llamarEn(db, 'dueno', 'registrar_compra', {
    fecha: '2026-10-01', subasta: 'Kiko Alfaro', numeroFactura: 'KA-1', zona: 'Bajo 1',
    animales: ['5560', '5561', '5562'].map((arete) => ({ arete, tipo: 'Toro', pesoKg: 300, precioKg: 1500 })),
  }, '2026-10-01');
  servidor = crearApp({ db, verificar: crearVerificador({ secreto: SECRETO }), hoy: () => HOY });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise((r) => servidor.close(r));
});

describe('anotado sin señal', () => {
  it('un tratamiento entra con el canal sin_senal, la hora en que pasó y la auditoría; mandado dos veces no se duplica', async () => {
    const r1 = await mandar('admin', ivermectina('tel-1'));
    expect(r1.status).toBe(201);
    const d1 = await r1.json();
    expect(d1.repetido).toBe(false);
    expect(d1.texto).toContain('Tratamientos del 02/12/2026 anotados.');
    const trat = await filas<{ canal: string; ocurrido: string; fecha: string }>(
      `select canal, to_char(ocurrido_en at time zone 'America/Costa_Rica', 'YYYY-MM-DD HH24:MI') as ocurrido, fecha::text from tratamientos`);
    expect(trat).toHaveLength(2);
    expect(trat.every((t) => t.canal === 'sin_senal' && t.ocurrido === '2026-12-02 06:40' && t.fecha === HOY)).toBe(true);
    const audit = await filas<{ canal: string; ocurrido: string | null }>(
      `select canal, despues ->> 'ocurrido_en' as ocurrido from auditoria where tabla = 'tratamientos'`);
    expect(audit).toHaveLength(2);
    expect(audit.every((a) => a.canal === 'sin_senal' && a.ocurrido !== null)).toBe(true);

    const r2 = await mandar('admin', ivermectina('tel-1'));
    expect(r2.status).toBe(200);
    const d2 = await r2.json();
    expect(d2.repetido).toBe(true);
    expect(d2.texto).toBe(d1.texto);
    expect(await cuantos('tratamientos')).toBe(2);
    expect(await cuantos('registros_sin_senal')).toBe(1);
  });

  it('lo anotado desde el chat sigue sin hora de campo', async () => {
    await llamar('anotar_nota', { texto: 'Revisar la cerca del Bajo 2', fecha: HOY });
    expect(await filas(`select canal, ocurrido_en from notas`)).toEqual([{ canal: 'prueba', ocurrido_en: null }]);
  });

  it('un movimiento, una muerte y una nota también entran, con su hora', async () => {
    expect((await mandar('dueno', { clave: 'm-1', tipo: 'movimiento', ocurridoEn: A_LAS_640, datos: { aretes: ['5560'], zona: 'Centro', fecha: HOY } })).status).toBe(201);
    const muerte = await mandar('dueno', { clave: 'd-1', tipo: 'muerte', ocurridoEn: '2026-12-02T09:15:00-06:00', datos: { arete: '5562', fecha: HOY, motivo: 'Culebra' } });
    expect(muerte.status).toBe(201);
    expect((await muerte.json()).texto).toContain('Registré la muerte de 5562');
    expect((await mandar('dueno', { clave: 'n-1', tipo: 'nota', ocurridoEn: A_LAS_640, datos: { texto: 'El bebedero del Centro gotea', fecha: HOY, zona: 'Centro' } })).status).toBe(201);

    const movs = await filas<{ motivo: string; canal: string; hora: string }>(
      `select motivo, canal, to_char(ocurrido_en at time zone 'America/Costa_Rica', 'HH24:MI') as hora from movimientos where canal = 'sin_senal' order by creado_en`);
    expect(movs).toEqual([{ motivo: 'traslado', canal: 'sin_senal', hora: '06:40' }, { motivo: 'muerte', canal: 'sin_senal', hora: '09:15' }]);
    expect(await filas(`select canal, to_char(ocurrido_en at time zone 'America/Costa_Rica', 'HH24:MI') as hora from defunciones`))
      .toEqual([{ canal: 'sin_senal', hora: '09:15' }]);
    expect(await filas(`select texto, canal from notas`)).toEqual([{ texto: 'El bebedero del Centro gotea', canal: 'sin_senal' }]);
    expect((await filas<{ tipo: string }>(`select tipo from registros_sin_senal order by creado_en`)).map((f) => f.tipo)).toEqual(['movimiento', 'muerte', 'nota']);
  });

  it('rechaza lo mismo que la herramienta del chat, con las mismas palabras, y no guarda nada', async () => {
    await llamar('registrar_muerte', { arete: '5561', fecha: HOY });
    const casos: { tipo: string; herramienta: string; datos: Record<string, unknown> }[] = [
      { tipo: 'movimiento', herramienta: 'mover_animales', datos: { aretes: ['5561'], zona: 'Centro', fecha: HOY } },
      { tipo: 'movimiento', herramienta: 'mover_animales', datos: { aretes: ['5560'], zona: 'Bajo 1', fecha: HOY } },
      { tipo: 'muerte', herramienta: 'registrar_muerte', datos: { arete: '9999', fecha: HOY } },
      { tipo: 'tratamiento', herramienta: 'registrar_tratamiento', datos: { fecha: HOY, aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Producto nuevo' }] }] } },
      { tipo: 'nota', herramienta: 'anotar_nota', datos: { texto: 'algo', fecha: HOY, zona: 'Zona que no existe' } },
    ];
    const antes = { movimientos: await cuantos('movimientos'), tratamientos: await cuantos('tratamientos'), notas: await cuantos('notas') };
    for (const [i, c] of casos.entries()) {
      const chat = await llamar(c.herramienta, c.datos);
      expect(chat.error).toBe(true);
      const r = await mandar('dueno', { clave: `rechazo-${i}`, tipo: c.tipo, ocurridoEn: A_LAS_640, datos: c.datos });
      expect(r.status).toBe(400);
      expect((await r.json()).error).toBe(chat.texto);
    }
    expect({ movimientos: await cuantos('movimientos'), tratamientos: await cuantos('tratamientos'), notas: await cuantos('notas') }).toEqual(antes);
    expect(await cuantos('registros_sin_senal')).toBe(0);
  });

  it('un rechazo corregido se manda con la misma clave', async () => {
    const mal = { clave: 'tel-9', tipo: 'movimiento', ocurridoEn: A_LAS_640, datos: { aretes: ['5560', '7777'], zona: 'Centro', fecha: HOY } };
    expect((await mandar('dueno', mal)).status).toBe(400);
    const bien = await mandar('dueno', { ...mal, datos: { ...mal.datos, aretes: ['5560'] } });
    expect(bien.status).toBe(201);
    expect(await cuantos('registros_sin_senal')).toBe(1);
  });

  it('pedidos mal formados: 400 sin guardar nada', async () => {
    const base = ivermectina('x');
    const malos = [
      { ...base, clave: '' },
      { ...base, tipo: 'venta' },
      { ...base, ocurridoEn: '2026-12-02' },
      { ...base, ocurridoEn: new Date(Date.now() + 3_600_000).toISOString() },
      { ...base, ocurridoEn: '2026-12-01T23:30:00-06:00' },
      { ...base, datos: { fecha: HOY, aplicaciones: [] } },
      { ...base, datos: 'nada' },
    ];
    for (const m of malos) expect((await mandar('dueno', m)).status).toBe(400);
    const futura = await (await mandar('dueno', malos[3])).json();
    expect(futura.error).toContain('futura');
    expect(await cuantos('tratamientos')).toBe(0);
  });

  it('el peón y el contador no anotan ni bajan los datos del campo: 403', async () => {
    for (const u of ['peon', 'contador'] as const) {
      expect((await datosDe(u)).status).toBe(403);
      const r = await mandar(u, ivermectina(`no-${u}`));
      expect(r.status).toBe(403);
      expect((await r.json()).error).toBe('Su puesto no anota en el campo.');
    }
    expect(await cuantos('tratamientos')).toBe(0);
  });

  it('los datos para trabajar sin señal: todas las zonas activas, medicamentos con su retiro y aretes con su zona', async () => {
    await mandar('admin', ivermectina('tel-1'));
    const r = await datosDe('admin');
    expect(r.status).toBe(200);
    const d = await r.json();
    const bajo1 = await zonaId(db, IDS.biv, 'Bajo 1');
    expect(d.zonas.map((z: { nombre: string }) => z.nombre)).toEqual(expect.arrayContaining(['Bajo 1', 'Bajo 2', 'Centro']));
    expect(d.medicamentos).toEqual([{ nombre: 'Ivermectina', retiroDias: 35 }]);
    expect(d.animales).toEqual(['5560', '5561', '5562'].map((arete) => ({ arete, tipo: 'Toro', zonaId: bajo1 })));
  });
});
