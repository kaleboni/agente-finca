import { beforeEach, describe, expect, it } from 'vitest';
import { PERMISOS, puede, veDinero } from '../src/auth/permisos.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, moverEnBase, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar } from './ayuda/mcp.js';

let db: Db;
beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

const DINERO = ['costo_estabulado', 'resumen_gastos', 'rentabilidad', 'historial_ventas', 'referencias_precio'];

describe('permisos por puesto', () => {
  it('la tabla de permisos', () => {
    expect(puede('peon', 'mover_animales')).toBe(false);
    expect(puede('peon', 'registrar_compra')).toBe(false);
    expect(puede('contador', 'rentabilidad')).toBe(true);
    expect(puede('contador', 'registrar_gasto')).toBe(false);
    expect(puede('administrador', 'historial_cambios')).toBe(false);
    expect(puede('dueno', 'historial_cambios')).toBe(true);
    expect(puede('dueno', 'herramienta_que_no_existe')).toBe(false);
    for (const h of DINERO) expect(puede('peon', h), h).toBe(false);
    expect(veDinero('peon')).toBe(false);
    expect(veDinero('contador')).toBe(true);
  });

  it('el peón solo recibe herramientas que su puesto permite, y ninguna de dinero', async () => {
    const nombres = await herramientasDe(db, 'peon');
    expect(nombres).toContain('buscar_animales');
    for (const n of nombres) expect(PERMISOS[n], n).toContain('peon');
    for (const h of [...DINERO, 'registrar_compra']) expect(nombres).not.toContain(h);
  });

  it('las consultas van marcadas de solo lectura', async () => {
    const { clienteComo } = await import('./ayuda/mcp.js');
    const c = await clienteComo(db, 'dueno');
    const t = (await c.listTools()).tools.find((x) => x.name === 'buscar_animales');
    expect(t?.annotations?.readOnlyHint).toBe(true);
    await c.close();
  });
});

describe('consultas de ganado', () => {
  it('buscar_animales no le da montos al peón', async () => {
    await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1', precioKg: 1500, pesoKg: 300 });
    const r = await llamar(db, 'peon', 'buscar_animales');
    expect(r.datos.animales[0]).toMatchObject({ arete: 'A1', zona: 'Bajo 1', pesoActualKg: 300, estado: 'en_finca' });
    expect(r.datos.animales[0]).not.toHaveProperty('totalCompra');
    expect(r.texto).not.toMatch(/₡/);
  });

  it('buscar_animales le da al dueño lo que costó y el precio de mercado', async () => {
    await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1', precioKg: 1500, pesoKg: 300, flete: 5000 });
    const r = await llamar(db, 'dueno', 'buscar_animales');
    expect(r.datos.animales[0]).toMatchObject({ totalCompra: 455000, precioKgCompra: 1500, costos: 0, precioMercado: { precioKg: 1500, fuente: 'compra' } });
    expect(r.texto).toMatch(/₡/);
  });

  it('buscar_animales filtra por zona (sin tildes), texto y estado', async () => {
    await sembrarAnimal(db, { arete: 'A1', zona: 'Panamá Afuera' });
    await sembrarAnimal(db, { arete: 'B2', zona: 'Bajo 1', tipo: 'Novilla' });
    const vendido = await sembrarAnimal(db, { arete: 'C3', zona: 'Bajo 1' });
    await moverEnBase(db, vendido, null, '2026-11-10');
    await db.transaccion((tx) => tx.query(`update animales set estado = 'vendido' where id = $1`, [vendido]));
    const aretes = async (args: Record<string, unknown>) =>
      (await llamar(db, 'peon', 'buscar_animales', args)).datos.animales.map((a: { arete: string }) => a.arete);
    expect(await aretes({ zona: 'panama afuera' })).toEqual(['A1']);
    expect(await aretes({ texto: 'novilla' })).toEqual(['B2']);
    expect(await aretes({ estado: 'vendido' })).toEqual(['C3']);
    expect(await aretes({})).toEqual(['A1', 'B2']);
  });

  it('una zona que no existe da un error claro', async () => {
    const r = await llamar(db, 'peon', 'buscar_animales', { zona: 'Marte' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No encontré la zona Marte/);
  });

  it('ganado_por_zona cuenta cabezas y kilos', async () => {
    await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1', pesoKg: 300 });
    await sembrarAnimal(db, { arete: 'A2', zona: 'Bajo 1', pesoKg: 320 });
    await sembrarAnimal(db, { arete: 'A3', zona: null });
    const r = await llamar(db, 'peon', 'ganado_por_zona');
    expect(r.datos.zonas.find((z: { zona: string }) => z.zona === 'Bajo 1')).toEqual({ zona: 'Bajo 1', tipo: 'potrero', cabezas: 2, kg: 620 });
    expect(r.datos.sinUbicacion).toBe(1);
  });

  it('estado_zonas da los días de descanso', async () => {
    const a1 = await sembrarAnimal(db, { arete: 'A1', zona: 'Panamá Afuera', fecha: '2026-02-01' });
    const a2 = await sembrarAnimal(db, { arete: 'A2', zona: 'Panamá Afuera', fecha: '2026-02-01' });
    await moverEnBase(db, a1, 'Bajo 1', '2026-06-01');
    await moverEnBase(db, a2, 'Bajo 1', '2026-06-01');
    const r = await llamar(db, 'peon', 'estado_zonas', {}, '2026-06-20');
    expect(r.datos.zonas.find((z: { zona: string }) => z.zona === 'Panamá Afuera'))
      .toMatchObject({ cabezas: 0, diasDescanso: 19, objetivoDescanso: 30, epoca: 'lluviosa' });
    expect(r.datos.zonas.find((z: { zona: string }) => z.zona === 'Bajo 1')).toMatchObject({ cabezas: 2, diasOcupada: 19 });
  });

  it('historial_animal: movimientos y pesas para todos; la compra solo para quien ve dinero', async () => {
    const a1 = await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1', precioKg: 1500, pesoKg: 300, fecha: '2026-11-01' });
    await moverEnBase(db, a1, 'Bajo 2', '2026-11-10');
    await db.transaccion(async (tx) => {
      const p = (await tx.query<{ id: string }>(`insert into pesajes (empresa_id, fecha) values ($1, '2026-11-16') returning id`, [IDS.biv])).rows[0].id;
      await tx.query(`insert into pesaje_lineas (empresa_id, pesaje_id, animal_id, peso_kg) values ($1, $2, $3, 315)`, [IDS.biv, p, a1]);
    });
    const peon = await llamar(db, 'peon', 'historial_animal', { arete: 'A1' });
    expect(peon.datos.movimientos.map((m: { a: string }) => m.a)).toEqual(['Bajo 1', 'Bajo 2']);
    expect(peon.datos.pesas).toEqual([expect.objectContaining({ fecha: '2026-11-16', pesoKg: 315, diferenciaKg: 15, kgDia: 1 })]);
    expect(peon.datos.pesas[0].id).toBeTruthy();
    expect(peon.datos).not.toHaveProperty('compra');
    const dueno = await llamar(db, 'dueno', 'historial_animal', { arete: 'A1' });
    expect(dueno.datos.compra).toMatchObject({ precioKg: 1500, totalCompra: 450000 });
  });

  it('historial_animal de un arete ajeno: no encontrado', async () => {
    await sembrarAnimal(db, { arete: 'X9', zona: 'Potrero Uno', empresa: IDS.otra });
    const r = await llamar(db, 'peon', 'historial_animal', { arete: 'X9' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No encontré el animal X9/);
  });

  it('resumen_pesas promedia por pesa', async () => {
    const a1 = await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1', pesoKg: 300, fecha: '2026-11-01' });
    const a2 = await sembrarAnimal(db, { arete: 'A2', zona: 'Bajo 1', pesoKg: 320, fecha: '2026-11-01' });
    await db.transaccion(async (tx) => {
      const z = (await tx.query<{ id: string }>(`select id from zonas where nombre = 'Bajo 1'`)).rows[0].id;
      const p = (await tx.query<{ id: string }>(`insert into pesajes (empresa_id, fecha, zona_id) values ($1, '2026-11-16', $2) returning id`, [IDS.biv, z])).rows[0].id;
      await tx.query(`insert into pesaje_lineas (empresa_id, pesaje_id, animal_id, peso_kg) values ($1, $2, $3, 315), ($1, $2, $4, 341)`, [IDS.biv, p, a1, a2]);
    });
    const r = await llamar(db, 'peon', 'resumen_pesas', { zona: 'Bajo 1' });
    expect(r.datos.pesas).toEqual([{ fecha: '2026-11-16', zona: 'Bajo 1', animales: 2, pesoPromedioKg: 328, kgDiaPromedio: 1.2 }]);
  });
});
