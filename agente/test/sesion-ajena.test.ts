import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ForbiddenError } from 'eve/channels/auth';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autenticarConMcp, limpiarCache } from '../agent/lib/identidad.js';
import { alIniciarSesion, registrarSesion } from '../agent/lib/sesiones.js';

const BIV = '00000000-0000-0000-0000-0000000000e1';
const OTRA = '00000000-0000-0000-0000-0000000000e2';
const DUENO = '00000000-0000-0000-0000-0000000000a1';
const PEON = '00000000-0000-0000-0000-0000000000a4';
const USUARIOS: Record<string, { usuarioId: string; empresas: { empresaId: string; nombre: string; rol: string }[] }> = {
  'Bearer tok-dueno': { usuarioId: DUENO, empresas: [{ empresaId: BIV, nombre: 'BIV', rol: 'dueno' }, { empresaId: OTRA, nombre: 'Otra', rol: 'dueno' }] },
  'Bearer tok-peon': { usuarioId: PEON, empresas: [{ empresaId: BIV, nombre: 'BIV', rol: 'peon' }] },
};
const sesiones = new Map<string, { sesionId: string; empresaId: string; usuarioId: string }>();
let consultasSesion = 0;
let servidor: Server;

beforeAll(async () => {
  process.env.TAREAS_SECRETO = 'secreto-tareas-de-prueba';
  servidor = createServer((req, res) => {
    const responder = (estado: number, cuerpo?: unknown) => {
      res.writeHead(estado, { 'Content-Type': 'application/json' });
      res.end(cuerpo === undefined ? '' : JSON.stringify(cuerpo));
    };
    if (req.url === '/yo') {
      const yo = USUARIOS[req.headers.authorization ?? ''];
      return yo ? responder(200, yo) : responder(401, { error: 'no' });
    }
    if (req.headers.authorization !== 'Bearer secreto-tareas-de-prueba') return responder(401, { error: 'no' });
    const m = /^\/sesiones\/(.+)$/.exec(req.url ?? '');
    if (m && req.method === 'GET') {
      consultasSesion++;
      const s = sesiones.get(decodeURIComponent(m[1]));
      return s ? responder(200, s) : responder(404, { error: 'No existe esa conversación.' });
    }
    if (req.url === '/sesiones' && req.method === 'POST') {
      let cuerpo = '';
      req.on('data', (d) => (cuerpo += d)).on('end', () => {
        const b = JSON.parse(cuerpo);
        if (!sesiones.has(b.sesionId)) sesiones.set(b.sesionId, b);
        responder(200, sesiones.get(b.sesionId));
      });
      return undefined;
    }
    return responder(404);
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  process.env.MCP_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => servidor.close(r));
});

beforeEach(() => {
  limpiarCache();
  sesiones.clear();
  consultasSesion = 0;
});

const pedido = (ruta: string, token: string, empresa: string, metodo = 'GET') => new Request(`http://agente${ruta}`, {
  method: metodo, headers: { Authorization: `Bearer ${token}`, 'X-Empresa': empresa },
});
const rapido = { esperaSesionMs: [10, 10] };

describe('una conversación solo la usa quien la abrió', () => {
  it('crear una conversación no consulta dueño', async () => {
    await autenticarConMcp(pedido('/eve/v1/session', 'tok-peon', BIV, 'POST'), rapido);
    expect(consultasSesion).toBe(0);
  });

  it('el dueño de la conversación la lee', async () => {
    await registrarSesion('ses-d', BIV, DUENO);
    const ctx = await autenticarConMcp(pedido('/eve/v1/session/ses-d/stream', 'tok-dueno', BIV), rapido);
    expect(ctx.principalId).toBe(DUENO);
  });

  it('otro usuario de la misma finca no puede leerla ni escribir en ella', async () => {
    await registrarSesion('ses-d', BIV, DUENO);
    await expect(autenticarConMcp(pedido('/eve/v1/session/ses-d/stream', 'tok-peon', BIV), rapido)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(autenticarConMcp(pedido('/eve/v1/session/ses-d', 'tok-peon', BIV, 'POST'), rapido)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('el mismo usuario desde otra finca tampoco', async () => {
    await registrarSesion('ses-d', BIV, DUENO);
    await expect(autenticarConMcp(pedido('/eve/v1/session/ses-d/stream', 'tok-dueno', OTRA), rapido)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('una conversación sin dueño registrado: espera un poco y la rechaza', async () => {
    await expect(autenticarConMcp(pedido('/eve/v1/session/ses-x/stream', 'tok-dueno', BIV), rapido)).rejects.toBeInstanceOf(ForbiddenError);
    expect(consultasSesion).toBe(3);
  });

  it('si el registro llega mientras espera, entra', async () => {
    setTimeout(() => sesiones.set('ses-tarde', { sesionId: 'ses-tarde', empresaId: BIV, usuarioId: DUENO }), 30);
    const ctx = await autenticarConMcp(pedido('/eve/v1/session/ses-tarde/stream', 'tok-dueno', BIV), { esperaSesionMs: [60, 60] });
    expect(ctx.principalId).toBe(DUENO);
  });

  it('el dueño ya conocido no se vuelve a consultar', async () => {
    sesiones.set('ses-d', { sesionId: 'ses-d', empresaId: BIV, usuarioId: DUENO }); // registrada por otro proceso
    await autenticarConMcp(pedido('/eve/v1/session/ses-d/stream', 'tok-dueno', BIV), rapido);
    await autenticarConMcp(pedido('/eve/v1/session/ses-d', 'tok-dueno', BIV, 'POST'), rapido);
    expect(consultasSesion).toBe(1);
  });
});

describe('rutas raras: el guardia no se deja engañar', () => {
  it('variantes de la ruta de una conversación ajena se rechazan', async () => {
    sesiones.set('ses-d', { sesionId: 'ses-d', empresaId: BIV, usuarioId: DUENO });
    for (const ruta of ['//eve/v1/session/ses-d/stream', '/eve/v1//session/ses-d/stream', '/EVE/v1/session/ses-d/stream',
      '/eve/v1/Session/ses-d/stream', '/eve/v1/session/ses%2Dd/stream', '/eve/v1/session/ses-d/otra-cosa', '/eve/v1/sessions/ses-d',
      '/eve/v1/session/ses-d%2Fstream']) {
      await expect(autenticarConMcp(pedido(ruta, 'tok-peon', BIV), rapido), ruta).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it('las rutas normales siguen funcionando', async () => {
    sesiones.set('ses-d', { sesionId: 'ses-d', empresaId: BIV, usuarioId: DUENO });
    for (const ruta of ['/eve/v1/session/ses-d/stream', '/eve/v1/session/ses-d', '/eve/v1/session/ses-d/cancel', '/eve/v1/session/ses-d/stream/']) {
      expect((await autenticarConMcp(pedido(ruta, 'tok-dueno', BIV), rapido)).principalId, ruta).toBe(DUENO);
    }
    await autenticarConMcp(pedido('/eve/v1/session', 'tok-peon', BIV, 'POST'), rapido);
    await autenticarConMcp(pedido('/eve/v1/health', 'tok-peon', BIV), rapido);
  });
});

describe('registro lento o fallido', () => {
  it('con la espera por defecto, un registro que tarda 1,2 s todavía entra', async () => {
    setTimeout(() => sesiones.set('ses-lenta', { sesionId: 'ses-lenta', empresaId: BIV, usuarioId: DUENO }), 1200);
    const ctx = await autenticarConMcp(pedido('/eve/v1/session/ses-lenta/stream', 'tok-dueno', BIV));
    expect(ctx.principalId).toBe(DUENO);
  }, 10_000);

  it('si no se pudo anotar el dueño, la conversación se cierra antes del modelo', async () => {
    const end = vi.fn();
    const ctx = { session: { id: 'ses-z', auth: { current: { principalId: DUENO, attributes: { empresaId: BIV } } } }, end };
    await alIniciarSesion(ctx, async () => { throw new Error('MCP caído'); });
    expect(end).toHaveBeenCalledOnce();
    const ok = vi.fn();
    await alIniciarSesion({ ...ctx, end: ok }, async () => undefined);
    expect(ok).not.toHaveBeenCalled();
  });
});
