import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ForbiddenError, UnauthenticatedError } from 'eve/channels/auth';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { autenticarConMcp, limpiarCache } from '../agent/lib/identidad.js';

const BIV = '00000000-0000-0000-0000-0000000000e1';
const OTRA = '00000000-0000-0000-0000-0000000000e2';
const PEON = '00000000-0000-0000-0000-0000000000a4';
let servidor: Server;
let llamadasYo = 0;

beforeAll(async () => {
  servidor = createServer((req, res) => {
    if (req.url === '/yo') {
      llamadasYo++;
      if (req.headers.authorization === 'Bearer tok-peon') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ usuarioId: PEON, empresas: [{ empresaId: BIV, nombre: 'BIV', rol: 'peon' }] }));
        return;
      }
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'La sesión no es válida o ya venció.' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  process.env.MCP_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => servidor.close(r));
});

beforeEach(() => {
  llamadasYo = 0;
  limpiarCache();
});

const pedido = (h: Record<string, string>) => new Request('http://agente/eve/v1/session', { method: 'POST', headers: h });

describe('el canal web sabe quién es el usuario', () => {
  it('token bueno y finca propia: entra con su puesto', async () => {
    const ctx = await autenticarConMcp(pedido({ Authorization: 'Bearer tok-peon', 'X-Empresa': BIV }));
    expect(ctx).toEqual({
      authenticator: 'finca', principalId: PEON, principalType: 'user',
      attributes: { empresaId: BIV, empresaNombre: 'BIV', rol: 'peon' },
    });
  });

  it('sin token: 401', async () => {
    await expect(autenticarConMcp(pedido({ 'X-Empresa': BIV }))).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it('token vencido (el MCP dice 401): 401', async () => {
    await expect(autenticarConMcp(pedido({ Authorization: 'Bearer tok-vencido', 'X-Empresa': BIV }))).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it('una finca ajena o sin finca: 403, antes de cualquier llamada al modelo', async () => {
    await expect(autenticarConMcp(pedido({ Authorization: 'Bearer tok-peon', 'X-Empresa': OTRA }))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(autenticarConMcp(pedido({ Authorization: 'Bearer tok-peon' }))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('dentro de 60 s no vuelve a preguntar al MCP; después sí', async () => {
    let ahora = 1_000_000;
    const reloj = { ahora: () => ahora };
    const h = { Authorization: 'Bearer tok-peon', 'X-Empresa': BIV };
    await autenticarConMcp(pedido(h), reloj);
    ahora += 59_000;
    await autenticarConMcp(pedido(h), reloj);
    expect(llamadasYo).toBe(1);
    ahora += 2_000;
    await autenticarConMcp(pedido(h), reloj);
    expect(llamadasYo).toBe(2);
  });
});
