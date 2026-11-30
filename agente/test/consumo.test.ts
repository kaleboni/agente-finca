import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nivelDeEmpresa, registroDeUso } from '../agent/lib/consumo.js';
import { modeloPara } from '../agent/lib/modelo.js';

const BIV = '00000000-0000-0000-0000-0000000000e1';
const DUENO = '00000000-0000-0000-0000-0000000000a1';
const uso = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 600, cacheWriteTokens: 100 };
const ctx = (attributes?: Record<string, unknown>) => ({
  session: { id: 'ses-9', auth: { current: { principalId: DUENO, attributes } } },
  occurrence: { idempotencyKey: 'occ-abc' },
});

describe('registro de uso', () => {
  it('con la finca y el usuario de la sesión y la clave de la ocurrencia', () => {
    expect(registroDeUso({ usage: uso }, ctx({ empresaId: BIV }), 'claude-opus-5-5')).toEqual({
      empresaId: BIV, usuarioId: DUENO, sesionId: 'ses-9', modelo: 'claude-opus-5-5', clave: 'occ-abc',
      // eve cuenta la caché dentro de inputTokens; el MCP la cobra aparte, así que va solo la entrada nueva
      uso: { inputTokens: 300, outputTokens: 200, cacheReadTokens: 600, cacheWriteTokens: 100 },
    });
  });

  it('sin finca en la sesión, nada', () => {
    expect(registroDeUso({ usage: uso }, ctx(), 'claude-opus-5-5')).toBeNull();
    expect(registroDeUso({ usage: uso }, { ...ctx(), session: { id: 's', auth: { current: null } } }, 'claude-opus-5-5')).toBeNull();
  });
});

describe('modelo según el consumo del mes', () => {
  let servidor: Server;
  let nivel = 'tope';
  beforeAll(async () => {
    process.env.TAREAS_SECRETO = 'secreto-tareas-de-prueba';
    servidor = createServer((req, res) => {
      if (req.url === `/consumo/estado?empresa=${BIV}` && req.headers.authorization === 'Bearer secreto-tareas-de-prueba') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ nivel, porcentaje: 100, costoMes: 10, topeUsd: 10 }));
        return;
      }
      res.writeHead(500);
      res.end();
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    process.env.MCP_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => servidor.close(r));
  });

  it('al tope, Haiku', async () => {
    nivel = 'tope';
    const n = await nivelDeEmpresa(BIV);
    expect(n).toBe('tope');
    expect(modeloPara(n)).toBe('claude-haiku-5-5');
  });

  it('en aviso, el modelo base', async () => {
    nivel = 'aviso';
    expect(modeloPara(await nivelDeEmpresa(BIV))).toBe('claude-sonnet-5-5');
  });

  it('si el MCP no responde, el modelo base', async () => {
    expect(await nivelDeEmpresa('00000000-0000-0000-0000-0000000000e9')).toBe('normal');
    const antes = process.env.MCP_URL;
    process.env.MCP_URL = 'http://127.0.0.1:9';
    expect(modeloPara(await nivelDeEmpresa(BIV))).toBe('claude-sonnet-5-5');
    process.env.MCP_URL = antes;
  });
});
