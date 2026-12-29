import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { textoParaSeguir } from '../src/dominio/conversaciones.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { llamar, type Usuario } from './ayuda/mcp.js';

const TAREAS = 'secreto-de-tareas-conversaciones';
const SECRETO = 'secreto-usuarios-conversaciones-largo';
let db: Db;
let servidor: Server;
let url: string;

const servicio = (ruta: string, body: unknown, secreto = TAREAS) => fetch(`${url}${ruta}`, {
  method: 'POST', headers: { Authorization: `Bearer ${secreto}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const token = (u: Usuario) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' }).setSubject(IDS[u]).setAudience('authenticated')
  .setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(SECRETO));
const app = async (u: Usuario, ruta: string, body?: unknown, empresa: string = IDS.biv) => fetch(`${url}${ruta}`, {
  method: body ? 'POST' : 'GET',
  headers: { Authorization: `Bearer ${await token(u)}`, 'X-Empresa': empresa, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

const abrir = (sesionId: string, u: Usuario = 'dueno') => servicio('/sesiones', { sesionId, empresaId: IDS.biv, usuarioId: IDS[u] });
const decir = (sesionId: string, clave: string, rol: string, texto: string) => servicio('/sesiones/mensajes', { sesionId, clave, rol, texto });

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  servidor = crearApp({ db, verificar: crearVerificador({ secreto: SECRETO }), tareasSecreto: TAREAS });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  await abrir('dieta');
  await decir('dieta', '1', 'persona', 'Hagamos una dieta para los 26');
  await decir('dieta', '2', 'agente', 'Quedó en 100 kg por día, con 10 % más de soya.');
  await decir('dieta', '3', 'registro', 'Receta del mixer guardada: 100,1 kg por día');
});
afterEach(async () => { await new Promise((r) => servidor.close(r)); });

describe('la memoria de las conversaciones', () => {
  it('queda en la base y su dueño la ve completa', async () => {
    const lista = await (await app('dueno', '/conversaciones')).json();
    expect(lista.conversaciones).toMatchObject([{ id: 'dieta', titulo: 'Hagamos una dieta para los 26', mensajes: 3 }]);
    expect(lista.conversaciones[0].actualizada).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    const c = await (await app('dueno', '/conversaciones/dieta')).json();
    expect(c.mensajes[0].en).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    expect(c.mensajes.map((m: { rol: string }) => m.rol)).toEqual(['persona', 'agente', 'registro']);
  });

  it('el mismo mensaje no se guarda dos veces', async () => {
    expect((await decir('dieta', '1', 'persona', 'Hagamos una dieta para los 26')).status).toBe(204);
    expect((await (await app('dueno', '/conversaciones/dieta')).json()).mensajes).toHaveLength(3);
  });

  it('nadie más la ve: ni otro miembro, ni otra finca, ni la herramienta de buscar', async () => {
    expect((await (await app('admin', '/conversaciones')).json()).conversaciones).toEqual([]);
    expect((await app('admin', '/conversaciones/dieta')).status).toBe(404);
    expect((await app('dueno2', '/conversaciones/dieta', undefined, IDS.otra)).status).toBe(404);
    expect((await llamar(db, 'admin', 'buscar_conversaciones', { texto: 'dieta' })).datos.mensajes).toEqual([]);
    expect((await servicio('/sesiones/para-seguir', { sesionId: 'dieta', empresaId: IDS.biv, usuarioId: IDS.admin })).status).toBe(404);
  });

  const puesto = (sql: string) => db.transaccion((tx) => tx.query(`update miembros set ${sql} where empresa_id = $1 and usuario_id = $2`, [IDS.biv, IDS.admin]));
  const loQueVe = async () => ({
    lista: (await (await app('admin', '/conversaciones')).json()).conversaciones.length,
    abrir: (await app('admin', '/conversaciones/precios')).status,
    seguir: (await servicio('/sesiones/para-seguir', { sesionId: 'precios', empresaId: IDS.biv, usuarioId: IDS.admin })).status,
    buscar: (await llamar(db, 'admin', 'buscar_conversaciones', { texto: 'kilo' })).datos.mensajes.length,
  });

  it('a quien le bajan el puesto ya no se le muestra lo que habló cuando veía plata', async () => {
    await abrir('precios', 'admin');
    await decir('precios', '1', 'agente', 'El kilo salió a ₡1.400.');
    expect(await loQueVe()).toEqual({ lista: 1, abrir: 200, seguir: 200, buscar: 1 });
    await puesto(`rol = 'peon'`);
    // Lo que escriba después en esa misma conversación tampoco la destapa.
    await decir('precios', '2', 'persona', '¿A cuánto salió el kilo?');
    expect((await app('admin', '/conversaciones/precios')).status).toBe(404);
    expect((await (await app('admin', '/conversaciones')).json()).conversaciones).toEqual([]);
    expect((await servicio('/sesiones/para-seguir', { sesionId: 'precios', empresaId: IDS.biv, usuarioId: IDS.admin })).status).toBe(404);
    // Una nueva, ya como peón, sí la ve; y no arrastra la de antes.
    await abrir('potreros', 'admin');
    await decir('potreros', '1', 'persona', 'Pasé los novillos');
    expect((await (await app('admin', '/conversaciones')).json()).conversaciones).toMatchObject([{ id: 'potreros' }]);
    expect((await app('admin', '/conversaciones/potreros/continua', { de: 'precios' })).status).toBe(404);
  });

  it('si le quitan la planilla, tampoco ve lo que habló cuando la veía', async () => {
    await puesto('ve_planilla = true');
    await abrir('precios', 'admin');
    await decir('precios', '1', 'agente', 'La planilla y el kilo');
    await puesto('ve_planilla = false');
    expect(await loQueVe()).toEqual({ lista: 0, abrir: 404, seguir: 404, buscar: 0 });
  });

  it('ningún usuario lee la tabla directamente', async () => {
    const r = await db.transaccion(async (tx) => {
      await tx.query(`set local role authenticated`);
      return (await tx.query(`select * from conversacion_mensajes`)).rows.length;
    }).catch((e: Error) => e.message);
    expect(String(r)).toMatch(/permission denied/);
  });

  it('guardar exige el secreto, datos completos y una conversación registrada', async () => {
    expect((await servicio('/sesiones/mensajes', { sesionId: 'dieta', clave: '9', rol: 'persona', texto: 'x' }, 'otro')).status).toBe(401);
    expect((await decir('dieta', '9', 'sistema', 'x')).status).toBe(400);
    expect((await decir('nadie', '9', 'persona', 'x')).status).toBe(404);
  });

  it('otra conversación la sigue y muestra lo de antes', async () => {
    await abrir('dieta-2');
    await decir('dieta-2', '1', 'persona', '¿Y la del 10 %?');
    expect((await app('dueno', '/conversaciones/dieta-2/continua', { de: 'dieta' })).status).toBe(204);
    const c = await (await app('dueno', '/conversaciones/dieta-2')).json();
    expect(c.anteriores).toHaveLength(3);
    expect(c.mensajes).toHaveLength(1);
    const s = await (await servicio('/sesiones/para-seguir', { sesionId: 'dieta-2', empresaId: IDS.biv, usuarioId: IDS.dueno })).json();
    expect(s.texto).toContain('La persona: Hagamos una dieta para los 26');
    expect(s.texto).toContain('Guardado en la finca: Receta del mixer');
  });

  it('no se puede seguir la de otra persona ni hacer un círculo', async () => {
    await abrir('ajena', 'admin');
    expect((await app('dueno', '/conversaciones/dieta/continua', { de: 'ajena' })).status).toBe(404);
    await abrir('dieta-2');
    await app('dueno', '/conversaciones/dieta-2/continua', { de: 'dieta' });
    await app('dueno', '/conversaciones/dieta/continua', { de: 'dieta-2' });
    expect((await (await app('dueno', '/conversaciones/dieta')).json()).anteriores).toEqual([]);
  });

  it('buscar_conversaciones la encuentra sin tildes ni mayúsculas', async () => {
    const r = await llamar(db, 'dueno', 'buscar_conversaciones', { texto: 'la SOYA' });
    expect(r.error).toBe(false);
    expect(r.datos.mensajes).toHaveLength(1);
    expect(r.texto).toContain('10 % más de soya');
    expect((await llamar(db, 'dueno', 'buscar_conversaciones', { texto: 'vacunas' })).texto).toContain('No encontré nada');
  });

  it('el perfil trae lo último de la finca y los temas', async () => {
    await llamar(db, 'dueno', 'registrar_entrada_insumo', { insumo: 'Maíz', unidad: 'kg', fecha: '2026-11-20', cantidad: 100 });
    await llamar(db, 'dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-11-20', lineas: [{ insumo: 'Maíz', cantidadDiaria: 50 }] });
    const p = await (await app('dueno', '/perfil')).json();
    expect(p.ultimo.join('\n')).toContain('50 kg por día');
    expect(p.ultimo.join('\n')).toContain('Hagamos una dieta para los 26');
    expect((await (await app('admin', '/perfil')).json()).ultimo.join('\n')).not.toContain('Hagamos una dieta');
  });

  it('para seguirla entra lo más nuevo, aunque haya sido larga', () => {
    const largos = Array.from({ length: 40 }, (_, i) => ({ rol: 'persona' as const, texto: `mensaje ${i} ${'x'.repeat(1000)}`, en: '' }));
    const t = textoParaSeguir(largos);
    expect(t).toContain('mensaje 39 ');
    expect(t).not.toContain('mensaje 3 ');
    expect(t.length).toBeLessThan(16_000);
  });
});
