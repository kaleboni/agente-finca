import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { correrTarea } from '../agent/lib/tareas.js';

let servidor: Server;
const pedidos: { metodo?: string; url?: string; auth?: string }[] = [];

beforeAll(async () => {
  process.env.TAREAS_SECRETO = 'secreto-tareas-de-prueba';
  servidor = createServer((req, res) => {
    pedidos.push({ metodo: req.method, url: req.url, auth: req.headers.authorization });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ empresas: 2, mezclas: 1, notificaciones: 5 }));
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  process.env.MCP_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => servidor.close(r));
});

describe('tareas programadas', () => {
  it('llama la ruta de servicio con el secreto de tareas', async () => {
    const r = await correrTarea('/tareas/diarias');
    expect(r).toEqual({ ok: true, detalle: { empresas: 2, mezclas: 1, notificaciones: 5 } });
    expect(pedidos.at(-1)).toEqual({ metodo: 'POST', url: '/tareas/diarias', auth: 'Bearer secreto-tareas-de-prueba' });
  });

  it('los domingos trae los precios de subasta por la misma ruta de servicio', async () => {
    const r = await correrTarea('/tareas/precios-subasta');
    expect(r.ok).toBe(true);
    expect(pedidos.at(-1)).toEqual({ metodo: 'POST', url: '/tareas/precios-subasta', auth: 'Bearer secreto-tareas-de-prueba' });
    const programa = (await import('../agent/schedules/precios-subasta.js')).default as unknown as { cron: string; timezone: string };
    expect(programa).toMatchObject({ cron: '0 20 * * 0', timezone: 'America/Costa_Rica' });
  });

  it('lunes y jueves en la madrugada lee el índice verde de los potreros, antes de los avisos de las 6', async () => {
    const r = await correrTarea('/tareas/ndvi');
    expect(r.ok).toBe(true);
    expect(pedidos.at(-1)).toEqual({ metodo: 'POST', url: '/tareas/ndvi', auth: 'Bearer secreto-tareas-de-prueba' });
    const programa = (await import('../agent/schedules/ndvi-potreros.js')).default as unknown as { cron: string; timezone: string };
    expect(programa).toMatchObject({ cron: '0 4 * * 1,4', timezone: 'America/Costa_Rica' });
  });

  it('con el MCP caído, no lanza', async () => {
    const antes = process.env.MCP_URL;
    process.env.MCP_URL = 'http://127.0.0.1:9';
    const r = await correrTarea('/tareas/resumen-semanal');
    process.env.MCP_URL = antes;
    expect(r.ok).toBe(false);
  });
});
