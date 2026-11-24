import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { hoyCR } from '../src/fechas.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { herramientasDe, llamar } from './ayuda/mcp.js';

const SECRETO = 'secreto-consumo-de-prueba-bien-largo';
const TAREAS = 'secreto-de-tareas-consumo';
let db: Db;
let servidor: Server;
let url: string;

const tokenDe = (u: keyof typeof IDS) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' })
  .setSubject(IDS[u]).setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(SECRETO));

const servicio = (ruta: string, body?: unknown) => fetch(`${url}${ruta}`, {
  method: body ? 'POST' : 'GET',
  headers: { Authorization: `Bearer ${TAREAS}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

/** Un registro de consumo de Opus 5.5 que cuesta `usd` dólares (solo tokens de entrada, a $4 el millón). */
const registro = (clave: string, usd: number, empresaId: string = IDS.biv) => ({
  empresaId, usuarioId: IDS.dueno, sesionId: 'ses-1', modelo: 'claude-opus-5-5', clave,
  uso: { inputTokens: Math.round((usd / 4) * 1_000_000), outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
});

const avisosDeConsumo = () => db.transaccion(async (tx) => (await tx.query<{ clave: string }>(
  `select clave from notificaciones where tipo = 'consumo_ia' and usuario_id = $1 order by clave`, [IDS.dueno])).rows.map((r) => r.clave));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await db.transaccion((tx) => tx.query(`update empresas set tope_ia_usd = 10 where id = $1`, [IDS.biv]));
  servidor = crearApp({ db, verificar: crearVerificador({ secreto: SECRETO }), tareasSecreto: TAREAS, hoy: hoyCR });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((r) => servidor.close(r));
});

describe('consumo de IA', () => {
  it('la misma llamada registrada dos veces cuenta una sola vez', async () => {
    expect((await servicio('/consumo', registro('k1', 2))).status).toBe(200);
    expect((await servicio('/consumo', registro('k1', 2))).status).toBe(200);
    const estado = await (await servicio(`/consumo/estado?empresa=${IDS.biv}`)).json();
    expect(estado).toMatchObject({ costoMes: 2, topeUsd: 10, porcentaje: 20, nivel: 'normal' });
  });

  it('al 80 % el dueño recibe un aviso, una sola vez; al tope, otro', async () => {
    await servicio('/consumo', registro('k1', 8.1));
    expect(await avisosDeConsumo()).toHaveLength(1);
    await servicio('/consumo', registro('k2', 0.5));
    expect(await avisosDeConsumo()).toHaveLength(1);
    await servicio('/consumo', registro('k3', 2));
    expect(await avisosDeConsumo()).toHaveLength(2);
    await servicio('/consumo', registro('k4', 1));
    expect(await avisosDeConsumo()).toHaveLength(2);
    expect((await (await servicio(`/consumo/estado?empresa=${IDS.biv}`)).json()).nivel).toBe('tope');
  });

  it('sin tope configurado, nunca avisa', async () => {
    await servicio('/consumo', registro('k1', 50, IDS.otra));
    expect((await (await servicio(`/consumo/estado?empresa=${IDS.otra}`)).json())).toMatchObject({ nivel: 'normal', porcentaje: null });
  });

  it('sin el secreto de servicio, nada', async () => {
    const r = await fetch(`${url}/consumo`, { method: 'POST', body: JSON.stringify(registro('k1', 1)), headers: { 'Content-Type': 'application/json' } });
    expect(r.status).toBe(401);
  });

  it('el dueño ve su consumo en la app; el peón no', async () => {
    await servicio('/consumo', registro('k1', 3.2));
    const mio = async (u: keyof typeof IDS) => fetch(`${url}/consumo/mio`, { headers: { Authorization: `Bearer ${await tokenDe(u)}`, 'X-Empresa': IDS.biv } });
    const d = await mio('dueno');
    expect(d.status).toBe(200);
    expect(await d.json()).toMatchObject({ costoMes: 3.2, topeUsd: 10, porcentaje: 32, nivel: 'normal' });
    expect((await mio('peon')).status).toBe(403);
  });

  it('la herramienta consumo_ia es solo del dueño', async () => {
    await servicio('/consumo', registro('k1', 3.2));
    expect(await herramientasDe(db, 'admin')).not.toContain('consumo_ia');
    const r = await llamar(db, 'dueno', 'consumo_ia', {}, hoyCR());
    expect(r.datos).toMatchObject({ costoUsd: 3.2, topeUsd: 10, porcentaje: 32, nivel: 'normal', porModelo: [{ modelo: 'claude-opus-5-5', costoUsd: 3.2 }] });
  });

  it('el proveedor ve el consumo de todas las fincas, sin sus datos de negocio', async () => {
    await servicio('/consumo', registro('k1', 3.2));
    const r = await (await servicio(`/consumo/resumen?mes=${hoyCR().slice(0, 7)}`)).json();
    expect(r.empresas).toEqual(expect.arrayContaining([
      expect.objectContaining({ empresaId: IDS.biv, nombre: 'BIV', costoUsd: 3.2, topeUsd: 10, conversaciones: 1 }),
      expect.objectContaining({ empresaId: IDS.otra, costoUsd: 0 }),
    ]));
  });
});
