import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

const TAREAS = 'secreto-de-tareas-sesiones';
let db: Db;
let servidor: Server;
let url: string;

const servicio = (ruta: string, body?: unknown, secreto = TAREAS) => fetch(`${url}${ruta}`, {
  method: body ? 'POST' : 'GET',
  headers: { Authorization: `Bearer ${secreto}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  servidor = crearApp({ db, verificar: crearVerificador({ secreto: 'secreto-usuarios-sesiones-largo' }), tareasSecreto: TAREAS });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((r) => servidor.close(r));
});

describe('dueño de cada conversación del agente', () => {
  it('se registra y se consulta', async () => {
    const r = await servicio('/sesiones', { sesionId: 'ses-1', empresaId: IDS.biv, usuarioId: IDS.dueno });
    expect(r.status).toBe(200);
    expect(await (await servicio('/sesiones/ses-1')).json()).toEqual({ sesionId: 'ses-1', empresaId: IDS.biv, usuarioId: IDS.dueno });
  });

  it('el primero que la registra se queda con ella', async () => {
    await servicio('/sesiones', { sesionId: 'ses-1', empresaId: IDS.biv, usuarioId: IDS.dueno });
    const otra = await servicio('/sesiones', { sesionId: 'ses-1', empresaId: IDS.biv, usuarioId: IDS.peon });
    expect((await otra.json()).usuarioId).toBe(IDS.dueno);
    expect((await (await servicio('/sesiones/ses-1')).json()).usuarioId).toBe(IDS.dueno);
  });

  it('una sesión desconocida: 404', async () => {
    expect((await servicio('/sesiones/no-existe')).status).toBe(404);
  });

  it('datos inválidos: 400', async () => {
    expect((await servicio('/sesiones', { sesionId: 'ses-2', empresaId: 'x', usuarioId: IDS.dueno })).status).toBe(400);
    expect((await servicio('/sesiones', { empresaId: IDS.biv, usuarioId: IDS.dueno })).status).toBe(400);
  });

  it('sin el secreto de servicio: 401', async () => {
    expect((await servicio('/sesiones/ses-1', undefined, 'otro')).status).toBe(401);
    expect((await servicio('/sesiones', { sesionId: 's', empresaId: IDS.biv, usuarioId: IDS.dueno }, 'otro')).status).toBe(401);
  });

  it('ningún usuario la lee por la base', async () => {
    await servicio('/sesiones', { sesionId: 'ses-1', empresaId: IDS.biv, usuarioId: IDS.dueno });
    const visibles = await db.transaccion(async (tx) => {
      await tx.query(`set local role authenticated`);
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: IDS.dueno, role: 'authenticated' })]);
      return (await tx.query(`select * from sesiones_agente`)).rows.length;
    }).catch((e: Error) => e.message);
    expect(visibles === 0 || /permission denied/.test(String(visibles))).toBe(true);
  });
});
