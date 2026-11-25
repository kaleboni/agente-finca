import { beforeEach, describe, expect, it } from 'vitest';
import { lineaPlanilla } from '../src/calculos/planilla.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { herramientasDe, llamar as llamarCon, type Usuario } from './ayuda/mcp.js';

let db: Db;
const llamar = (u: Usuario, h: string, a: Record<string, unknown> = {}) => llamarCon(db, u, h, a, '2026-11-24');
const LABORALES = ['registrar_empleado', 'empleados', 'preparar_planilla', 'aprobar_planilla', 'anular_planilla', 'ver_planilla',
  'historial_salarial', 'registrar_vacaciones', 'estimar_liquidacion'];

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

const juan = () => llamar('dueno', 'registrar_empleado', {
  nombre: 'Juan Mora', puesto: 'Peón', salario: 373092.3, tipoSalario: 'mensual', frecuencia: 'quincenal', ingreso: '2024-08-01',
});

describe('quién recibe las herramientas de planilla', () => {
  it('dueño y contador; el administrador solo con ve_planilla; el peón nunca', async () => {
    expect(await herramientasDe(db, 'dueno')).toEqual(expect.arrayContaining(LABORALES));
    expect(await herramientasDe(db, 'contador')).toEqual(expect.arrayContaining(LABORALES));
    for (const h of LABORALES) expect(await herramientasDe(db, 'admin')).not.toContain(h);
    for (const h of LABORALES) expect(await herramientasDe(db, 'peon')).not.toContain(h);
    await db.transaccion((tx) => tx.query(`update miembros set ve_planilla = true where usuario_id = $1`, [IDS.admin]));
    expect(await herramientasDe(db, 'admin')).toEqual(expect.arrayContaining(LABORALES));
  });
});

describe('empleados y planilla', () => {
  it('registrar un empleado; bajo el mínimo se guarda con aviso', async () => {
    expect((await juan()).error).toBe(false);
    const r = await llamar('dueno', 'registrar_empleado', {
      nombre: 'Medio Tiempo', puesto: 'Peón', salario: 200000, tipoSalario: 'mensual', frecuencia: 'quincenal', ingreso: '2026-10-01',
    });
    expect(r.error).toBe(false);
    expect(r.texto).toContain('por debajo del salario mínimo');
    expect((await llamar('contador', 'empleados')).datos.empleados.map((e: { nombre: string }) => e.nombre)).toEqual(['Juan Mora', 'Medio Tiempo']);
  });

  it('preparar la quincena da lo mismo que el cálculo y dice que es estimado', async () => {
    await juan();
    const r = await llamar('dueno', 'preparar_planilla', {
      desde: '2026-11-01', hasta: '2026-11-15', lineas: [{ empleado: 'Juan Mora', dias: 12, horasExtra: 4, feriados: 1 }],
    });
    expect(r.error).toBe(false);
    const esperado = lineaPlanilla({ salario: 373092.3, tipoSalario: 'mensual', dias: 12, horasExtra: 4, feriados: 1, otrosIngresos: 0, rebajos: 0, ccss: true, ins: true },
      { patronal: 0.2683, obrero: 0.1083, ins: 0 });
    expect(r.datos.lineas[0]).toMatchObject({ empleado: 'Juan Mora', neto: esperado.neto, bruto: esperado.bruto });
    expect(r.texto).toContain('Estimado: revisar con el contador o el MTSS.');
  });

  it('aprobada: entra al historial; un borrador no', async () => {
    await juan();
    const p1 = (await llamar('dueno', 'preparar_planilla', { desde: '2026-11-01', hasta: '2026-11-15', lineas: [{ empleado: 'Juan Mora', dias: 15 }] })).datos.planillaId;
    await llamar('dueno', 'preparar_planilla', { desde: '2026-11-16', hasta: '2026-11-30', lineas: [{ empleado: 'Juan Mora', dias: 15 }] });
    expect((await llamar('dueno', 'aprobar_planilla', { planilla: p1 })).error).toBe(false);
    const h = (await llamar('contador', 'historial_salarial', { empleado: 'Juan Mora' })).datos.periodos;
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ desde: '2026-11-01', hasta: '2026-11-15' });
    const otra = await llamar('dueno', 'aprobar_planilla', { planilla: p1 });
    expect(otra.error).toBe(true);
  });

  it('la liquidación usa el promedio de las planillas aprobadas', async () => {
    await juan();
    for (const [desde, hasta] of [['2026-06-01', '2026-06-30'], ['2026-07-01', '2026-07-31'], ['2026-08-01', '2026-08-31']]) {
      const p = (await llamar('dueno', 'preparar_planilla', { desde, hasta, lineas: [{ empleado: 'Juan Mora', dias: 30, otrosIngresos: 26907.7 }] })).datos.planillaId;
      await llamar('dueno', 'aprobar_planilla', { planilla: p });
    }
    const r = await llamar('dueno', 'estimar_liquidacion', { empleado: 'Juan Mora', fechaSalida: '2026-09-01', motivo: 'despido_responsabilidad' });
    expect(r.error).toBe(false);
    expect(r.datos.salarioDiarioPromedio).toBe(13333.33);
    expect(r.datos.preaviso.dias).toBe(30);
    expect(r.texto).toContain('Estimado: revisar con el contador o el MTSS.');
  });
});

describe('correcciones de la revisión', () => {
  it('quincenal con salida a mitad de mes: el promedio es el salario diario real', async () => {
    await llamar('dueno', 'registrar_empleado', { nombre: 'Ana', puesto: 'Peón', salario: 300000, tipoSalario: 'mensual', frecuencia: 'quincenal', ingreso: '2024-01-01' });
    for (let m = 5; m <= 11; m++) {
      const mm = String(m).padStart(2, '0');
      const fin = new Date(Date.UTC(2026, m, 0)).getUTCDate();
      for (const [desde, hasta] of [[`2026-${mm}-01`, `2026-${mm}-15`], [`2026-${mm}-16`, `2026-${mm}-${fin}`]]) {
        if (hasta > '2026-11-20') continue;
        const p = (await llamar('dueno', 'preparar_planilla', { desde, hasta, lineas: [{ empleado: 'Ana', dias: 15 }] })).datos.planillaId;
        await llamar('dueno', 'aprobar_planilla', { planilla: p });
      }
    }
    const r = await llamar('dueno', 'estimar_liquidacion', { empleado: 'Ana', fechaSalida: '2026-11-20', motivo: 'renuncia' });
    expect(r.datos.salarioDiarioPromedio).toBe(10000);
  });

  it('un PDF de planilla generado no se reclasifica para mandárselo al peón', async () => {
    await juan();
    const p = (await llamar('dueno', 'preparar_planilla', { desde: '2026-11-01', hasta: '2026-11-15', lineas: [{ empleado: 'Juan Mora', dias: 15 }] })).datos.planillaId;
    const doc = await db.transaccion(async (tx) => (await tx.query<{ id: string }>(
      `insert into documentos (empresa_id, creado_por, origen, tipo, nombre, mime, tamano, ruta, dinero) values ($1, $2, 'generado', 'planilla', 'p.pdf', 'application/pdf', 1, 'x', true) returning id`,
      [IDS.biv, IDS.dueno])).rows[0].id);
    void p;
    const r = await llamar('dueno', 'clasificar_documento', { documentoId: doc, tipo: 'otro' });
    const fila = await db.transaccion(async (tx) => (await tx.query<{ tipo: string; laboral: boolean }>(`select tipo, laboral from documentos where id = $1`, [doc])).rows[0]);
    expect(fila).toEqual({ tipo: 'planilla', laboral: true });
    expect(r.texto).not.toMatch(/quedó como otro/);
  });

  it('editar un empleado (aumento) y darlo de baja al guardar su liquidación', async () => {
    await juan();
    expect((await llamar('dueno', 'editar_empleado', { empleado: 'Juan Mora', salario: 400000 })).error).toBe(false);
    expect((await llamar('contador', 'empleados')).datos.empleados[0].salario).toBe(400000);
    await llamar('dueno', 'estimar_liquidacion', { empleado: 'Juan Mora', fechaSalida: '2026-11-20', motivo: 'renuncia', guardar: true });
    expect((await llamar('contador', 'empleados')).datos.empleados).toEqual([]);
    const e = await db.transaccion(async (tx) => (await tx.query<{ salida: string; activo: boolean }>(`select to_char(salida, 'YYYY-MM-DD') as salida, activo from empleados`)).rows[0]);
    expect(e).toEqual({ salida: '2026-11-20', activo: false });
  });

  it('el dueño activa la planilla al administrador y pone la tasa del INS; nadie más', async () => {
    const r = await llamar('dueno', 'configurar_planilla', { insTasa: 0.035, administradorVePlanilla: true });
    expect(r.error).toBe(false);
    expect(await herramientasDe(db, 'admin')).toEqual(expect.arrayContaining(['preparar_planilla']));
    expect(await herramientasDe(db, 'contador')).not.toContain('configurar_planilla');
    await juan();
    const p = await llamar('dueno', 'preparar_planilla', { desde: '2026-11-01', hasta: '2026-11-15', lineas: [{ empleado: 'Juan Mora', dias: 15 }] });
    expect(p.datos.totales.ins).toBeGreaterThan(0);
  });

  it('sin tasa del INS, la planilla lo avisa', async () => {
    await juan();
    const p = await llamar('dueno', 'preparar_planilla', { desde: '2026-11-01', hasta: '2026-11-15', lineas: [{ empleado: 'Juan Mora', dias: 15 }] });
    expect(p.texto).toContain('No hay tasa de la póliza del INS');
  });

  it('vacaciones: muchas acumuladas se avisan; se pueden dar a mano', async () => {
    await llamar('dueno', 'registrar_empleado', { nombre: 'Viejo', puesto: 'Peón', salario: 300000, tipoSalario: 'mensual', frecuencia: 'mensual', ingreso: '2016-01-01' });
    const r = await llamar('dueno', 'estimar_liquidacion', { empleado: 'Viejo', fechaSalida: '2026-11-20', motivo: 'renuncia' });
    expect(r.texto).toContain('vacaciones pendientes');
    const m = await llamar('dueno', 'estimar_liquidacion', { empleado: 'Viejo', fechaSalida: '2026-11-20', motivo: 'renuncia', vacacionesPendientes: 6 });
    expect(m.datos.vacaciones.dias).toBe(6);
  });
});
