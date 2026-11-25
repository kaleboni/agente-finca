import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { redondear2 } from '../calculos/numeros.js';
import { ESTIMADO, liquidacion, lineaPlanilla, salarioDiario, type Motivo } from '../calculos/planilla.js';
import { minimoVigente, tablasLiquidacion, tasasVigentes } from '../dominio/tablas-legales.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';
import { agregar, LECTURA, normalizar, REGISTRO, zFecha } from './comun.js';
import { colones, fecha, tabla } from './formato.js';

interface Empleado {
  id: string; nombre: string; puesto: string; salario: number; tipoSalario: 'diario' | 'mensual'; frecuencia: string;
  ingreso: string; ccss: boolean; ins: boolean; activo: boolean;
}

const COLS_EMPLEADO = `id, nombre, puesto, salario::float8 as salario, tipo_salario as "tipoSalario", frecuencia,
  to_char(ingreso, 'YYYY-MM-DD') as ingreso, ccss, ins, activo`;

async function buscarEmpleado(tx: Tx, empresaId: string, quien: string): Promise<Empleado> {
  const todos = (await tx.query<Empleado>(`select ${COLS_EMPLEADO} from empleados where empresa_id = $1`, [empresaId])).rows;
  const porId = todos.find((e) => e.id === quien);
  if (porId) return porId;
  const buscado = normalizar(quien);
  const exactos = todos.filter((e) => normalizar(e.nombre) === buscado);
  const parciales = exactos.length ? exactos : todos.filter((e) => normalizar(e.nombre).includes(buscado));
  if (parciales.length === 1) return parciales[0];
  if (!parciales.length) throw new ErrorFinca(`No encontré al empleado ${quien}.`);
  throw new ErrorFinca(`Hay varios empleados con ese nombre: ${parciales.map((e) => e.nombre).join(', ')}. ¿Cuál?`);
}

const mensualDe = (e: { salario: number; tipoSalario: 'diario' | 'mensual' }) => (e.tipoSalario === 'mensual' ? e.salario : e.salario * 30);

async function planillaDe(tx: Tx, empresaId: string, id: string) {
  const p = (await tx.query<{ id: string; desde: string; hasta: string; estado: string; totales: Record<string, number> }>(
    `select id, to_char(desde, 'YYYY-MM-DD') as desde, to_char(hasta, 'YYYY-MM-DD') as hasta, estado, totales from planillas
      where empresa_id = $1 and id::text = $2`, [empresaId, id])).rows[0];
  if (!p) throw new ErrorFinca('No encontré esa planilla.');
  return p;
}

/** Planilla y liquidación (solo quien ve planilla: dueño, contador o administrador con permiso). Todo es estimado. */
export function registrarHerramientasPlanilla(server: McpServer, ctx: Contexto): void {
  const empresaId = ctx.identidad.empresaId;

  agregar(server, ctx, 'registrar_empleado', {
    description: 'Registra un empleado de la finca: nombre, puesto, salario (diario o mensual), frecuencia de pago, fecha de ingreso, si cotiza a la CCSS y si tiene póliza del INS.',
    inputSchema: {
      nombre: z.string().min(1).max(120), cedula: z.string().optional(), puesto: z.string().min(1),
      salario: z.number().positive(), tipoSalario: z.enum(['diario', 'mensual']), frecuencia: z.enum(['semanal', 'quincenal', 'mensual']),
      ingreso: zFecha, ccss: z.boolean().optional(), ins: z.boolean().optional(),
    },
    annotations: REGISTRO,
  }, async (a: { nombre: string; cedula?: string; puesto: string; salario: number; tipoSalario: 'diario' | 'mensual'; frecuencia: string; ingreso: string; ccss?: boolean; ins?: boolean }, tx) => {
    const id = (await tx.query<{ id: string }>(
      `insert into empleados (empresa_id, nombre, cedula, puesto, salario, tipo_salario, frecuencia, ingreso, ccss, ins)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
      [empresaId, a.nombre.trim(), a.cedula ?? null, a.puesto, a.salario, a.tipoSalario, a.frecuencia, a.ingreso, a.ccss ?? true, a.ins ?? true])).rows[0].id;
    const minimo = await minimoVigente(tx, 'no_calificado', ctx.hoy());
    const bajo = minimo !== null && mensualDe(a) < minimo;
    const aviso = bajo ? ` Ojo: está por debajo del salario mínimo de ${colones(minimo!)} al mes (si es medio tiempo, está bien).` : '';
    return { texto: `Listo: ${a.nombre} quedó registrado como ${a.puesto}.${aviso}`, datos: { empleadoId: id, bajoMinimo: bajo } };
  });

  agregar(server, ctx, 'editar_empleado', {
    description: 'Cambia los datos de un empleado (aumento de salario, puesto, frecuencia, CCSS, INS) o lo da de baja o de alta. Mantiene su antigüedad e historial.',
    inputSchema: {
      empleado: z.string().min(1), nombre: z.string().min(1).max(120).optional(), puesto: z.string().min(1).optional(), salario: z.number().positive().optional(),
      tipoSalario: z.enum(['diario', 'mensual']).optional(), frecuencia: z.enum(['semanal', 'quincenal', 'mensual']).optional(),
      ccss: z.boolean().optional(), ins: z.boolean().optional(), activo: z.boolean().optional(), salida: zFecha.optional(),
    },
    annotations: REGISTRO,
  }, async (a: { empleado: string; nombre?: string; puesto?: string; salario?: number; tipoSalario?: string; frecuencia?: string; ccss?: boolean; ins?: boolean; activo?: boolean; salida?: string }, tx) => {
    const e = await buscarEmpleado(tx, empresaId, a.empleado);
    const campos: [string, unknown][] = ([['nombre', a.nombre], ['puesto', a.puesto], ['salario', a.salario], ['tipo_salario', a.tipoSalario],
      ['frecuencia', a.frecuencia], ['ccss', a.ccss], ['ins', a.ins], ['activo', a.activo], ['salida', a.salida]] as [string, unknown][]).filter(([, v]) => v !== undefined);
    if (!campos.length) throw new ErrorFinca('Diga qué cambiar.');
    await tx.query(`update empleados set ${campos.map(([c], i) => `${c} = $${i + 2}`).join(', ')} where id = $1`, [e.id, ...campos.map(([, v]) => v)]);
    return { texto: `Listo: actualicé a ${e.nombre}.`, datos: { empleadoId: e.id, cambios: Object.fromEntries(campos) } };
  });

  agregar(server, ctx, 'configurar_planilla', {
    description: 'Solo el dueño: la tasa de la póliza de Riesgos del Trabajo del INS de la finca (fracción, por ejemplo 0.035) y si los administradores ven la planilla.',
    inputSchema: { insTasa: z.number().min(0).max(0.5).optional(), administradorVePlanilla: z.boolean().optional() },
    annotations: REGISTRO,
  }, async (a: { insTasa?: number; administradorVePlanilla?: boolean }, tx) => {
    if (a.insTasa === undefined && a.administradorVePlanilla === undefined) throw new ErrorFinca('Diga qué configurar.');
    if (a.insTasa !== undefined) await tx.query(`update empresas set ins_tasa = $2 where id = $1`, [empresaId, a.insTasa]);
    if (a.administradorVePlanilla !== undefined) {
      await tx.query(`update miembros set ve_planilla = $2 where empresa_id = $1 and rol = 'administrador'`, [empresaId, a.administradorVePlanilla]);
    }
    const partes = [
      ...(a.insTasa !== undefined ? [`póliza INS al ${String(redondear2(a.insTasa * 100)).replace('.', ',')} %`] : []),
      ...(a.administradorVePlanilla !== undefined ? [a.administradorVePlanilla ? 'el administrador ya ve la planilla' : 'el administrador ya no ve la planilla'] : []),
    ];
    return { texto: `Listo: ${partes.join('; ')}.`, datos: a };
  });

  agregar(server, ctx, 'empleados', {
    description: 'Los empleados de la finca con su salario, frecuencia de pago e ingreso.',
    inputSchema: { incluirInactivos: z.boolean().optional() },
    annotations: LECTURA,
  }, async (a: { incluirInactivos?: boolean }, tx) => {
    const lista = (await tx.query<Empleado>(`select ${COLS_EMPLEADO} from empleados where empresa_id = $1 ${a.incluirInactivos ? '' : 'and activo'} order by nombre`, [empresaId])).rows;
    if (!lista.length) return { texto: 'No hay empleados registrados.', datos: { empleados: [] } };
    return {
      texto: tabla(['Nombre', 'Puesto', 'Salario', 'Frecuencia', 'Ingreso'],
        lista.map((e) => [e.nombre, e.puesto, `${colones(e.salario)} ${e.tipoSalario === 'diario' ? 'al día' : 'al mes'}`, e.frecuencia, fecha(e.ingreso)])),
      datos: { empleados: lista },
    };
  });

  agregar(server, ctx, 'preparar_planilla', {
    description: 'Prepara (borrador) la planilla de un periodo con los totales de cada empleado: días trabajados, horas extra, feriados trabajados, '
      + 'otros ingresos y rebajos. Calcula bruto, rebajo de la CCSS, neto, cargas patronales e INS con las tasas vigentes al cierre. Es un estimado.',
    inputSchema: {
      desde: zFecha, hasta: zFecha,
      lineas: z.array(z.object({
        empleado: z.string().min(1), dias: z.number().min(0), horasExtra: z.number().min(0).optional(), feriados: z.number().min(0).optional(),
        otrosIngresos: z.number().optional(), rebajos: z.number().min(0).optional(),
      })).min(1),
    },
    annotations: REGISTRO,
  }, async (a: { desde: string; hasta: string; lineas: { empleado: string; dias: number; horasExtra?: number; feriados?: number; otrosIngresos?: number; rebajos?: number }[] }, tx) => {
    if (a.hasta < a.desde) throw new ErrorFinca('La fecha final va después de la inicial.');
    const tasas = await tasasVigentes(tx, empresaId, a.hasta);
    const planillaId = (await tx.query<{ id: string }>(`insert into planillas (empresa_id, desde, hasta) values ($1, $2, $3) returning id`,
      [empresaId, a.desde, a.hasta])).rows[0].id;
    const lineas: ({ empleado: string; dias: number } & ReturnType<typeof lineaPlanilla>)[] = [];
    for (const l of a.lineas) {
      const e = await buscarEmpleado(tx, empresaId, l.empleado);
      const c = lineaPlanilla({ salario: e.salario, tipoSalario: e.tipoSalario, dias: l.dias, horasExtra: l.horasExtra ?? 0, feriados: l.feriados ?? 0,
        otrosIngresos: l.otrosIngresos ?? 0, rebajos: l.rebajos ?? 0, ccss: e.ccss, ins: e.ins }, tasas);
      await tx.query(
        `insert into planilla_lineas (empresa_id, planilla_id, empleado_id, dias, horas_extra, feriados, otros_ingresos, rebajos, bruto, rebajo_ccss, neto, patronal_ccss, ins)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [empresaId, planillaId, e.id, l.dias, l.horasExtra ?? 0, l.feriados ?? 0, l.otrosIngresos ?? 0, l.rebajos ?? 0, c.bruto, c.rebajoCcss, c.neto, c.patronalCcss, c.ins]);
      lineas.push({ empleado: e.nombre, dias: l.dias, ...c });
    }
    const suma = (k: 'bruto' | 'rebajoCcss' | 'neto' | 'patronalCcss' | 'ins') => redondear2(lineas.reduce((s, x) => s + x[k], 0));
    const totales = { bruto: suma('bruto'), rebajoCcss: suma('rebajoCcss'), neto: suma('neto'), patronalCcss: suma('patronalCcss'), ins: suma('ins') };
    const costo = redondear2(totales.bruto + totales.patronalCcss + totales.ins);
    const sinIns = tasas.ins === 0 && a.lineas.length > 0
      ? '\nNo hay tasa de la póliza del INS configurada: el costo no la incluye (el dueño la pone con configurar_planilla).' : '';
    await tx.query(`update planillas set totales = $2 where id = $1`, [planillaId, JSON.stringify({ ...totales, costoTotal: costo })]);
    return {
      texto: `Planilla del ${fecha(a.desde)} al ${fecha(a.hasta)} (borrador):\n\n${tabla(['Empleado', 'Días', 'Bruto', 'CCSS obrero', 'Neto', 'CCSS patronal'],
        lineas.map((x) => [x.empleado, x.dias, colones(x.bruto), colones(x.rebajoCcss), colones(x.neto), colones(x.patronalCcss)]))}\n\n`
        + `A pagar a empleados: ${colones(totales.neto)} · Costo total para la finca: ${colones(costo)}.${sinIns}\n${ESTIMADO}`,
      datos: { planillaId, lineas, totales: { ...totales, costoTotal: costo }, tasas },
    };
  });

  agregar(server, ctx, 'aprobar_planilla', {
    description: 'Aprueba una planilla en borrador: desde ahí no se cambia (si hay un error, se anula y se hace otra) y entra al historial salarial.',
    inputSchema: { planilla: z.string().min(1).describe('Id de la planilla') },
    annotations: REGISTRO,
  }, async (a: { planilla: string }, tx) => {
    const p = await planillaDe(tx, empresaId, a.planilla);
    if (p.estado !== 'borrador') throw new ErrorFinca(`Esa planilla ya está ${p.estado}.`);
    await tx.query(`update planillas set estado = 'aprobada', aprobada_por = auth.uid(), aprobada_en = now() where id = $1`, [p.id]);
    return { texto: `Aprobada la planilla del ${fecha(p.desde)} al ${fecha(p.hasta)}.`, datos: { planillaId: p.id } };
  });

  agregar(server, ctx, 'anular_planilla', {
    description: 'Anula una planilla (borrador o aprobada) para hacerla de nuevo. Sale del historial salarial.',
    inputSchema: { planilla: z.string().min(1) },
    annotations: REGISTRO,
  }, async (a: { planilla: string }, tx) => {
    const p = await planillaDe(tx, empresaId, a.planilla);
    if (p.estado === 'anulada') throw new ErrorFinca('Esa planilla ya está anulada.');
    await tx.query(`update planillas set estado = 'anulada' where id = $1`, [p.id]);
    return { texto: `Anulada la planilla del ${fecha(p.desde)} al ${fecha(p.hasta)}.`, datos: { planillaId: p.id } };
  });

  agregar(server, ctx, 'ver_planilla', {
    description: 'Una planilla con sus líneas, o (sin id) las últimas planillas con su estado y totales.',
    inputSchema: { planilla: z.string().optional() },
    annotations: LECTURA,
  }, async (a: { planilla?: string }, tx) => {
    if (!a.planilla) {
      const ps = (await tx.query<{ id: string; desde: string; hasta: string; estado: string; neto: number }>(
        `select id, to_char(desde, 'YYYY-MM-DD') as desde, to_char(hasta, 'YYYY-MM-DD') as hasta, estado, coalesce((totales->>'neto')::float8, 0) as neto
           from planillas where empresa_id = $1 order by hasta desc limit 12`, [empresaId])).rows;
      return { texto: ps.length ? tabla(['Periodo', 'Estado', 'Neto', 'Id'], ps.map((p) => [`${fecha(p.desde)} – ${fecha(p.hasta)}`, p.estado, colones(p.neto), p.id])) : 'No hay planillas.', datos: { planillas: ps } };
    }
    const p = await planillaDe(tx, empresaId, a.planilla);
    const lineas = (await tx.query<{ empleado: string; dias: number; bruto: number; rebajoCcss: number; neto: number }>(
      `select e.nombre as empleado, l.dias::float8 as dias, l.bruto::float8 as bruto, l.rebajo_ccss::float8 as "rebajoCcss", l.neto::float8 as neto
         from planilla_lineas l join empleados e on e.id = l.empleado_id where l.planilla_id = $1 order by e.nombre`, [p.id])).rows;
    return {
      texto: `Planilla del ${fecha(p.desde)} al ${fecha(p.hasta)} (${p.estado}):\n\n${tabla(['Empleado', 'Días', 'Bruto', 'CCSS obrero', 'Neto'],
        lineas.map((l) => [l.empleado, l.dias, colones(l.bruto), colones(l.rebajoCcss), colones(l.neto)]))}\n${ESTIMADO}`,
      datos: { planilla: p, lineas },
    };
  });

  agregar(server, ctx, 'historial_salarial', {
    description: 'Lo que se le ha pagado a un empleado en las planillas aprobadas.',
    inputSchema: { empleado: z.string().min(1) },
    annotations: LECTURA,
  }, async (a: { empleado: string }, tx) => {
    const e = await buscarEmpleado(tx, empresaId, a.empleado);
    const periodos = (await tx.query<{ desde: string; hasta: string; dias: number; bruto: number; neto: number }>(
      `select to_char(p.desde, 'YYYY-MM-DD') as desde, to_char(p.hasta, 'YYYY-MM-DD') as hasta, l.dias::float8 as dias, l.bruto::float8 as bruto, l.neto::float8 as neto
         from planilla_lineas l join planillas p on p.id = l.planilla_id
        where l.empleado_id = $1 and p.estado = 'aprobada' order by p.hasta`, [e.id])).rows;
    return {
      texto: periodos.length ? tabla(['Periodo', 'Días', 'Bruto', 'Neto'], periodos.map((p) => [`${fecha(p.desde)} – ${fecha(p.hasta)}`, p.dias, colones(p.bruto), colones(p.neto)]))
        : `${e.nombre} no tiene planillas aprobadas todavía.`,
      datos: { empleado: e.nombre, periodos },
    };
  });

  agregar(server, ctx, 'registrar_vacaciones', {
    description: 'Registra días de vacaciones que tomó un empleado (cuentan para la liquidación).',
    inputSchema: { empleado: z.string().min(1), desde: zFecha, dias: z.number().positive() },
    annotations: REGISTRO,
  }, async (a: { empleado: string; desde: string; dias: number }, tx) => {
    const e = await buscarEmpleado(tx, empresaId, a.empleado);
    await tx.query(`insert into vacaciones_tomadas (empresa_id, empleado_id, desde, dias) values ($1, $2, $3, $4)`, [empresaId, e.id, a.desde, a.dias]);
    return { texto: `Listo: ${a.dias} días de vacaciones de ${e.nombre} desde el ${fecha(a.desde)}.`, datos: { empleadoId: e.id } };
  });

  agregar(server, ctx, 'estimar_liquidacion', {
    description: 'Estima la liquidación de un empleado por fecha de salida y motivo (despido con responsabilidad patronal, despido justificado o renuncia): '
      + 'salario pendiente, vacaciones, aguinaldo proporcional, preaviso y cesantía. Con guardar, la deja registrada. Es un estimado.',
    inputSchema: {
      empleado: z.string().min(1), fechaSalida: zFecha, motivo: z.enum(['despido_responsabilidad', 'despido_justificado', 'renuncia']),
      salarioPendiente: z.number().min(0).optional(), guardar: z.boolean().optional(),
      vacacionesPendientes: z.number().min(0).optional().describe('Días de vacaciones pendientes, si se saben (reemplaza el cálculo desde el ingreso)'),
    },
    annotations: REGISTRO,
  }, async (a: { empleado: string; fechaSalida: string; motivo: Motivo; salarioPendiente?: number; guardar?: boolean; vacacionesPendientes?: number }, tx) => {
    const e = await buscarEmpleado(tx, empresaId, a.empleado);
    if (a.fechaSalida < e.ingreso) throw new ErrorFinca('La salida no puede ser antes del ingreso.');
    // Lo devengado y los días pagados en las planillas aprobadas de los 6 meses antes de la salida; las de los bordes se prorratean.
    const ventana = (await tx.query<{ bruto: number; dias: number }>(
      `with v as (select ($2::date - interval '6 months')::date + 1 as ini, $2::date as fin),
            t as (select l.bruto, l.dias, p.desde, p.hasta, greatest(p.desde, v.ini) as d0, least(p.hasta, v.fin) as d1
                    from planilla_lineas l join planillas p on p.id = l.planilla_id, v
                   where l.empleado_id = $1 and p.estado = 'aprobada' and p.hasta >= v.ini and p.desde <= v.fin)
       select coalesce(sum(bruto * ((d1 - d0) + 1)::numeric / ((hasta - desde) + 1)), 0)::float8 as bruto,
              coalesce(sum(dias * ((d1 - d0) + 1)::numeric / ((hasta - desde) + 1)), 0)::float8 as dias from t`, [e.id, a.fechaSalida])).rows[0];
    const [y, m] = a.fechaSalida.split('-').map(Number);
    const diciembre = `${m === 12 ? y : y - 1}-12-01`;
    const devengado = (await tx.query<{ t: number }>(
      `select coalesce(sum(l.bruto), 0)::float8 as t from planilla_lineas l join planillas p on p.id = l.planilla_id
        where l.empleado_id = $1 and p.estado = 'aprobada' and p.hasta >= $2::date and p.hasta <= $3::date`, [e.id, diciembre, a.fechaSalida])).rows[0].t;
    const tomadas = (await tx.query<{ t: number }>(`select coalesce(sum(dias), 0)::float8 as t from vacaciones_tomadas where empleado_id = $1`, [e.id])).rows[0].t;
    const l = liquidacion({
      ingreso: e.ingreso, salida: a.fechaSalida, motivo: a.motivo, ventana6Meses: ventana, salarioActualDiario: salarioDiario(e.salario, e.tipoSalario),
      devengadoDesdeDiciembre: devengado, diasVacacionesTomadas: tomadas, diasVacacionesPendientes: a.vacacionesPendientes, salarioPendiente: a.salarioPendiente ?? 0,
    }, await tablasLiquidacion(tx, a.fechaSalida));
    let liquidacionId: string | null = null;
    if (a.guardar) {
      liquidacionId = (await tx.query<{ id: string }>(
        `insert into liquidaciones (empresa_id, empleado_id, fecha_salida, motivo, desglose, total) values ($1, $2, $3, $4, $5, $6) returning id`,
        [empresaId, e.id, a.fechaSalida, a.motivo, JSON.stringify(l), l.total])).rows[0].id;
      await tx.query(`update empleados set salida = $2, activo = false where id = $1`, [e.id, a.fechaSalida]);
    }
    const avisoVacaciones = a.vacacionesPendientes === undefined && l.vacaciones.dias > 24
      ? `\nOjo: salen ${l.vacaciones.dias} días de vacaciones pendientes contando desde el ingreso. Si tomó vacaciones antes de usar este sistema, dígame cuántos días le quedan de verdad.`
      : '';
    return {
      texto: `Liquidación estimada de ${e.nombre} (${l.mesesTrabajados} meses):\n\n${tabla(['Concepto', 'Días', 'Monto'], [
        ['Salario pendiente', '', colones(l.salarioPendiente)], ['Vacaciones', l.vacaciones.dias, colones(l.vacaciones.monto)],
        ['Aguinaldo proporcional', '', colones(l.aguinaldo)], ['Preaviso', l.preaviso.dias, colones(l.preaviso.monto)],
        ['Cesantía', l.cesantia.dias, colones(l.cesantia.monto)], ['Total', '', colones(l.total)],
      ])}\nSalario diario promedio: ${colones(l.salarioDiarioPromedio)}.${a.guardar ? ' Quedó registrada y el empleado quedó de baja.' : ''}${avisoVacaciones}\n${ESTIMADO}`,
      datos: { ...l, liquidacionId },
    };
  });
}
