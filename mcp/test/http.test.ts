import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';

const SECRETO = 'secreto-http-de-prueba-bien-largo';
let db: Db;
let servidor: Server;
let url: string;

const tokenDe = (usuario: keyof typeof IDS) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' })
  .setSubject(IDS[usuario]).setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(SECRETO));

const SECRETO_AGENTE = 'secreto-del-agente-http-bien-largo';
const tokenDelAgente = (usuario: keyof typeof IDS) => new SignJWT({}).setProtectedHeader({ alg: 'HS256' })
  .setSubject(IDS[usuario]).setIssuer('agente-finca').setAudience('finca-mcp').setExpirationTime('5m')
  .sign(new TextEncoder().encode(SECRETO_AGENTE));

async function clienteHttp(token: string, empresa: string, canal = 'app', extra: Record<string, string> = {}): Promise<Client> {
  const c = new Client({ name: 'prueba-http', version: '0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}`, 'X-Empresa': empresa, 'X-Canal': canal, ...extra } },
  }));
  return c;
}

const INICIO = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '0' } } });
const post = (headers: Record<string, string>, body = INICIO) => fetch(`${url}/mcp`, {
  method: 'POST', body, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
});

beforeAll(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1', precioKg: 1500 });
  servidor = crearApp({ db, verificar: crearVerificador({ secreto: SECRETO, agenteSecreto: SECRETO_AGENTE }), hoy: () => '2026-12-20' });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => servidor.close(r));
});

describe('servidor HTTP', () => {
  it('salud', async () => {
    const r = await fetch(`${url}/salud`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });

  it('sin token: 401', async () => {
    const r = await post({ 'X-Empresa': IDS.biv });
    expect(r.status).toBe(401);
    expect((await r.json()).error).toMatch(/token/i);
  });

  it('token inválido: 401', async () => {
    expect((await post({ Authorization: 'Bearer basura', 'X-Empresa': IDS.biv })).status).toBe(401);
  });

  it('empresa ajena: 403', async () => {
    const r = await post({ Authorization: `Bearer ${await tokenDe('dueno2')}`, 'X-Empresa': IDS.biv });
    expect(r.status).toBe(403);
  });

  it('sin empresa o con un canal que no existe: 400', async () => {
    const token = await tokenDe('dueno');
    expect((await post({ Authorization: `Bearer ${token}` })).status).toBe(400);
    expect((await post({ Authorization: `Bearer ${token}`, 'X-Empresa': IDS.biv, 'X-Canal': 'fax' })).status).toBe(400);
  });

  it('JSON roto: 400', async () => {
    const r = await post({ Authorization: `Bearer ${await tokenDe('dueno')}`, 'X-Empresa': IDS.biv }, '{no es json');
    expect(r.status).toBe(400);
  });

  it('GET a /mcp: 405', async () => {
    expect((await fetch(`${url}/mcp`)).status).toBe(405);
  });

  it('el dueño lista y llama herramientas por HTTP', async () => {
    const c = await clienteHttp(await tokenDe('dueno'), IDS.biv);
    expect((await c.listTools()).tools.map((t) => t.name)).toContain('resumen_finca');
    const r = await c.callTool({ name: 'resumen_finca', arguments: {} });
    expect(r.structuredContent).toMatchObject({ enFinca: 1, inversionTotal: 450000 });
    await c.close();
  });

  it('el peón por HTTP no recibe herramientas de dinero', async () => {
    const c = await clienteHttp(await tokenDe('peon'), IDS.biv);
    const nombres = (await c.listTools()).tools.map((t) => t.name);
    expect(nombres).toContain('mover_animales');
    expect(nombres).not.toContain('rentabilidad');
    await c.close();
  });

  it('el canal llega hasta la huella', async () => {
    const c = await clienteHttp(await tokenDe('peon'), IDS.biv, 'whatsapp');
    const r = await c.callTool({ name: 'mover_animales', arguments: { aretes: ['A1'], zona: 'Bajo 2', fecha: '2026-12-01' } });
    expect(r.isError).toBeFalsy();
    await c.close();
    const canal = await db.transaccion(async (tx) => (await tx.query<{ canal: string }>(
      `select canal from movimientos where motivo = 'traslado'`)).rows[0].canal);
    expect(canal).toBe('whatsapp');
  });

  it('el agente habla por el usuario y la huella guarda la conversación', async () => {
    const c = await clienteHttp(await tokenDelAgente('peon'), IDS.biv, 'app', { 'X-Conversacion': 'ses-123' });
    const nombres = (await c.listTools()).tools.map((t) => t.name);
    expect(nombres).not.toContain('rentabilidad');
    const r = await c.callTool({ name: 'mover_animales', arguments: { aretes: ['A1'], zona: 'Bajo 1', fecha: '2026-12-02' } });
    expect(r.isError).toBeFalsy();
    await c.close();
    const huella = await db.transaccion(async (tx) => (await tx.query<{ usuario_id: string; conversacion: string | null }>(
      `select usuario_id, conversacion from auditoria where tabla = 'movimientos' and accion = 'INSERT' order by id desc limit 1`)).rows[0]);
    expect(huella).toEqual({ usuario_id: IDS.peon, conversacion: 'ses-123' });
  });
});
