import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';

const SECRETO = 'secreto-app-de-prueba-bien-largo';
let db: Db;
let conDev: Server;
let sinDev: Server;
let url: string;
let urlSinDev: string;

const tokenDe = (usuario: keyof typeof IDS) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' })
  .setSubject(IDS[usuario]).setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(SECRETO));

async function pedir(ruta: string, o: { token?: string; empresa?: string; method?: string; body?: unknown; base?: string } = {}) {
  const r = await fetch(`${o.base ?? url}${ruta}`, {
    method: o.method ?? 'GET',
    headers: {
      ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}),
      ...(o.empresa ? { 'X-Empresa': o.empresa } : {}),
      ...(o.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  const texto = await r.text();
  return { estado: r.status, cuerpo: texto ? JSON.parse(texto) : null };
}

async function escuchar(s: Server): Promise<string> {
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1' });
  await db.transaccion((tx) => tx.query(`insert into notificaciones (empresa_id, usuario_id, tipo, clave, texto) values
    ($1, $2, 'pesa', 'k-peon', 'Toca pesar en Bajo 1'), ($1, $3, 'en_perdida', 'k-dueno', 'A1 en pérdida')`, [IDS.biv, IDS.peon, IDS.dueno]));
  const verificar = crearVerificador({ secreto: SECRETO });
  conDev = crearApp({ db, verificar, devLogin: { secreto: SECRETO } });
  sinDev = crearApp({ db, verificar });
  url = await escuchar(conDev);
  urlSinDev = await escuchar(sinDev);
});

afterAll(async () => {
  await new Promise((r) => conDev.close(r));
  await new Promise((r) => sinDev.close(r));
});

describe('rutas de la app', () => {
  it('quién soy: las fincas del usuario con su puesto', async () => {
    const r = await pedir('/yo', { token: await tokenDe('dueno') });
    expect(r.estado).toBe(200);
    expect(r.cuerpo).toEqual({ usuarioId: IDS.dueno, empresas: [{ empresaId: IDS.biv, nombre: 'BIV', rol: 'dueno' }] });
    expect((await pedir('/yo')).estado).toBe(401);
  });

  it('entrada de desarrollo: da un token que /yo acepta', async () => {
    const r = await pedir('/dev/entrar', { method: 'POST', body: { email: 'peon@prueba.cr' } });
    expect(r.estado).toBe(200);
    expect(r.cuerpo.usuarioId).toBe(IDS.peon);
    const yo = await pedir('/yo', { token: r.cuerpo.token });
    expect(yo.cuerpo.empresas[0].rol).toBe('peon');
    expect((await pedir('/dev/entrar', { method: 'POST', body: { email: 'nadie@prueba.cr' } })).estado).toBe(401);
  });

  it('sin la entrada de desarrollo encendida, la ruta no existe', async () => {
    expect((await pedir('/dev/entrar', { method: 'POST', body: { email: 'peon@prueba.cr' }, base: urlSinDev })).estado).toBe(404);
  });

  it('perfil de la finca con el puesto y los conteos', async () => {
    const r = await pedir('/perfil', { token: await tokenDe('peon'), empresa: IDS.biv });
    expect(r.cuerpo).toMatchObject({ empresaId: IDS.biv, nombre: 'BIV', region: 'pacifico_norte', rol: 'peon', zonas: 12, animalesEnFinca: 1, insumos: 0 });
    expect((await pedir('/perfil', { token: await tokenDe('dueno2'), empresa: IDS.biv })).estado).toBe(403);
    expect((await pedir('/perfil', { token: await tokenDe('peon') })).estado).toBe(400);
  });

  it('notificaciones: cada quien las suyas, y marcar leída', async () => {
    const peon = await tokenDe('peon');
    const r = await pedir('/notificaciones', { token: peon, empresa: IDS.biv });
    expect(r.cuerpo.notificaciones).toEqual([expect.objectContaining({ tipo: 'pesa', texto: 'Toca pesar en Bajo 1', leida: false })]);
    const id = r.cuerpo.notificaciones[0].id;
    expect((await pedir(`/notificaciones/${id}/leida`, { token: peon, empresa: IDS.biv, method: 'POST' })).estado).toBe(204);
    expect((await pedir('/notificaciones', { token: peon, empresa: IDS.biv })).cuerpo.notificaciones[0].leida).toBe(true);
  });

  it('marcar leída una ajena: no encontrada y nada cambia', async () => {
    const delDueno = await db.transaccion(async (tx) => (await tx.query<{ id: string }>(`select id from notificaciones where clave = 'k-dueno'`)).rows[0].id);
    expect((await pedir(`/notificaciones/${delDueno}/leida`, { token: await tokenDe('peon'), empresa: IDS.biv, method: 'POST' })).estado).toBe(404);
    const leida = await db.transaccion(async (tx) => (await tx.query<{ leida_en: string | null }>(`select leida_en from notificaciones where id = $1`, [delDueno])).rows[0].leida_en);
    expect(leida).toBeNull();
  });
});
