import { beforeEach, describe, expect, it } from 'vitest';
import { normalizarArete } from '../src/herramientas/comun.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, sembrar } from './ayuda/db.js';
import { llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-03';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
const filas = async <T>(sql: string) => db.transaccion(async (tx) => (await tx.query<T>(sql)).rows);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await llamar('admin', 'registrar_compra', {
    fecha: '2026-12-01', subasta: 'Nicoya', zona: 'Bajo 1',
    animales: [
      { arete: '00 158 9413', tiquete: '28', tipo: 'Ternero', pesoKg: 180, precioKg: 1700 },
      { arete: '001589515', tiquete: '21', tipo: 'Toro', pesoKg: 300, precioKg: 1500 },
    ],
  });
});

describe('arete de SENASA', () => {
  it('se guarda siempre como 00-158-9413, con el tiquete aparte', async () => {
    expect(normalizarArete('00.158.9413')).toBe('00-158-9413');
    expect(normalizarArete(' d09 ')).toBe('D09');
    expect(await filas<{ arete: string; tiquete_compra: string }>(`select arete, tiquete_compra from animales order by arete`)).toEqual([
      { arete: '00-158-9413', tiquete_compra: '28' }, { arete: '00-158-9515', tiquete_compra: '21' }]);
  });

  it('el mismo arete escrito distinto no entra dos veces', async () => {
    const r = await llamar('admin', 'registrar_compra', {
      fecha: '2026-12-02', subasta: 'Cañas', zona: 'Bajo 1', animales: [{ arete: '00-158-9413', tipo: 'Ternero', pesoKg: 180, precioKg: 1700 }],
    });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/00-158-9413 ya está en finca/);
  });

  it('se encuentra por el arete completo, sin guiones, o por los últimos dígitos', async () => {
    expect((await llamar('peon', 'historial_animal', { arete: '001589413' })).texto).toMatch(/Animal 00-158-9413 .* tiquete 28 en Nicoya/);
    expect((await llamar('peon', 'historial_animal', { arete: '9515' })).texto).toMatch(/Animal 00-158-9515/);
    const pesa = await llamar('admin', 'registrar_pesa', { fecha: HOY, pesos: [{ arete: '9413', pesoKg: 190 }] });
    expect(pesa.error).toBe(false);
  });

  it('si varios terminan igual, pide el arete completo', async () => {
    await llamar('admin', 'registrar_compra', {
      fecha: '2026-12-02', subasta: 'Cañas', zona: 'Bajo 2', animales: [{ arete: '00-200-9413', tipo: 'Novillo', pesoKg: 250, precioKg: 1600 }],
    });
    const r = await llamar('peon', 'historial_animal', { arete: '9413' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/Hay 2 animales que terminan en 9413/);
  });
});
