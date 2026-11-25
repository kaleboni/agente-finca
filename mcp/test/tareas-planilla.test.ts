import { beforeEach, describe, expect, it } from 'vitest';
import { recordatoriosPlanilla } from '../src/calculos/recordatorios.js';
import { ejecutarTareasDiarias } from '../src/dominio/tareas.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
const avisos = (u: keyof typeof IDS, tipo: string) => db.transaccion(async (tx) => (await tx.query<{ clave: string }>(
  `select clave from notificaciones where usuario_id = $1 and tipo = $2`, [IDS[u], tipo])).rows.map((r) => r.clave));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await db.transaccion((tx) => tx.query(
    `insert into empleados (empresa_id, nombre, puesto, salario, tipo_salario, frecuencia, ingreso) values ($1, 'Juan', 'Peón', 373092.30, 'mensual', 'quincenal', '2024-01-01')`, [IDS.biv]));
});

describe('cuándo toca pagar', () => {
  it('semanal los viernes; quincenal el 15 y el último día; mensual el último día; CCSS el 10', () => {
    const tipos = (f: string[], hoy: string) => recordatoriosPlanilla(f, hoy).map((r) => r.tipo);
    expect(tipos(['semanal'], '2026-12-11')).toEqual(['pago_planilla']);
    expect(tipos(['semanal'], '2026-12-10')).toEqual(['pago_ccss']);
    expect(tipos(['quincenal'], '2026-12-15')).toEqual(['pago_planilla']);
    expect(tipos(['quincenal'], '2026-12-31')).toEqual(['pago_planilla']);
    expect(tipos(['mensual'], '2026-12-15')).toEqual([]);
    expect(tipos(['mensual'], '2027-02-28')).toEqual(['pago_planilla']);
    expect(tipos([], '2026-12-10')).toEqual([]);
  });
});

describe('recordatorios de planilla en la tarea diaria', () => {
  it('el 15 llega el pago de planilla al dueño y al contador, no al peón ni al administrador sin permiso', async () => {
    await ejecutarTareasDiarias(db, '2026-12-15');
    expect(await avisos('dueno', 'pago_planilla')).toHaveLength(1);
    expect(await avisos('contador', 'pago_planilla')).toHaveLength(1);
    expect(await avisos('peon', 'pago_planilla')).toEqual([]);
    expect(await avisos('admin', 'pago_planilla')).toEqual([]);
  });

  it('el 10 llega el de la CCSS; dos corridas no duplican', async () => {
    await ejecutarTareasDiarias(db, '2026-12-10');
    await ejecutarTareasDiarias(db, '2026-12-10');
    expect(await avisos('dueno', 'pago_ccss')).toHaveLength(1);
  });
});
