import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { empresaParaMigrar, migrarBiv, toleranciaGanancia, type RespaldoGbiv } from '../src/migracion/biv.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

const muestra = (): RespaldoGbiv => JSON.parse(readFileSync(new URL('./datos/gbiv-muestra.json', import.meta.url), 'utf8'));
let db: Db;
// Una finca nueva, sin zonas ni animales, como la que se crea para migrar.
const FINCA = '00000000-0000-4000-8000-0000000000b1';

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await db.transaccion((tx) => tx.query(`insert into empresas (id, nombre, region) values ($1, 'BIV migrada', 'zona_norte')`, [FINCA]));
});

const migrar = (r: RespaldoGbiv = muestra()) => db.transaccion((tx) => migrarBiv(tx, FINCA, r));
const uno = async <T>(sql: string, params: unknown[] = [FINCA]) => db.transaccion(async (tx) => (await tx.query<T>(sql, params)).rows[0]);

describe('migración de BIV', () => {
  it('pasa la muestra con paridad en conteos, kilos, inversión, gastos, ventas y ganancia', async () => {
    const r = muestra();
    const { paridad, resumen } = await migrar(r);
    const de = (campo: string) => paridad.find((p) => p.campo === campo)!;
    expect(de('Animales en finca')).toMatchObject({ appVieja: 3, nueva: 3, ok: true });
    expect(de('Vendidos')).toMatchObject({ appVieja: 4, nueva: 4, ok: true });
    expect(de('Muertos')).toMatchObject({ appVieja: 1, nueva: 1, ok: true });
    const kg = r.animales.reduce((s, a) => s + a.peso, 0) + r.ventas.reduce((s, v) => s + v.pesoCompra, 0) + r.defunciones.reduce((s, x) => s + x.peso, 0);
    expect(de('Kilos de compra')).toMatchObject({ appVieja: kg, nueva: kg, ok: true });
    const inversion = r.animales.reduce((s, a) => s + a.totalCompra, 0);
    expect(de('Inversión en finca')).toMatchObject({ appVieja: inversion, nueva: inversion, ok: true });
    const gastos = r.gastos.reduce((s, g) => s + g.total, 0);
    expect(de('Total de gastos')).toMatchObject({ appVieja: gastos, nueva: gastos, ok: true });
    const ventas = r.ventas.reduce((s, v) => s + v.montoVenta, 0);
    expect(de('Total de ventas')).toMatchObject({ appVieja: ventas, nueva: ventas, ok: true });
    const ganancia = r.ventas.reduce((s, v) => s + v.ganNeta, 0);
    expect(de('Ganancia neta de las ventas').appVieja).toBe(ganancia);
    expect(Math.abs(de('Ganancia neta de las ventas').nueva - ganancia)).toBeLessThanOrEqual(toleranciaGanancia(r));
    expect(toleranciaGanancia(r)).toBeLessThan(200);
    expect(paridad.every((p) => p.ok)).toBe(true);
    expect(resumen).toMatchObject({ animales: 8, lotes: 2, pesajes: 1 });

    // El lote del 01/06 a Limonal, como en la app vieja.
    const lote = await uno<{ subasta: string; comision_pct: number; adelanto: number; estado: string; n: number }>(
      `select l.subasta, l.comision_pct, l.adelanto, l.estado, count(v.id)::int as n from ventas_lotes l join ventas v on v.lote_id = l.id
        where l.empresa_id = $1 and l.fecha = '2026-06-01' group by l.id`);
    expect(lote).toMatchObject({ subasta: 'Limonal', comision_pct: 3.5, adelanto: 15000, estado: 'liquidado', n: 2 });
    // Los gastos de la vaca 414 quedan como costos suyos (los encontró por arete y fechas).
    const costos = await uno<{ c: number }>(
      `select coalesce(sum(c.monto), 0)::float as c from costos_animal c join animales a on a.id = c.animal_id where a.empresa_id = $1 and a.arete = '414'`);
    expect(costos.c).toBe(2313);
    // Las 11 zonas de la app vieja.
    expect((await uno<{ n: number }>(`select count(*)::int as n from zonas where empresa_id = $1`)).n).toBe(11);
  });

  it('flete ausente y cd "No": quedan en 0 y falso', async () => {
    await migrar();
    const a = await uno<{ cd: boolean; iv: boolean; flete: number; total_compra: number }>(
      `select a.cd, a.iv, l.flete::float as flete, l.total_compra::float as total_compra from animales a join compra_lineas l on l.animal_id = a.id
        where a.empresa_id = $1 and a.arete = '151'`);
    expect(a).toMatchObject({ cd: false, iv: false, flete: 0, total_compra: 36000 });
  });

  it('correrla dos veces: la segunda dice que la finca ya tiene datos y no toca nada', async () => {
    await migrar();
    const antes = (await uno<{ n: number }>(`select count(*)::int as n from animales where empresa_id = $1`)).n;
    await expect(migrar()).rejects.toThrow('La finca ya tiene datos');
    expect((await uno<{ n: number }>(`select count(*)::int as n from animales where empresa_id = $1`)).n).toBe(antes);
  });

  it('dos animales en finca con el mismo arete: pasan los dos, el segundo como 210-B con una nota para revisar', async () => {
    const r = muestra();
    r.animales = [
      { ...r.animales[0], id: 'v1', arete: '210', fecha: '2026-04-22', tipo: 'Ternera' },
      { ...r.animales[1], id: 'v2', arete: '210', fecha: '2026-05-22', tipo: 'Vaca' },
      ...r.animales.slice(2),
    ];
    r.gastos = r.gastos.filter((g) => !r.animales.some((a) => a.id === g.animalId));
    r.pesajes = []; // la pesa de la muestra era del animal que aquí cambió de id
    const { resumen, paridad } = await migrar(r);
    expect(resumen.aretesRepetidos).toBe(1);
    expect(paridad.every((p) => p.ok)).toBe(true);
    const filas = await db.transaccion(async (tx) => (await tx.query<{ arete: string; tipo: string; obs: string | null }>(
      `select arete, tipo, obs from animales where empresa_id = $1 and arete like '210%' order by arete`, [FINCA])).rows);
    expect(filas).toEqual([
      { arete: '210', tipo: 'Ternera', obs: null },
      { arete: '210-B', tipo: 'Vaca', obs: 'En la app vieja tenía el arete 210, igual que otro animal en finca: revise el arete.' },
    ]);
  });

  it('un gasto anterior al ingreso del animal en finca va al animal con ese arete que estaba en esas fechas', async () => {
    // Real: un 826 se vendió el 13/04 con gastos del 11 al 13/04, y la app vieja los dejó pegados al 826 comprado el 15/05.
    const r = muestra();
    r.ventas.push({ id: 'v826', loteId: 'imp_2026-04-13', animalId: 'imp00380', fechaVenta: '2026-04-13', subastaVenta: 'Limonal', arete: '826', tipo: 'Vaca',
      fechaCompra: '2026-04-09', origen: 'Upaleña', pesoCompra: 364, pesoVenta: 341, precioKgCompra: 800, precioKg: 950, montoVenta: 323950, totalCompra: 291200,
      comision: 9668, adelanto: 5714, fleteVenta: 0, gastoFinca: 2313, ganNeta: 15054 });
    const { paridad } = await migrar(r);
    expect(paridad.find((p) => p.campo === 'Ganancia neta de las ventas')!.ok).toBe(true);
    const costos = await db.transaccion(async (tx) => (await tx.query<{ estado: string; c: number }>(
      `select a.estado, coalesce(sum(c.monto), 0)::float as c from animales a left join costos_animal c on c.animal_id = a.id
        where a.empresa_id = $1 and a.arete = '826' group by a.estado order by a.estado`, [FINCA])).rows);
    expect(costos).toEqual([{ estado: 'en_finca', c: 0 }, { estado: 'vendido', c: 2313 }]);
  });

  it('no toca las otras fincas', async () => {
    const antes = (await uno<{ n: number }>(`select count(*)::int as n from zonas where empresa_id = $1`, [IDS.biv])).n;
    await migrar();
    expect((await uno<{ n: number }>(`select count(*)::int as n from zonas where empresa_id = $1`, [IDS.biv])).n).toBe(antes);
  });
});

describe('respaldos raros: no se migra nada y se dice qué revisar', () => {
  it('un animal de la lista que no está «En Finca»', async () => {
    const r = muestra();
    r.animales[0] = { ...r.animales[0], estado: 'Vendido' };
    await expect(migrar(r)).rejects.toThrow(`${r.animales[0].arete} tiene estado «Vendido»`);
    expect((await uno<{ n: number }>(`select count(*)::int as n from animales where empresa_id = $1`)).n).toBe(0);
  });

  it('un monto escrito como texto', async () => {
    const r = muestra();
    (r.animales[1] as unknown as Record<string, unknown>).totalCompra = '36.000';
    await expect(migrar(r)).rejects.toThrow(`totalCompra del animal ${r.animales[1].arete} no es un número («36.000»)`);
  });

  it('una pesa de un animal que no existe cuenta en la paridad', async () => {
    const r = muestra();
    r.pesajes = [...(r.pesajes ?? []), { id: 'px', animalId: 'no-existe', fecha: '2026-06-10', peso: 300, nota: '' }];
    const { paridad } = await migrar(r);
    expect(paridad.find((p) => p.campo === 'Líneas de pesa')).toMatchObject({ appVieja: 2, nueva: 1, ok: false });
  });

  it('las notas de las pesas se guardan', async () => {
    const r = muestra();
    r.pesajes = [{ ...r.pesajes![0], nota: 'Después de vacunar' }];
    await migrar(r);
    expect((await uno<{ nota: string }>(`select nota from pesajes where empresa_id = $1`)).nota).toBe('App vieja · Después de vacunar');
  });
});

describe('a qué finca se migra', () => {
  const elegir = (o: Parameters<typeof empresaParaMigrar>[1]) => db.transaccion((tx) => empresaParaMigrar(tx, o));

  it('--crear con un nombre que ya existe: no crea otra', async () => {
    await expect(elegir({ crear: 'BIV' })).rejects.toThrow('Ya existe una finca llamada BIV');
    expect((await uno<{ n: number }>(`select count(*)::int as n from empresas where nombre = $1`, ['BIV'])).n).toBe(1);
  });

  it('--crear con --dueno: crea la finca y deja al dueño como miembro', async () => {
    const id = await elegir({ crear: 'BIV Nueva', region: 'zona_norte', dueno: 'Dueno@Prueba.cr' });
    const m = await uno<{ rol: string }>(`select rol from miembros where empresa_id = $1 and usuario_id = $2`, [id, IDS.dueno]);
    expect(m.rol).toBe('dueno');
  });

  it('un dueño que no tiene cuenta: no crea nada', async () => {
    await expect(elegir({ crear: 'BIV Nueva', dueno: 'nadie@prueba.cr' })).rejects.toThrow('No hay una cuenta con el correo nadie@prueba.cr');
    expect((await uno<{ n: number }>(`select count(*)::int as n from empresas where nombre = $1`, ['BIV Nueva'])).n).toBe(0);
  });

  it('--empresa existente: la usa (y agrega al dueño si se pide)', async () => {
    expect(await elegir({ empresa: FINCA, dueno: 'dueno@prueba.cr' })).toBe(FINCA);
    expect((await uno<{ rol: string }>(`select rol from miembros where empresa_id = $1 and usuario_id = $2`, [FINCA, IDS.dueno])).rol).toBe('dueno');
    await expect(elegir({ empresa: '00000000-0000-4000-8000-00000000dead' })).rejects.toThrow('No existe la finca');
  });
});
