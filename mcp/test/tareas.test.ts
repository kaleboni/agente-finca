import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import { ejecutarResumenSemanal, ejecutarTareasDiarias, porEmpresa } from '../src/dominio/tareas.js';
import { crearApp } from '../src/http.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, moverEnBase, sembrar, sembrarAnimal } from './ayuda/db.js';
import { llamar } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-11-24';

async function avisosDe(usuario: keyof typeof IDS): Promise<{ tipo: string; texto: string }[]> {
  return db.transaccion(async (tx) => (await tx.query<{ tipo: string; texto: string }>(
    `select tipo, texto from notificaciones where usuario_id = $1 order by tipo, texto`, [IDS[usuario]])).rows);
}
const tipos = async (u: keyof typeof IDS) => (await avisosDe(u)).map((a) => a.tipo);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  // Estabulado con receta desde el 20/11: E1 adentro desde el 01/11.
  await llamar(db, 'dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-11-01', cantidad: 100, costoUnitario: 3600 }, HOY);
  await llamar(db, 'dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-11-20', lineas: [{ insumo: 'Paca', cantidadDiaria: 2 }] }, HOY);
  await sembrarAnimal(db, { arete: 'E1', zona: 'Estabulado', fecha: '2026-11-01', precioKg: 1500 });
  // Panamá Afuera vacía desde el 10/10: P1 pasó a Bajo 2.
  const p1 = await sembrarAnimal(db, { arete: 'P1', zona: 'Panamá Afuera', fecha: '2026-09-01', precioKg: 1500 });
  await moverEnBase(db, p1, 'Bajo 2', '2026-10-10');
  // Bajo 1 sin pesar desde el 08/11; N1 en pérdida con el precio global de 1 000.
  await sembrarAnimal(db, { arete: 'B1', zona: 'Bajo 1', fecha: '2026-11-08', precioKg: 1500 });
  await sembrarAnimal(db, { arete: 'N1', zona: 'Bajo 1', fecha: '2026-11-08', precioKg: 2000 });
  await llamar(db, 'dueno', 'fijar_precio_mercado', { alcance: 'global', precioKg: 1000, fecha: '2026-11-20' }, HOY);
});

describe('tarea diaria', () => {
  it('aplica las mezclas pendientes y avisa a cada puesto lo suyo', async () => {
    const r = await ejecutarTareasDiarias(db, HOY);
    expect(r).toMatchObject({ empresas: 2, mezclas: 5 });
    const peon = await avisosDe('peon');
    expect(peon.map((a) => a.texto)).toEqual(expect.arrayContaining([
      'Toca pesar en Bajo 1: la última pesa fue hace 16 días (2 animales).',
      'Panamá Afuera ya cumplió 45 días de descanso: está lista para entrar.',
    ]));
    expect(await tipos('peon')).not.toContain('en_perdida');
    expect(await tipos('contador')).toContain('en_perdida');
    expect(await tipos('contador')).not.toContain('pesa');
    expect(await tipos('dueno')).toEqual(expect.arrayContaining(['en_perdida', 'pesa', 'zona_lista']));
    expect(await tipos('dueno2')).toEqual([]);
  });

  it('correrla dos veces el mismo día no duplica', async () => {
    const primera = await ejecutarTareasDiarias(db, HOY);
    const segunda = await ejecutarTareasDiarias(db, HOY);
    expect(primera.notificaciones).toBeGreaterThan(0);
    expect(segunda).toMatchObject({ mezclas: 0, notificaciones: 0 });
  });

  it('días después no repite el mismo episodio; la semana siguiente sí repite lo que sigue vigente', async () => {
    await ejecutarTareasDiarias(db, HOY);
    const antes = (await avisosDe('dueno')).length;
    await ejecutarTareasDiarias(db, '2026-11-27');
    expect((await avisosDe('dueno')).length).toBe(antes);
    await ejecutarTareasDiarias(db, '2026-12-01');
    const n1EnPerdida = (await avisosDe('dueno')).filter((a) => a.tipo === 'en_perdida' && a.texto.includes('N1'));
    expect(n1EnPerdida).toHaveLength(2);
    expect((await avisosDe('dueno')).filter((a) => a.tipo === 'zona_lista')).toHaveLength(1);
  });

  it('un hato grande no inunda el teléfono: un aviso por tipo por semana', async () => {
    for (let i = 1; i <= 6; i++) await sembrarAnimal(db, { arete: `V${i}`, zona: 'Bajo 2', fecha: '2026-07-01', precioKg: 1500 });
    await ejecutarTareasDiarias(db, HOY);
    const mas90 = (await avisosDe('dueno')).filter((a) => a.tipo === 'mas_90_dias');
    expect(mas90).toHaveLength(1);
    expect(mas90[0].texto).toMatch(/^\d+ animales llevan más de 90 días en la finca: .*V1/);
    const enPerdida = (await avisosDe('dueno')).filter((a) => a.tipo === 'en_perdida');
    expect(enPerdida).toHaveLength(1);
  });
});

describe('resumen de los lunes', () => {
  it('le llega solo al dueño', async () => {
    const r = await ejecutarResumenSemanal(db, '2026-11-23');
    expect(r.notificaciones).toBe(2);
    const dueno = await avisosDe('dueno');
    expect(dueno).toEqual([expect.objectContaining({ tipo: 'resumen_semanal' })]);
    expect(dueno[0].texto).toMatch(/^Resumen de la semana: 4 animales en finca/);
    expect(await tipos('admin')).toEqual([]);
    expect((await ejecutarResumenSemanal(db, '2026-11-23')).notificaciones).toBe(0);
  });
});

describe('rutas de servicio', () => {
  let servidor: Server;
  let url: string;
  afterAll(async () => {
    if (servidor) await new Promise((r) => servidor.close(r));
  });

  it('piden el secreto de tareas', async () => {
    servidor = crearApp({ db, verificar: crearVerificador({ secreto: 'x'.repeat(32) }), tareasSecreto: 'secreto-de-tareas-de-prueba' });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    const post = (ruta: string, secreto?: string) => fetch(`${url}${ruta}`, {
      method: 'POST', body: JSON.stringify({ hoy: HOY }),
      headers: { 'Content-Type': 'application/json', ...(secreto ? { Authorization: `Bearer ${secreto}` } : {}) },
    });
    expect((await post('/tareas/diarias')).status).toBe(401);
    expect((await post('/tareas/diarias', 'otro')).status).toBe(401);
    const r = await post('/tareas/diarias', 'secreto-de-tareas-de-prueba');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ empresas: 2, mezclas: 5 });
    expect((await post('/tareas/resumen-semanal', 'secreto-de-tareas-de-prueba')).status).toBe(200);
  });
});

describe('una finca con problemas no frena a las demás', () => {
  it('cada finca corre aparte y la que falla queda anotada', async () => {
    const hechas: string[] = [];
    const r = await porEmpresa(['e1', 'e2', 'e3'], async (id) => {
      if (id === 'e2') throw new Error('datos raros');
      hechas.push(id);
      return 1;
    });
    expect(hechas).toEqual(['e1', 'e3']);
    expect(r).toEqual({ total: 2, fallidas: [{ empresaId: 'e2', error: 'datos raros' }] });
  });

  it('la tarea diaria informa las fincas que fallaron', async () => {
    expect(await ejecutarTareasDiarias(db, HOY)).toMatchObject({ fallidas: [] });
  });
});
