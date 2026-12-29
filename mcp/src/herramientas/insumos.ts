import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { vincularDocumento } from '../dominio/documentos.js';
import { z } from 'zod';
import { veDinero } from '../auth/permisos.js';
import { consumoEstimado, costoPromedio, diasQueAlcanza, existencias, type MovInsumo } from '../calculos/insumos.js';
import { sumarDias } from '../calculos/retiro.js';
import { redondear2 } from '../calculos/numeros.js';
import { diasYaMezclados, kilosDe, porcentajeEntre, type LineaMezcla } from '../calculos/tandas.js';
import { comoSistema } from '../db/sesion.js';
import { anularMezcla, aplicarRecetasPendientes, cabezasEnEstabulado, notaRecalculo, recalcularSiHaceFalta } from '../dominio/estabulado.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';
import { agregar, BORRADO, buscarZona, LECTURA, normalizar, REGISTRO, zFecha } from './comun.js';
import { colones, fecha, numero, tabla } from './formato.js';

export const UNIDADES = ['paca', 'kg', 'saco', 'litro', 'unidad'] as const;

export interface Insumo {
  id: string;
  nombre: string;
  unidad: string;
  aviso_dias: number;
}

async function insumosDe(tx: Tx, empresaId: string): Promise<Insumo[]> {
  return (await tx.query<Insumo>(`select id, nombre, unidad, aviso_dias from insumos where empresa_id = $1 order by nombre`, [empresaId])).rows;
}

/** «Pacas» y «paca», «minerales» y «mineral»: el mismo insumo. */
const singular = (s: string) => normalizar(s).split(' ').map((p) => (p.length < 4 ? p : p.replace(/([^aeiou])es$/, '$1').replace(/([aeiou])s$/, '$1'))).join(' ');

async function buscarInsumo(tx: Tx, empresaId: string, nombre: string): Promise<Insumo | null> {
  const todos = await insumosDe(tx, empresaId);
  return todos.find((i) => normalizar(i.nombre) === normalizar(nombre)) ?? todos.find((i) => singular(i.nombre) === singular(nombre)) ?? null;
}

export interface TandaHecha { id: string; fecha: string; dias: number; cabezas: number | null; sobranteKg: number | null; nota: string | null }

/** Las últimas tandas del mixer que se anotaron, la más nueva primero. */
export async function ultimasTandas(tx: Tx, empresaId: string, hasta: string, cuantas = 5): Promise<TandaHecha[]> {
  return (await tx.query<TandaHecha>(
    `select id, fecha, dias, cabezas, sobrante_kg::float8 as "sobranteKg", nota from tandas where empresa_id = $1 and fecha <= $2
      order by fecha desc, creado_en desc limit $3`, [empresaId, hasta, cuantas])).rows;
}

const textoTanda = (t: TandaHecha) => `${fecha(t.fecha)}, para ${t.dias} ${t.dias === 1 ? 'día' : 'días'}${t.cabezas ? ` y ${t.cabezas} animales` : ''}`;

/** Hace cuántos días, como mucho, tuvo que hacerse la última tanda para decir que la finca trabaja por tandas. */
const TANDA_RECIENTE = 30;
async function tandaReciente(tx: Tx, empresaId: string, dia: string): Promise<TandaHecha | null> {
  const [t] = await ultimasTandas(tx, empresaId, dia, 1);
  return t && t.fecha >= sumarDias(dia, -TANDA_RECIENTE) ? t : null;
}

/** Por qué la receta del mixer no se está descontando sola de bodega ese día; null si sí se descuenta. */
async function porQueNoDescuenta(tx: Tx, empresaId: string, dia: string): Promise<string | null> {
  const t = await tandaReciente(tx, empresaId, dia);
  if (t) return `La bodega se rebaja con cada tanda que se anota, no todos los días. La última: ${textoTanda(t)}.`;
  const tandas = ' Mientras tanto, anote cada tanda cuando la prepare y se rebaja de una vez.';
  const hay = (await tx.query(`select 1 from zonas where empresa_id = $1 and tipo = 'estabulado' limit 1`, [empresaId])).rows.length > 0;
  if (!hay) return 'La finca no tiene ninguna zona de tipo estabulado, así que la receta no se descuenta de bodega ni se le carga a ningún animal. Diga cuál zona es el estabulado (o cree una) y pase ahí los animales.' + tandas;
  return (await cabezasEnEstabulado(tx, empresaId, dia)) > 0 ? null
    : 'Hoy no hay animales en el estabulado, así que la receta no se descuenta de bodega. Cargue los animales o páselos al estabulado para que empiece a contar.' + tandas;
}

export async function exigirInsumo(tx: Tx, empresaId: string, nombre: string): Promise<Insumo> {
  const i = await buscarInsumo(tx, empresaId, nombre);
  if (!i) {
    const todos = (await insumosDe(tx, empresaId)).map((x) => x.nombre);
    throw new ErrorFinca(`No encontré el insumo ${nombre}.${todos.length ? ` Insumos: ${todos.join(', ')}.` : ''}`);
  }
  return i;
}

export interface DatosEntradaInsumo {
  insumo: string; unidad?: string; fecha: string; cantidad: number; costoUnitario?: number; proveedor?: string; numeroFactura?: string; documentoId?: string;
  /** En cuántos sacos vino lo que se lleva en kilos: queda en la nota del movimiento, la cuenta sigue en kilos. */
  sacos?: number;
}

/** "3 sacos de 46 kg" */
const textoSacos = (cantidad: number, sacos: number) => `${numero(sacos)} ${sacos === 1 ? 'saco' : 'sacos'} de ${numero(redondear2(cantidad / sacos))} kg`;

/**
 * Anota la entrada de un insumo (lo que hace registrar_entrada_insumo, sin vincular el documento ni rehacer el estabulado:
 * eso lo hace quien llama). Si el insumo no existe lo crea, y para eso hace falta la unidad.
 */
export async function anotarEntradaInsumo(tx: Tx, empresaId: string, args: DatosEntradaInsumo): Promise<{ mov: string; insumo: Insumo; existencia: number }> {
  let insumo = await buscarInsumo(tx, empresaId, args.insumo);
  if (!insumo) {
    if (!args.unidad) throw new ErrorFinca(`No existe el insumo ${args.insumo}; diga la unidad (${UNIDADES.join(', ')}) para crearlo.`);
    insumo = (await tx.query<Insumo>(
      `insert into insumos (empresa_id, nombre, unidad) values ($1, $2, $3) returning id, nombre, unidad, aviso_dias`,
      [empresaId, args.insumo.trim(), args.unidad])).rows[0];
  }
  if (args.sacos !== undefined && insumo.unidad !== 'kg') {
    throw new ErrorFinca(`${insumo.nombre} se lleva por ${insumo.unidad}, no en kilos: ponga la cantidad en esa unidad, sin sacos aparte. No se guardó nada.`);
  }
  const mov = (await tx.query<{ id: string }>(
    `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad, nota) values ($1, $2, $3, 'entrada', $4, $5) returning id`,
    [empresaId, insumo.id, args.fecha, args.cantidad, args.sacos === undefined ? null : textoSacos(args.cantidad, args.sacos)])).rows[0].id;
  if (args.costoUnitario !== undefined) {
    await tx.query(`insert into insumo_compras (empresa_id, movimiento_id, costo_unitario, proveedor, numero_factura, documento_id) values ($1, $2, $3, $4, $5, $6)`,
      [empresaId, mov, args.costoUnitario, args.proveedor ?? null, args.numeroFactura ?? null, args.documentoId ?? null]);
  }
  return { mov, insumo, existencia: existencias(await movimientosInsumo(tx, empresaId, insumo.id)) };
}

/** Cuánto queda en bodega de esos insumos, para decirlo después de borrar o corregir algo. */
export async function enBodega(tx: Tx, empresaId: string, ids: string[]): Promise<{ insumo: string; unidad: string; queda: number }[]> {
  const insumos = (await tx.query<Insumo>(`select id, nombre, unidad from insumos where empresa_id = $1 and id = any($2::uuid[]) order by nombre`, [empresaId, ids])).rows;
  const filas = [];
  for (const i of insumos) filas.push({ insumo: i.nombre, unidad: i.unidad, queda: existencias(await movimientosInsumo(tx, empresaId, i.id)) });
  return filas;
}

export async function movimientosInsumo(tx: Tx, empresaId: string, insumoId: string): Promise<(MovInsumo & { deMezcla: boolean })[]> {
  return (await tx.query<MovInsumo & { deMezcla: boolean }>(
    `select fecha, tipo, cantidad, (mezcla_id is not null or tanda_id is not null) as "deMezcla" from insumo_movimientos where empresa_id = $1 and insumo_id = $2`,
    [empresaId, insumoId])).rows;
}

export interface RecetaVigente { id: string; vigenteDesde: string; nota: string | null; versiones: VersionReceta[]; lineas: LineaMezcla[] }
/** Una dieta que se cambió el mismo día en que empezaba: antes se perdía. */
export interface VersionReceta { hasta: string; nota: string | null; lineas: LineaMezcla[] }

/** Las recetas de la finca con lo que llevan por día, la más nueva primero. */
export async function recetasDe(tx: Tx, empresaId: string): Promise<RecetaVigente[]> {
  const recetas = (await tx.query<Omit<RecetaVigente, 'lineas'>>(
    `select id, vigente_desde as "vigenteDesde", nota, versiones from recetas where empresa_id = $1 order by vigente_desde desc`, [empresaId])).rows;
  const lineas = (await tx.query<{ receta_id: string; insumo: string; unidad: string; cantidad: number }>(
    `select rl.receta_id, i.nombre as insumo, i.unidad, rl.cantidad_diaria as cantidad from receta_lineas rl join insumos i on i.id = rl.insumo_id
      where rl.empresa_id = $1 order by rl.cantidad_diaria desc, i.nombre`, [empresaId])).rows;
  return recetas.map((r) => ({ ...r, lineas: lineas.filter((l) => l.receta_id === r.id).map((l) => ({ insumo: l.insumo, unidad: l.unidad, cantidad: Number(l.cantidad) })) }));
}

/** Guarda la receta que empieza ese día. Si ya había una con esa fecha, la de antes queda en sus versiones. */
export async function guardarReceta(tx: Tx, empresaId: string, d: { vigenteDesde: string; nota: string | null; lineas: { insumoId: string; cantidad: number }[] }): Promise<string> {
  const anterior = (await recetasDe(tx, empresaId)).find((r) => r.vigenteDesde === d.vigenteDesde);
  let recetaId = anterior?.id;
  if (anterior) {
    const version: VersionReceta = { hasta: new Date().toISOString(), nota: anterior.nota, lineas: anterior.lineas };
    await tx.query(`delete from receta_lineas where empresa_id = $1 and receta_id = $2`, [empresaId, anterior.id]);
    // La nota es de esta receta: la de antes explicaba otras cantidades.
    await tx.query(`update recetas set nota = $3, versiones = $4::jsonb where empresa_id = $1 and id = $2`,
      [empresaId, anterior.id, d.nota, JSON.stringify([version, ...anterior.versiones].slice(0, 20))]);
  } else {
    recetaId = (await tx.query<{ id: string }>(
      `insert into recetas (empresa_id, vigente_desde, nota) values ($1, $2, $3) returning id`, [empresaId, d.vigenteDesde, d.nota])).rows[0].id;
  }
  for (const l of d.lineas) {
    await tx.query(`insert into receta_lineas (empresa_id, receta_id, insumo_id, cantidad_diaria) values ($1, $2, $3, $4)`, [empresaId, recetaId, l.insumoId, l.cantidad]);
  }
  return recetaId!;
}

/** Lo que hay que decir después de cambiar la receta: lo que se recalculó y si se descuenta sola o por tanda. */
export async function despuesDeCambiar(tx: Tx, ctx: Contexto, vigenteDesde: string): Promise<{ recalculo: string; ojo: string | null }> {
  const recalculo = notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, vigenteDesde), vigenteDesde);
  return { recalculo, ojo: await porQueNoDescuenta(tx, ctx.identidad.empresaId, ctx.hoy()) };
}

/** Lo que la receta del mixer vigente hoy saca por día de cada insumo, si hay animales en el estabulado o se trabaja por tandas (si no, el mixer no corre). */
async function recetaDeHoy(tx: Tx, empresaId: string, hoy: string): Promise<Map<string, number>> {
  const lineas = (await tx.query<{ insumo_id: string; cantidad_diaria: number }>(
    `select rl.insumo_id, rl.cantidad_diaria from receta_lineas rl
      where rl.empresa_id = $1 and rl.receta_id = (select id from recetas where empresa_id = $1 and vigente_desde <= $2
                                                    order by vigente_desde desc limit 1)`, [empresaId, hoy])).rows;
  if (!lineas.length || (!(await tandaReciente(tx, empresaId, hoy)) && (await cabezasEnEstabulado(tx, empresaId, hoy)) === 0)) return new Map();
  return new Map(lineas.map((l) => [l.insumo_id, Number(l.cantidad_diaria)]));
}

/**
 * Existencia, consumo y días que alcanza de cada insumo (lo usan también los avisos y el resumen). El consumo sale de la
 * receta del mixer de hoy si el insumo va en ella, o del promedio de 14 (o 30) días: ver consumoEstimado.
 */
export async function estadoInsumos(tx: Tx, empresaId: string, hoy: string, conCosto: boolean) {
  const salida = [];
  const receta = await recetaDeHoy(tx, empresaId, hoy);
  // La comida de esos días ya salió de bodega con la tanda: lo que queda empieza a gastarse cuando la tanda se termine.
  const mezclados = diasYaMezclados(await ultimasTandas(tx, empresaId, hoy, 10), hoy);
  for (const i of await insumosDe(tx, empresaId)) {
    const movs = await movimientosInsumo(tx, empresaId, i.id);
    const existencia = existencias(movs, hoy);
    const consumo = consumoEstimado(movs, hoy, receta.get(i.id) ?? null);
    const consumoDiario = consumo.diario ?? 0;
    const alcanza = diasQueAlcanza(existencia, consumoDiario);
    const dias = alcanza !== null && receta.has(i.id) ? alcanza + mezclados : alcanza;
    const fila: Record<string, unknown> & { id: string; insumo: string; unidad: string; existencia: number; consumoDiario: number; fuente: string | null;
      diasQueAlcanza: number | null; seAcaba: string | null; avisoDias: number } = {
      id: i.id, insumo: i.nombre, unidad: i.unidad, existencia, consumoDiario, fuente: consumo.fuente,
      promedio14: consumo.promedio14, promedio30: consumo.promedio30,
      diasQueAlcanza: dias, seAcaba: dias === null ? null : sumarDias(hoy, dias), avisoDias: i.aviso_dias,
    };
    if (conCosto) {
      const compras = (await tx.query<{ cantidad: number; costo_unitario: number }>(
        `select m.cantidad, c.costo_unitario from insumo_compras c join insumo_movimientos m on m.id = c.movimiento_id
          where c.empresa_id = $1 and m.insumo_id = $2 and m.fecha <= $3`, [empresaId, i.id, hoy])).rows;
      fila.costoPromedio = costoPromedio(compras.map((c) => ({ cantidad: c.cantidad, costoUnitario: c.costo_unitario })));
    }
    salida.push(fila);
  }
  return salida;
}

export function registrarHerramientasInsumos(server: McpServer, ctx: Contexto): void {
  const { empresaId, rol } = ctx.identidad;
  const dinero = veDinero(rol);

  agregar(server, ctx, 'existencias_insumos', {
    description: 'Cuánto hay de cada insumo (pacas, coquito, concentrado, miel...), cuánto se gasta por día y para cuántos días alcanza, con el día en que se acaba. '
      + 'El gasto sale de la receta del mixer vigente si el insumo va en ella (más lo que sale aparte); si no, del promedio de 14 días, o de 30 si en 14 no salió nada'
      + (dinero ? ', con su costo promedio.' : '.'),
    inputSchema: { insumo: z.string().optional().describe('Para ver además las últimas entradas, salidas y ajustes de ese insumo (con su id)') },
    annotations: LECTURA,
  }, async (args: { insumo?: string }, tx) => {
    const insumos = await estadoInsumos(tx, empresaId, ctx.hoy(), dinero);
    const filas = insumos.map((i) => [
      i.insumo, `${numero(i.existencia)} ${i.unidad}`, i.fuente === null ? '—' : `${numero(i.consumoDiario)} (${i.fuente === 'receta' ? 'receta del mixer' : i.fuente})`,
      i.diasQueAlcanza === null ? 'sin uso en 30 días' : `${i.diasQueAlcanza} días (hasta el ${fecha(i.seAcaba!)})`,
      ...(dinero ? [i.costoPromedio === null ? 'sin costo' : colones(i.costoPromedio as number)] : []),
    ]);
    const datos: Record<string, unknown> = { insumos: insumos.map(({ id: _id, avisoDias: _a, ...i }) => i) };
    let detalle = '';
    if (args.insumo) {
      const insumo = await exigirInsumo(tx, empresaId, args.insumo);
      const movs = (await tx.query<{ id: string; fecha: string; tipo: string; cantidad: number; nota: string | null; mezcla_id: string | null; tanda_id: string | null }>(
        `select id, fecha, tipo, cantidad, nota, mezcla_id, tanda_id from insumo_movimientos where empresa_id = $1 and insumo_id = $2
          order by fecha desc, creado_en desc limit 100`, [empresaId, insumo.id])).rows;
      const compras = dinero ? new Map((await tx.query<{ id: string; movimiento_id: string; costo_unitario: number }>(
        `select c.id, c.movimiento_id, c.costo_unitario from insumo_compras c join insumo_movimientos m on m.id = c.movimiento_id
          where c.empresa_id = $1 and m.insumo_id = $2`, [empresaId, insumo.id])).rows.map((c) => [c.movimiento_id, c])) : new Map();
      const movimientos = movs.map((m) => ({
        id: m.id, fecha: m.fecha, tipo: m.tipo, cantidad: m.cantidad, nota: m.nota, deMezcla: m.mezcla_id !== null, deTanda: m.tanda_id !== null,
        ...(dinero && m.tipo === 'entrada' ? { costoUnitario: compras.get(m.id)?.costo_unitario ?? null, compraId: compras.get(m.id)?.id ?? null } : {}),
      }));
      datos.movimientos = movimientos;
      detalle = `\n\nÚltimos movimientos de ${insumo.nombre}\n` + tabla(['Fecha', 'Tipo', 'Cantidad', 'Nota', ...(dinero ? ['Costo'] : [])], movimientos.map((m) => [
        fecha(m.fecha), m.deTanda ? 'salida (tanda)' : m.deMezcla ? 'salida (mixer)' : m.tipo, numero(m.cantidad), m.nota,
        ...(dinero ? [m.tipo === 'entrada' ? ('costoUnitario' in m && m.costoUnitario !== null ? colones(m.costoUnitario as number) : 'sin costo') : null] : [])]));
    }
    const [ultima] = await ultimasTandas(tx, empresaId, ctx.hoy(), 1);
    datos.ultimaTanda = ultima ?? null;
    // Lo que se dio y no se anotó no está rebajado: se dice aquí, para que nadie compre con una cuenta vieja.
    const ojo = insumos.length && (await recetasDe(tx, empresaId)).length ? await porQueNoDescuenta(tx, empresaId, ctx.hoy()) : null;
    return {
      texto: tabla(['Insumo', 'Existencia', 'Gasto por día', 'Alcanza', ...(dinero ? ['Costo promedio'] : [])], filas)
        + (ojo ? `\n\n${ojo}` : '') + detalle,
      datos,
    };
  });

  agregar(server, ctx, 'registrar_entrada_insumo', {
    description: 'Registra que entró un insumo a bodega (compra). Si el insumo no existe se crea y hace falta la unidad. '
      + 'Si no se sabe el costo, se deja sin costo y el costo del estabulado quedará marcado como incompleto.',
    inputSchema: {
      insumo: z.string().min(1).max(120),
      unidad: z.enum(UNIDADES).optional().describe('La unidad en que se lleva el insumo. Póngala siempre: la tarjeta la usa para decir «costo por kilo», «por paca»… Si se sabe cuánto pesa el saco, siempre kg (nunca saco): la receta va en kilos'),
      fecha: zFecha,
      cantidad: z.number().positive().describe('En la unidad del insumo: si se lleva en kg, los kilos totales (3 sacos de 46 kg = 138)'),
      sacos: z.number().positive().optional().describe('Solo si el insumo se lleva en kg y vino en sacos: cuántos sacos fueron'),
      costoUnitario: z.number().positive().optional().describe('₡ por unidad (por kilo si se lleva en kg). Si la factura trae el precio por saco, divídalo entre los kilos del saco'),
      proveedor: z.string().optional(),
      numeroFactura: z.string().optional(),
      documentoId: z.string().optional().describe('Id del documento adjunto (la factura), si lo hay'),
    },
    annotations: REGISTRO,
  }, async (args: DatosEntradaInsumo, tx) => {
    const existente = await buscarInsumo(tx, empresaId, args.insumo);
    // «Sal mineral (saco de 46 kg)» llevada por saco no cuadraría nunca con la receta, que va en kilos.
    if (!existente && /\d\s*(kg|kilos?)\b/i.test(args.insumo)) {
      throw new ErrorFinca(`No se guardó nada: el peso del saco no va en el nombre. Lleve «${args.insumo.split(/\d/)[0].replace(/[(,-]/g, ' ').replace(/\b(?:sacos?|bultos?|de)\b/gi, ' ').replace(/\s+/g, ' ').trim()}» en kg: cantidad = kilos totales, costo por kilo, y en «sacos» cuántos fueron.`);
    }
    if (existente && args.unidad && args.unidad !== existente.unidad) {
      throw new ErrorFinca(`${existente.nombre} se lleva por ${existente.unidad}, no por ${args.unidad}: pase la cantidad y el costo a ${existente.unidad}. No se guardó nada.`);
    }
    if (args.documentoId) await vincularDocumento(tx, empresaId, args.documentoId, 'factura_insumo');
    const { mov, insumo, existencia } = await anotarEntradaInsumo(tx, empresaId, args);
    // Con costo, cambia el costo promedio de ese día en adelante: rehace las mezclas ya aplicadas.
    const recalculo = args.costoUnitario === undefined ? ''
      : notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, args.fecha), args.fecha);
    const costo = args.costoUnitario === undefined ? ' (sin costo)'
      : args.sacos === undefined ? ` a ${colones(args.costoUnitario)} cada una`
        : ` a ₡${numero(args.costoUnitario)} por kilo (${colones((args.cantidad * args.costoUnitario) / args.sacos)} por saco)`;
    return {
      texto: `Entraron ${numero(args.cantidad)} ${insumo.unidad} de ${insumo.nombre}`
        + (args.sacos === undefined ? '' : ` (${textoSacos(args.cantidad, args.sacos)})`) + ` el ${fecha(args.fecha)}${costo}`
        + `. Hay ${numero(existencia)} ${insumo.unidad}.${recalculo}`,
      datos: { movimientoId: mov, insumo: insumo.nombre, unidad: insumo.unidad, existencia, sinCosto: args.costoUnitario === undefined },
    };
  });

  agregar(server, ctx, 'registrar_costo_insumo', {
    description: 'Anota el costo de una entrada de insumo que se registró sin costo (por ejemplo, llegó la factura después). '
      + 'Completa el costo del estabulado de los días ya aplicados.',
    inputSchema: {
      insumo: z.string().min(1).max(120),
      fecha: zFecha.describe('Fecha de la entrada que no tenía costo'),
      costoUnitario: z.number().positive().describe('₡ por unidad'),
      proveedor: z.string().optional(),
      numeroFactura: z.string().optional(),
    },
    annotations: REGISTRO,
  }, async (args: { insumo: string; fecha: string; costoUnitario: number; proveedor?: string; numeroFactura?: string }, tx) => {
    const insumo = await exigirInsumo(tx, empresaId, args.insumo);
    const sinCosto = (await tx.query<{ id: string; cantidad: number }>(
      `select m.id, m.cantidad from insumo_movimientos m
        where m.empresa_id = $1 and m.insumo_id = $2 and m.fecha = $3 and m.tipo = 'entrada'
          and not exists (select 1 from insumo_compras c where c.movimiento_id = m.id)`,
      [empresaId, insumo.id, args.fecha])).rows;
    if (!sinCosto.length) throw new ErrorFinca(`No hay entradas sin costo de ${insumo.nombre} el ${fecha(args.fecha)}.`);
    for (const m of sinCosto) {
      await tx.query(`insert into insumo_compras (empresa_id, movimiento_id, costo_unitario, proveedor, numero_factura) values ($1, $2, $3, $4, $5)`,
        [empresaId, m.id, args.costoUnitario, args.proveedor ?? null, args.numeroFactura ?? null]);
    }
    const recalculo = notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, args.fecha), args.fecha);
    const cantidad = sinCosto.reduce((s, m) => s + m.cantidad, 0);
    return {
      texto: `Anoté ${colones(args.costoUnitario)} por ${insumo.unidad} a ${numero(cantidad)} ${insumo.unidad} de ${insumo.nombre} que entraron el ${fecha(args.fecha)}.${recalculo}`,
      datos: { insumo: insumo.nombre, entradas: sinCosto.map((m) => m.id), costoUnitario: args.costoUnitario },
    };
  });

  agregar(server, ctx, 'registrar_salida_insumo', {
    description: 'Registra que se sacó un insumo de bodega fuera de la receta del mixer (por ejemplo, pacas a un potrero). '
      + 'Para lo que se le echó al mixer use registrar_tanda_mixer: todo en una sola tarjeta.',
    inputSchema: { insumo: z.string().min(1).max(120), fecha: zFecha, cantidad: z.number().positive(), zona: z.string().optional() },
    annotations: REGISTRO,
  }, async (args: { insumo: string; fecha: string; cantidad: number; zona?: string }, tx) => {
    const insumo = await exigirInsumo(tx, empresaId, args.insumo);
    // La zona solo dice adónde fue: si no existe, la salida se guarda igual y lo que dijeron queda en la nota. (El 28-dic-2026
    // siete salidas ya confirmadas se devolvieron por esto y hubo que confirmarlas otra vez.)
    const zona = args.zona ? await buscarZona(tx, empresaId, args.zona).catch((e: unknown) => { if (e instanceof ErrorFinca) return null; throw e; }) : null;
    const sinZona = args.zona && !zona ? args.zona.trim() : null;
    await tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad, zona_id, nota) values ($1, $2, $3, 'salida', $4, $5, $6)`,
      [empresaId, insumo.id, args.fecha, args.cantidad, zona?.id ?? null, sinZona ? `para ${sinZona}` : null]);
    const existencia = existencias(await movimientosInsumo(tx, empresaId, insumo.id));
    return {
      texto: `Salieron ${numero(args.cantidad)} ${insumo.unidad} de ${insumo.nombre}${zona ? ` a ${zona.nombre}` : ''}. `
        + `Quedan ${numero(existencia)} ${insumo.unidad}${existencia < 0 ? ' (negativo: falta registrar una entrada o hacer un conteo)' : ''}.`
        + (sinZona ? ` La finca no tiene una zona «${sinZona}»: quedó en la nota.` : ''),
      datos: { insumo: insumo.nombre, existencia },
    };
  });

  agregar(server, ctx, 'registrar_conteo_insumo', {
    description: 'Registra un conteo físico de un insumo: ajusta la existencia a lo contado.',
    inputSchema: { insumo: z.string().min(1).max(120), fecha: zFecha, cantidadContada: z.number().min(0) },
    annotations: REGISTRO,
  }, async (args: { insumo: string; fecha: string; cantidadContada: number }, tx) => {
    const insumo = await exigirInsumo(tx, empresaId, args.insumo);
    const antes = existencias(await movimientosInsumo(tx, empresaId, insumo.id), args.fecha);
    const ajuste = redondear2(args.cantidadContada - antes);
    if (ajuste !== 0) {
      await tx.query(
        `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad, nota) values ($1, $2, $3, 'ajuste', $4, 'conteo físico')`,
        [empresaId, insumo.id, args.fecha, ajuste]);
    }
    return {
      texto: ajuste === 0
        ? `El conteo de ${insumo.nombre} cuadra: ${numero(antes)} ${insumo.unidad}.`
        : `Ajusté ${insumo.nombre}: el sistema decía ${numero(antes)} y se contaron ${numero(args.cantidadContada)} (${ajuste > 0 ? '+' : ''}${numero(ajuste)} ${insumo.unidad}).`,
      datos: { insumo: insumo.nombre, antes, ajuste, existencia: args.cantidadContada },
    };
  });

  agregar(server, ctx, 'receta_mixer', {
    description: 'La receta del mixer del estabulado vigente (o la de una fecha): qué lleva por día, cuántas cabezas hay en el estabulado, '
      + 'cuánto alimento mezclado le toca a cada animal por día (kilos por cabeza) y el último día que se aplicó. También las recetas anteriores. '
      + 'Úsela para "¿cuánto come cada animal?", "¿qué lleva el mixer?" o antes de cambiar la receta.',
    inputSchema: { fecha: zFecha.optional().describe('Por defecto, hoy') },
    annotations: LECTURA,
  }, async (args: { fecha?: string }, tx) => {
    const dia = args.fecha ?? ctx.hoy();
    const recetas = await recetasDe(tx, empresaId);
    const receta = recetas.find((r) => r.vigenteDesde <= dia) ?? null;
    const ultimaMezcla = (await tx.query<{ fecha: string | null }>(
      `select max(fecha) as fecha from mezclas where empresa_id = $1 and cabezas > 0 and not anulada`, [empresaId])).rows[0]?.fecha ?? null;
    const anteriores = recetas.filter((r) => r !== receta && r.vigenteDesde <= dia).slice(0, 5).map((r) => r.vigenteDesde);
    const tandas = await ultimasTandas(tx, empresaId, dia);
    if (!receta) {
      const proxima = recetas.filter((r) => r.vigenteDesde > dia).at(-1)?.vigenteDesde ?? null;
      return {
        texto: `La finca no tiene receta del mixer vigente el ${fecha(dia)}.`
          + (proxima ? ` Hay una que empieza el ${fecha(proxima)}.` : ' Para anotarla hacen falta los insumos y la cantidad por día de cada uno.'),
        datos: { vigenteDesde: null, proxima, cabezas: null, lineas: [], kgPorCabeza: null, ultimaMezcla, tandas },
      };
    }
    const kgPorDia = kilosDe(receta.lineas);
    // Las dietas de antes, con su total: «la del 10 %» y «la original» se distinguen por los kilos, no por la nota.
    const deAntes = [
      ...receta.versiones.map((v) => ({ hasta: v.hasta.slice(0, 10), desde: null as string | null, nota: v.nota, kgPorDia: kilosDe(v.lineas), lineas: v.lineas })),
      ...recetas.filter((r) => r !== receta && r.vigenteDesde <= dia).map((r) => ({ hasta: null as string | null, desde: r.vigenteDesde, nota: r.nota, kgPorDia: kilosDe(r.lineas), lineas: r.lineas })),
    ].slice(0, 6);
    const cabezas = await cabezasEnEstabulado(tx, empresaId, dia);
    const lineas = receta.lineas.map((l) => ({
      insumo: l.insumo, unidad: l.unidad, cantidadDiaria: l.cantidad, porCabeza: cabezas ? redondear2(l.cantidad / cabezas) : null,
    }));
    // Solo se suman los kilos de verdad: una paca, un saco o un litro no tienen peso fijo anotado en la finca.
    const enKg = lineas.filter((l) => l.unidad === 'kg');
    const kgPorCabeza = cabezas && enKg.length ? redondear2(enKg.reduce((s, l) => s + (l.porCabeza ?? 0), 0)) : null;
    const otras = lineas.filter((l) => l.unidad !== 'kg');
    const resumen = cabezas
      ? `Con ${cabezas} ${cabezas === 1 ? 'animal' : 'animales'} en el estabulado, a cada uno le toca por día`
        + `${kgPorCabeza !== null ? ` ${numero(kgPorCabeza)} kg de lo que va en kilos` : ''}`
        + `${otras.length ? `${kgPorCabeza !== null ? ', más' : ''} ${otras.map((l) => `${numero(l.porCabeza ?? 0)} ${l.unidad} de ${l.insumo}`).join(', ')}` : ''}.`
        + (otras.some((l) => l.unidad !== 'litro') ? ' Las pacas y sacos no tienen peso anotado: para sumarlos en kilos hace falta saber cuánto pesa cada uno.' : '')
      : (await porQueNoDescuenta(tx, empresaId, dia)) ?? '';
    return {
      texto: `Receta del mixer vigente desde el ${fecha(receta.vigenteDesde)}${kgPorDia ? `: suma ${numero(kgPorDia)} kg por día para todo el lote` : ''}.\n\n`
        + tabla(['Insumo', 'Todo el estabulado por día', 'Por cabeza por día'],
          lineas.map((l) => [l.insumo, `${numero(l.cantidadDiaria)} ${l.unidad}`, l.porCabeza === null ? '—' : `${numero(l.porCabeza)} ${l.unidad}`]))
        + `\n\n${resumen}`
        + (receta.nota ? `\nNota que se escribió al guardarla (si no coincide con la tabla, manda la tabla): ${receta.nota}` : '')
        + `\n${ultimaMezcla ? `Último día que se descontó sola: ${fecha(ultimaMezcla)}.` : 'Nunca se ha descontado sola de bodega.'}`
        + (tandas.length ? `\nÚltimas tandas: ${tandas.map(textoTanda).join('; ')}.` : '')
        + (deAntes.length ? `\n\nDietas de antes:\n` + tabla(['Dieta', 'Kilos por día', 'La de hoy es', 'Llevaba'], deAntes.map((d) => {
          const p = porcentajeEntre(d.kgPorDia, kgPorDia);
          return [d.desde ? `desde el ${fecha(d.desde)}` : `cambiada el ${fecha(d.hasta!)}`, numero(d.kgPorDia),
            p === null ? '—' : p === 0 ? 'igual en kilos' : `${numero(Math.abs(p))} % ${p > 0 ? 'más' : 'menos'}`,
            d.lineas.map((l) => `${l.insumo} ${numero(l.cantidad)}`).join(', ')];
        })) : ''),
      datos: { vigenteDesde: receta.vigenteDesde, nota: receta.nota, cabezas, lineas, kgPorDia, kgPorCabeza, ultimaMezcla, anteriores, deAntes, tandas },
    };
  });

  agregar(server, ctx, 'cambiar_receta_mixer', {
    description: 'Define la receta diaria del mixer del estabulado desde una fecha (cantidad por día de cada insumo para todo el estabulado). '
      + 'Para subir o bajar la dieta entera un porcentaje use ajustar_receta_mixer, que hace la cuenta. '
      + 'Si ya había una receta que empezaba ese día, la reemplaza (la de antes queda guardada en «Dietas de antes»).',
    inputSchema: {
      vigenteDesde: zFecha,
      lineas: z.array(z.object({ insumo: z.string().min(1).max(120), cantidadDiaria: z.number().positive() })).min(1),
      nota: z.string().optional().describe('Para qué es la dieta, sin kilos ni totales: esos los suma la herramienta y una nota vieja confunde'),
    },
    annotations: REGISTRO,
  }, async (args: { vigenteDesde: string; lineas: { insumo: string; cantidadDiaria: number }[]; nota?: string }, tx) => {
    const insumos: { insumo: Insumo; cantidadDiaria: number }[] = [];
    for (const l of args.lineas) insumos.push({ insumo: await exigirInsumo(tx, empresaId, l.insumo), cantidadDiaria: l.cantidadDiaria });
    const recetaId = await guardarReceta(tx, empresaId, {
      vigenteDesde: args.vigenteDesde, nota: args.nota ?? null, lineas: insumos.map((l) => ({ insumoId: l.insumo.id, cantidad: l.cantidadDiaria })),
    });
    const lineas = insumos.map((l) => ({ insumo: l.insumo.nombre, cantidadDiaria: l.cantidadDiaria, unidad: l.insumo.unidad }));
    const kgPorDia = kilosDe(lineas.map((l) => ({ unidad: l.unidad, cantidad: l.cantidadDiaria })));
    const { recalculo, ojo } = await despuesDeCambiar(tx, ctx, args.vigenteDesde);
    return {
      texto: `Receta del mixer desde el ${fecha(args.vigenteDesde)}${kgPorDia ? `: suma ${numero(kgPorDia)} kg por día` : ''}.\n\n`
        + tabla(['Insumo', 'Por día'], lineas.map((l) => [l.insumo, `${numero(l.cantidadDiaria)} ${l.unidad}`])) + recalculo + (ojo ? `\n\nOjo: ${ojo}` : ''),
      datos: { recetaId, seDescuenta: ojo === null, vigenteDesde: args.vigenteDesde, kgPorDia, lineas },
    };
  });

  agregar(server, ctx, 'aplicar_recetas_pendientes', {
    description: 'Descuenta de bodega la receta del mixer de cada día pendiente (hasta hoy o la fecha dada), solo si hay animales en una zona de estabulado, y reparte su costo entre los animales '
      + 'que estaban en el estabulado. No duplica días ya aplicados. Lo corre el recordatorio diario.',
    inputSchema: { hasta: zFecha.optional().describe('Por defecto, hoy') },
    annotations: REGISTRO,
  }, async (args: { hasta?: string }, tx) => {
    const hoy = ctx.hoy();
    const hasta = args.hasta ?? hoy;
    if (hasta > hoy) throw new ErrorFinca(`No se puede aplicar la receta a días que no han pasado (${fecha(hasta)}).`);
    const aplicadas = (await comoSistema(tx, ctx.identidad, () => aplicarRecetasPendientes(tx, empresaId, hasta))).map((a) => ({
      fecha: a.fecha, cabezas: a.cabezas, costoTotal: a.costo.total, incompleto: a.costo.incompleto, sinCosto: a.costo.sinCosto,
    }));
    const texto = aplicadas.length
      ? `Apliqué la receta a ${aplicadas.length} ${aplicadas.length === 1 ? 'día' : 'días'}.\n\n`
        + tabla(['Fecha', 'Cabezas', 'Costo del día', 'Por cabeza', 'Nota'], aplicadas.map((a) => [
          fecha(a.fecha), a.cabezas, colones(a.costoTotal), colones(redondear2(a.costoTotal / a.cabezas)),
          a.incompleto ? `incompleto: sin costo de ${a.sinCosto.join(', ')}` : null]))
      : `No se descontó nada de bodega. ${(await porQueNoDescuenta(tx, empresaId, hasta)) ?? 'No había días pendientes.'}`;
    return { texto, datos: { aplicadas: aplicadas.map(({ sinCosto: _s, ...a }) => a) } };
  });

  agregar(server, ctx, 'anular_mezcla', {
    description: 'Anula la mezcla del mixer de un día (por ejemplo, ese día no se dio): devuelve los insumos a bodega y quita el costo de alimento de ese día. '
      + 'Ese día no se vuelve a aplicar.',
    inputSchema: { fecha: zFecha },
    annotations: BORRADO,
  }, async (args: { fecha: string }, tx) => {
    if (!(await anularMezcla(tx, ctx.identidad, args.fecha))) throw new ErrorFinca(`No hay mezcla del ${fecha(args.fecha)} para anular.`);
    return { texto: `Anulé la mezcla del ${fecha(args.fecha)}: los insumos volvieron a bodega y se quitó el costo de ese día.`, datos: { fecha: args.fecha } };
  });

  agregar(server, ctx, 'costo_estabulado', {
    description: 'Costo del alimento del estabulado por día: cabezas, costo del día y costo por cabeza, marcando los días con costo incompleto.',
    inputSchema: { desde: zFecha, hasta: zFecha },
    annotations: LECTURA,
  }, async (args: { desde: string; hasta: string }, tx) => {
    const dias = (await tx.query<{ fecha: string; cabezas: number; sin_costo: string[]; total: number }>(
      `select m.fecha, m.cabezas, m.sin_costo, coalesce(sum(c.monto), 0) as total
         from mezclas m left join costos_animal c on c.mezcla_id = m.id
        where m.empresa_id = $1 and m.fecha between $2 and $3 and m.cabezas > 0
        group by m.id order by m.fecha`, [empresaId, args.desde, args.hasta])).rows.map((d) => ({
      fecha: d.fecha,
      cabezas: d.cabezas,
      costoTotal: redondear2(d.total),
      costoPorCabeza: redondear2(d.total / d.cabezas),
      incompleto: d.sin_costo.length > 0,
      sinCosto: d.sin_costo,
    }));
    const total = redondear2(dias.reduce((s, d) => s + d.costoTotal, 0));
    const cabezaDias = dias.reduce((s, d) => s + d.cabezas, 0);
    const promedioPorCabezaDia = cabezaDias ? redondear2(total / cabezaDias) : null;
    const incompletos = dias.filter((d) => d.incompleto);
    const texto = [
      `Estabulado del ${fecha(args.desde)} al ${fecha(args.hasta)}: ${colones(total)}`
        + (promedioPorCabezaDia !== null ? ` · ${colones(promedioPorCabezaDia)} por cabeza por día` : ''),
      '',
      tabla(['Fecha', 'Cabezas', 'Costo del día', 'Por cabeza', 'Nota'], dias.map((d) => [
        fecha(d.fecha), d.cabezas, colones(d.costoTotal), colones(d.costoPorCabeza), d.incompleto ? `incompleto: sin costo de ${d.sinCosto.join(', ')}` : null])),
      ...(incompletos.length ? ['', `Ojo: ${incompletos.length} ${incompletos.length === 1 ? 'día tiene' : 'días tienen'} costo incompleto; anote lo que costaron esos insumos.`] : []),
    ].join('\n');
    return { texto, datos: { dias, total, promedioPorCabezaDia } };
  });
}
