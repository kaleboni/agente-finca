import { mkdtemp } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { almacenDisco } from '../src/documentos/almacen.js';
import { crearApp } from '../src/http.js';
import { crearDbPrueba } from './ayuda/db.js';

// Los adjuntos que eve le muestra al modelo viven en el almacén de la finca (en Vercel no hay disco que dure).
const TAREAS = 'secreto-de-tareas-sandbox-largo';
const S = 'c'.repeat(32);
const A = 'd'.repeat(64);
const B = 'e'.repeat(64);
let servidor: Server;
let url: string;

const pedir = (ruta: string, init: { method?: string; body?: Uint8Array; secreto?: string | null } = {}) => fetch(`${url}${ruta}`, {
  method: init.method ?? 'GET',
  headers: init.secreto === null ? {} : { Authorization: `Bearer ${init.secreto ?? TAREAS}` },
  body: init.body ? Buffer.from(init.body) : undefined,
});

beforeEach(async () => {
  const db = await crearDbPrueba();
  servidor = crearApp({
    db, verificar: crearVerificador({ secreto: 'secreto-usuarios-sandbox-largo' }), tareasSecreto: TAREAS,
    almacen: almacenDisco(await mkdtemp(join(tmpdir(), 'sandbox-'))),
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((r) => servidor.close(r));
});

describe('archivos de la sandbox del agente', () => {
  it('guarda, lee y borra un archivo', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
    expect((await pedir(`/sandbox/${S}/${A}`, { method: 'PUT', body: bytes })).status).toBe(204);
    const r = await pedir(`/sandbox/${S}/${A}`);
    expect(r.status).toBe(200);
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(bytes);
    expect((await pedir(`/sandbox/${S}/${A}`, { method: 'DELETE' })).status).toBe(204);
    expect((await pedir(`/sandbox/${S}/${A}`)).status).toBe(404);
  });

  it('un archivo que no existe: 404 (eve lo toma como «no está»)', async () => {
    expect((await pedir(`/sandbox/${S}/${B}`)).status).toBe(404);
  });

  it('borrar la carpeta de una conversación se lleva todos sus archivos', async () => {
    await pedir(`/sandbox/${S}/${A}`, { method: 'PUT', body: new Uint8Array([1]) });
    await pedir(`/sandbox/${S}/${B}`, { method: 'PUT', body: new Uint8Array([2]) });
    expect((await pedir(`/sandbox/${S}`, { method: 'DELETE' })).status).toBe(204);
    expect((await pedir(`/sandbox/${S}/${A}`)).status).toBe(404);
    expect((await pedir(`/sandbox/${S}/${B}`)).status).toBe(404);
  });

  it('sin el secreto de servicio, o con otro, no deja hacer nada', async () => {
    await pedir(`/sandbox/${S}/${A}`, { method: 'PUT', body: new Uint8Array([1]) });
    expect((await pedir(`/sandbox/${S}/${A}`, { secreto: null })).status).toBe(401);
    expect((await pedir(`/sandbox/${S}/${A}`, { secreto: 'otro-secreto' })).status).toBe(401);
    expect((await pedir(`/sandbox/${S}/${A}`, { method: 'PUT', body: new Uint8Array([9]), secreto: 'otro' })).status).toBe(401);
    expect((await pedir(`/sandbox/${S}`, { method: 'DELETE', secreto: null })).status).toBe(401);
  });

  it('solo acepta claves de hash: lo demás no existe', async () => {
    for (const mala of [`/sandbox/${S}/../x`, `/sandbox/${S}/${A}/x`, `/sandbox/xyz/${A}`, `/sandbox/${S.toUpperCase()}/${A}`, '/sandbox']) {
      expect((await pedir(mala, { method: 'PUT', body: new Uint8Array([1]) })).status, mala).toBe(404);
    }
  });

  it('un cuerpo vacío no se guarda', async () => {
    expect((await pedir(`/sandbox/${S}/${A}`, { method: 'PUT' })).status).toBe(400);
  });
});
