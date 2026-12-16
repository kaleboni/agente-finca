import { mkdtemp } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../../mcp/src/auth/token.js';
import { almacenDisco } from '../../mcp/src/documentos/almacen.js';
import { crearApp } from '../../mcp/src/http.js';
import type { Db } from '../../mcp/src/tipos.js';
import { clavesDeSesion, conexionAlmacen } from '../agent/lib/sandbox-almacen.js';

// La sandbox guarda los adjuntos en el almacén de la finca a través del MCP: así sobreviven entre una máquina y otra.
const TAREAS = 'secreto-de-tareas-sandbox-agente';
const antes = { MCP_URL: process.env.MCP_URL, TAREAS_SECRETO: process.env.TAREAS_SECRETO };
let servidor: Server;

beforeEach(async () => {
  servidor = crearApp({
    db: {} as Db, // las rutas de la sandbox no tocan la base
    verificar: crearVerificador({ secreto: 'secreto-usuarios-sandbox-agente' }), tareasSecreto: TAREAS,
    almacen: almacenDisco(await mkdtemp(join(tmpdir(), 'sandbox-agente-'))),
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  process.env.MCP_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  process.env.TAREAS_SECRETO = TAREAS;
});

afterEach(async () => {
  await new Promise((r) => servidor.close(r));
  for (const [k, v] of Object.entries(antes)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const RUTA = '/workspace/.eve/attachments/0123456789abcdef/factura.jpg';
const leerTodo = async (c: ReturnType<typeof conexionAlmacen>, path: string) => {
  const r = await c.readFile({ path });
  if (r === null || r instanceof Uint8Array) return r;
  return new Uint8Array(await new Response(r).arrayBuffer());
};

describe('sandbox en el almacén de la finca', () => {
  it('lo que se escribe en una conexión se lee desde otra (otra máquina, otro paso)', async () => {
    const { sesion } = clavesDeSesion('sesion-de-prueba-1');
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
    await conexionAlmacen(sesion).writeFiles({ files: [{ path: RUTA, content: bytes }] });
    expect(await leerTodo(conexionAlmacen(sesion), RUTA)).toEqual(bytes);
  });

  it('un archivo que no existe da null, como pide eve', async () => {
    expect(await leerTodo(conexionAlmacen(clavesDeSesion('otra').sesion), RUTA)).toBeNull();
  });

  it('cada conversación ve solo sus archivos', async () => {
    const a = conexionAlmacen(clavesDeSesion('sesion-a').sesion);
    const b = conexionAlmacen(clavesDeSesion('sesion-b').sesion);
    await a.writeFiles({ files: [{ path: RUTA, content: new Uint8Array([1]) }] });
    expect(await leerTodo(b, RUTA)).toBeNull();
  });

  it('borra un archivo, y al terminar la conversación borra todos', async () => {
    const { sesion } = clavesDeSesion('sesion-borrar');
    const c = conexionAlmacen(sesion);
    const otra = RUTA.replace('factura', 'otra');
    await c.writeFiles({ files: [{ path: RUTA, content: new Uint8Array([1]) }, { path: otra, content: new Uint8Array([2]) }] });
    await c.removePath({ path: RUTA, force: true });
    expect(await leerTodo(c, RUTA)).toBeNull();
    expect(await leerTodo(c, otra)).toEqual(new Uint8Array([2]));
    await c.removePath({ path: '/workspace', recursive: true, force: true });
    expect(await leerTodo(c, otra)).toBeNull();
  });

  it('no corre comandos: el modelo no tiene bash', async () => {
    await expect(conexionAlmacen('x'.repeat(32)).spawn({ command: 'ls', env: {}, workingDirectory: '/workspace' })).rejects.toThrow(/comandos/);
  });

  it('las claves son hash: ni la conversación ni el nombre del archivo quedan en la ruta', () => {
    const { sesion } = clavesDeSesion('sesion-con/barras y espacios');
    expect(sesion).toMatch(/^[0-9a-f]{32}$/);
  });

  it('si el MCP falla (no un 404), el error sube: no se hace pasar por «no existe»', async () => {
    process.env.TAREAS_SECRETO = 'secreto-equivocado';
    await expect(conexionAlmacen(clavesDeSesion('s').sesion).readFile({ path: RUTA })).rejects.toThrow(/401/);
  });
});
