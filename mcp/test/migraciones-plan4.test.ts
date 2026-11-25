import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);
const empleadosDe = (u: string) => como(u, async (tx) => (await tx.query<{ nombre: string }>(`select nombre from empleados order by nombre`)).rows.map((f) => f.nombre));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await como(IDS.dueno, (tx) => tx.query(
    `insert into empleados (empresa_id, nombre, puesto, salario, tipo_salario, frecuencia, ingreso) values ($1, 'Juan Mora', 'Peón', 373092.30, 'mensual', 'quincenal', '2024-01-10')`, [IDS.biv]));
});

describe('quién ve la planilla', () => {
  it('dueño y contador sí; el peón nunca; otra finca tampoco', async () => {
    expect(await empleadosDe(IDS.dueno)).toEqual(['Juan Mora']);
    expect(await empleadosDe(IDS.contador)).toEqual(['Juan Mora']);
    expect(await empleadosDe(IDS.peon)).toEqual([]);
    expect(await empleadosDe(IDS.dueno2)).toEqual([]);
  });

  it('el administrador solo si el dueño le activa ve_planilla, y no se lo activa él mismo', async () => {
    expect(await empleadosDe(IDS.admin)).toEqual([]);
    await como(IDS.admin, (tx) => tx.query(`update miembros set ve_planilla = true where usuario_id = $1 and empresa_id = $2`, [IDS.admin, IDS.biv]));
    expect(await empleadosDe(IDS.admin)).toEqual([]);
    await como(IDS.dueno, (tx) => tx.query(`update miembros set ve_planilla = true where usuario_id = $1 and empresa_id = $2`, [IDS.admin, IDS.biv]));
    expect(await empleadosDe(IDS.admin)).toEqual(['Juan Mora']);
  });

  it('el peón no inserta empleados', async () => {
    await expect(como(IDS.peon, (tx) => tx.query(
      `insert into empleados (empresa_id, nombre, puesto, salario, tipo_salario, frecuencia, ingreso) values ($1, 'X', 'P', 1, 'diario', 'semanal', '2026-01-01')`, [IDS.biv])))
      .rejects.toThrow(/row-level security|permission denied/);
  });
});

describe('tablas legales', () => {
  it('todos las leen; nadie las escribe', async () => {
    const tasas = await como(IDS.peon, async (tx) => (await tx.query<{ patronal: string; obrero: string }>(
      `select patronal::text, obrero::text from tasas_ccss where vigente_desde = '2026-01-01'`)).rows);
    expect(tasas).toEqual([{ patronal: '0.2683', obrero: '0.1083' }]);
    const minimos = await como(IDS.dueno, async (tx) => (await tx.query<{ m: string }>(
      `select mensual::text as m from salarios_minimos where categoria = 'no_calificado' order by vigente_desde`)).rows.map((f) => f.m));
    expect(minimos).toEqual(['373092.30', '379434.87']);
    await expect(como(IDS.dueno, (tx) => tx.query(`insert into tasas_ccss values ('2028-01-01', 0.3, 0.1)`))).rejects.toThrow(/permission denied/);
  });

  it('cesantía hasta 13 años o más (el tope de 8 es sobre los años pagados) y preaviso en la tabla', async () => {
    const c = await como(IDS.dueno, async (tx) => (await tx.query<{ anios: number; dias: number }>(
      `select anios::float8 as anios, dias::float8 as dias from tabla_cesantia order by anios`)).rows);
    expect(c.at(-1)).toEqual({ anios: 13, dias: 20 });
    const p = await como(IDS.dueno, async (tx) => (await tx.query<{ desde_meses: number; dias: number }>(
      `select desde_meses, dias from tabla_preaviso order by desde_meses`)).rows);
    expect(p).toEqual([{ desde_meses: 3, dias: 7 }, { desde_meses: 6, dias: 15 }, { desde_meses: 12, dias: 30 }]);
  });
});

describe('una planilla aprobada no se toca', () => {
  it('sus líneas no se editan ni se borran', async () => {
    const ids = await como(IDS.dueno, async (tx) => {
      const p = (await tx.query<{ id: string }>(`insert into planillas (empresa_id, desde, hasta) values ($1, '2026-11-01', '2026-11-15') returning id`, [IDS.biv])).rows[0].id;
      const e = (await tx.query<{ id: string }>(`select id from empleados limit 1`)).rows[0].id;
      const l = (await tx.query<{ id: string }>(
        `insert into planilla_lineas (empresa_id, planilla_id, empleado_id, dias, bruto, rebajo_ccss, neto, patronal_ccss, ins) values ($1, $2, $3, 15, 100, 10, 90, 27, 0) returning id`,
        [IDS.biv, p, e])).rows[0].id;
      await tx.query(`update planillas set estado = 'aprobada' where id = $1`, [p]);
      return { p, l };
    });
    await expect(como(IDS.dueno, (tx) => tx.query(`update planilla_lineas set neto = 1 where id = $1`, [ids.l]))).rejects.toThrow(/aprobada/);
    await expect(como(IDS.dueno, (tx) => tx.query(`delete from planilla_lineas where id = $1`, [ids.l]))).rejects.toThrow(/aprobada/);
    await expect(como(IDS.dueno, (tx) => tx.query(`update planillas set estado = 'borrador' where id = $1`, [ids.p]))).rejects.toThrow(/aprobada/);
  });
});

describe('planilla aprobada: sin atajos', () => {
  it('no se puede mover una línea a una planilla aprobada ni borrar la planilla aprobada; un borrador sí se borra', async () => {
    const r = await como(IDS.dueno, async (tx) => {
      const e = (await tx.query<{ id: string }>(`select id from empleados limit 1`)).rows[0].id;
      const nueva = async (desde: string) => (await tx.query<{ id: string }>(`insert into planillas (empresa_id, desde, hasta) values ($1, $2, $2) returning id`, [IDS.biv, desde])).rows[0].id;
      const aprobada = await nueva('2026-11-01');
      const borrador = await nueva('2026-11-16');
      const linea = (p: string) => tx.query<{ id: string }>(
        `insert into planilla_lineas (empresa_id, planilla_id, empleado_id, dias, bruto, rebajo_ccss, neto, patronal_ccss, ins) values ($1, $2, $3, 1, 1, 0, 1, 0, 0) returning id`, [IDS.biv, p, e]);
      await linea(aprobada);
      const l = (await linea(borrador)).rows[0].id;
      await tx.query(`update planillas set estado = 'aprobada' where id = $1`, [aprobada]);
      return { aprobada, borrador, l };
    });
    await expect(como(IDS.dueno, (tx) => tx.query(`update planilla_lineas set planilla_id = $1 where id = $2`, [r.aprobada, r.l]))).rejects.toThrow(/aprobada/);
    await expect(como(IDS.dueno, (tx) => tx.query(`delete from planillas where id = $1`, [r.aprobada]))).rejects.toThrow(/aprobada/);
    await como(IDS.dueno, (tx) => tx.query(`delete from planillas where id = $1`, [r.borrador]));
    const quedan = await db.transaccion(async (tx) => (await tx.query(`select 1 from planillas where id = $1`, [r.borrador])).rows.length);
    expect(quedan).toBe(0);
  });
});
