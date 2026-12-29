import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { notaRecalculo, recalcularSiHaceFalta } from '../dominio/estabulado.js';
import { soltarDeFactura } from '../dominio/facturas.js';
import { normalizarTexto } from '../calculos/salud.js';
import { quienEs, textoHechos, type ActividadPersona } from '../calculos/actividad.js';
import { diasEntre } from '../calculos/ganado.js';
import { sumarDias } from '../calculos/retiro.js';
import { comoSistema } from '../db/sesion.js';
import { actividadDeEmpresa, personasDeLaFinca } from '../dominio/actividad.js';
import { retiroSegunCatalogo } from '../dominio/retiro.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';
import { agregar, BORRADO, LECTURA, normalizarArete, REGISTRO, salidaAntesDeTiempo, zFecha } from './comun.js';
import { fecha, numero, tabla } from './formato.js';
import { enBodega } from './insumos.js';

/** Tablas y columnas que se pueden corregir. Cualquier otra cosa se rechaza. */
export const EDITABLES: Record<string, readonly string[]> = {
  animales: ['arete', 'tiquete_compra', 'tipo', 'sexo', 'raza', 'color', 'fecha_ingreso', 'peso_ingreso_kg', 'cd', 'iv', 'obs'],
  compra_lineas: ['precio_kg', 'flete'],
  compras: ['fecha', 'subasta', 'numero_factura', 'camionero', 'obs'],
  movimientos: ['fecha'],
  pesaje_lineas: ['peso_kg'],
  pesajes: ['fecha', 'nota'],
  insumo_movimientos: ['fecha', 'cantidad', 'nota'],
  tandas: ['dias', 'cabezas', 'nota'],
  insumo_compras: ['costo_unitario', 'proveedor', 'numero_factura'],
  gastos: ['fecha', 'categoria', 'descripcion'],
  precios_mercado: ['fecha', 'precio_kg'],
  ventas: ['id_venta', 'peso_venta_kg', 'precio_kg', 'flete', 'obs'],
  ventas_lotes: ['fecha', 'subasta', 'comision_pct', 'adelanto', 'n_liquidacion', 'camionero'],
  zonas: ['nombre', 'tipo', 'hectareas', 'pasto', 'descanso_lluviosa_dias', 'descanso_seca_dias', 'ocupacion_max_dias', 'activa'],
  defunciones: ['fecha', 'lugar', 'motivo', 'obs'],
  tratamientos: ['fecha', 'producto', 'cantidad', 'unidad', 'motivo', 'obs'],
  plan_sanitario: ['nombre', 'producto', 'cada_dias', 'activo'],
  revisiones: ['fecha', 'contados', 'nota'],
  hallazgos: ['tipo', 'detalle', 'atendido_en', 'atencion'],
  notas: ['fecha', 'texto', 'tema'],
};

/** Registros que son de un solo animal: la tarjeta tiene que decir su arete. */
const DE_UN_ANIMAL = new Set(['compra_lineas', 'movimientos', 'pesaje_lineas', 'ventas', 'defunciones', 'tratamientos']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SELLO = new Set(['id', 'empresa_id', 'creado_por', 'creado_en', 'canal']);

function columnasDe(t: string): readonly string[] {
  const cols = EDITABLES[t];
  if (!cols) throw new ErrorFinca(`No se puede cambiar la tabla ${t}. Tablas: ${Object.keys(EDITABLES).join(', ')}.`);
  return cols;
}

async function existe(tx: Tx, empresaId: string, t: string, id: string, cols: readonly string[] = ['id']): Promise<Record<string, unknown>> {
  if (!UUID.test(id)) throw new ErrorFinca('No encontré ese registro.');
  const f = (await tx.query(`select ${cols.map((c) => `"${c}"`).join(', ')} from "${t}" where empresa_id = $1 and id = $2`, [empresaId, id])).rows[0];
  if (!f) throw new ErrorFinca('No encontré ese registro.');
  return f;
}

/** Si es un animal, lo que dice la tarjeta tiene que ser de ese animal: la persona confirma por el arete, no por el código. */
async function exigirMismoRegistro(tx: Tx, empresaId: string, t: string, id: string, descripcion: string | undefined, borra: boolean): Promise<void> {
  if (!descripcion?.trim()) {
    if (borra) throw new ErrorFinca('No se borró nada: diga en la descripción qué registro es (arete, qué, monto y fecha), para que la persona lo confirme.');
    return;
  }
  if (t === 'gastos') {
    const monto = Number((await existe(tx, empresaId, t, id, ['monto']) as { monto: number }).monto);
    const cifras = (descripcion.match(/₡\s?\d[\d.\s]*(?:,\d+)?/g) ?? []).map((x) => Number(x.replace(/[₡.\s]/g, '').replace(',', '.')));
    const es = (x: number) => Math.abs(x - monto) < 1;
    // Al borrar, ningún otro monto en la tarjeta; al corregir puede venir también el nuevo.
    if (!cifras.length || !(borra ? cifras.every(es) : cifras.some(es))) {
      throw new ErrorFinca(`No se cambió nada: ese código es de un gasto de ₡${monto.toLocaleString('es-CR')}, no de «${descripcion}». Ponga solo ese monto, con ₡, en la descripción, o búsquelo otra vez.`);
    }
    return;
  }
  if (t !== 'animales' && !DE_UN_ANIMAL.has(t)) return;
  const animalId = t === 'animales' ? id : (await existe(tx, empresaId, t, id, ['animal_id'])).animal_id as string | null;
  if (!animalId) return;
  const { arete, peso_ingreso_kg: peso } = await existe(tx, empresaId, 'animales', animalId, ['arete', 'peso_ingreso_kg']) as { arete: string | null; peso_ingreso_kg: number | null };
  // La descripción empieza por el arete completo: «1021» no es el 102, y «103, no el 102» tampoco.
  const dicho = descripcion.trim().replace(/^(?:arete|animal)\s/i, '').trim();
  const bien = arete ? normalizarArete(dicho.split(/[\s,;:()]/)[0].replace(/\.$/, '')) === normalizarArete(arete)
      || (/\s/.test(arete) && /^(?:[\s,;:()]|$)/.test(dicho.slice(arete.length)) && dicho.toUpperCase().startsWith(arete.toUpperCase()))
    // Sin arete puede haber varios: el peso de ingreso dice cuál.
    : /^sin arete/i.test(dicho) && (peso === null || (dicho.match(/\d+(?:[.,]\d+)?/g) ?? []).some((n) => Number(n.replace(',', '.')) === Number(peso)));
  if (!bien) {
    throw new ErrorFinca(`No se cambió nada: ese código es del animal ${arete || `sin arete de ${peso ?? '?'} kg de ingreso`}, no de «${descripcion}». Empiece la descripción por «${arete || `sin arete, ${peso ?? '?'} kg`}», o búsquelo otra vez.`);
  }
}

/** Tras cambiar el peso de ingreso: monto = kilos × ₡/kg redondeado; total = monto + flete (como al comprar). */
async function recalcularCompra(tx: Tx, empresaId: string, animalId: string): Promise<void> {
  await tx.query(
    `update compra_lineas cl set monto = round(a.peso_ingreso_kg * cl.precio_kg), total_compra = round(a.peso_ingreso_kg * cl.precio_kg) + cl.flete
       from animales a where a.id = cl.animal_id and cl.empresa_id = $1 and cl.animal_id = $2`, [empresaId, animalId]);
}

/** Deshace la salida de un animal (venta o muerte): vuelve a estar en finca, en la zona de donde salió. */
async function devolverAFinca(tx: Tx, empresaId: string, animalId: string, motivo: 'venta' | 'muerte'): Promise<void> {
  await tx.query(`delete from movimientos where empresa_id = $1 and animal_id = $2 and motivo = $3`, [empresaId, animalId, motivo]);
  await tx.query(`update animales set estado = 'en_finca' where empresa_id = $1 and id = $2`, [empresaId, animalId]);
}

/** Al corregir la fecha de una muerte o de un lote, la salida de cada animal se corre a esa fecha (validada como al registrarla). */
async function moverSalida(tx: Tx, empresaId: string, animales: string[], nueva: string, motivo: 'venta' | 'muerte'): Promise<void> {
  const problemas: string[] = [];
  for (const id of animales) {
    const a = (await tx.query<{ arete: string; fecha_ingreso: string }>(
      `select arete, fecha_ingreso from animales where empresa_id = $1 and id = $2`, [empresaId, id])).rows[0];
    if (nueva < a.fecha_ingreso) problemas.push(`${a.arete}: la fecha es anterior a su ingreso`);
    const tarde = await salidaAntesDeTiempo(tx, empresaId, id, nueva);
    if (tarde) problemas.push(`${a.arete}: ${tarde}`);
  }
  if (problemas.length) throw new ErrorFinca(`No se cambió la fecha: ${problemas.join('; ')}.`);
  await tx.query(`update movimientos set fecha = $3 where empresa_id = $1 and animal_id = any($2) and motivo = $4`, [empresaId, animales, nueva, motivo]);
}

/** Columnas que, al editarse, cambian quién estuvo en el estabulado o cuánto costó su alimento. */
const AL_EDITAR_RECALCULA: Record<string, readonly string[]> = {
  animales: ['fecha_ingreso'], movimientos: ['fecha'], defunciones: ['fecha'], ventas_lotes: ['fecha'],
  insumo_movimientos: ['fecha', 'cantidad'], insumo_compras: ['costo_unitario'], zonas: ['tipo'],
  tandas: ['dias'],
};
const AL_BORRAR_RECALCULA = new Set(['animales', 'movimientos', 'defunciones', 'ventas', 'ventas_lotes', 'insumo_movimientos', 'insumo_compras', 'tandas']);

/** Desde qué fecha hay que rehacer el estabulado por un cambio en ese registro (null = desde el principio). */
async function fechaDelRegistro(tx: Tx, empresaId: string, t: string, id: string): Promise<string | null> {
  const sql: Record<string, string> = {
    animales: `select fecha_ingreso as f from animales where empresa_id = $1 and id = $2`,
    movimientos: `select fecha as f from movimientos where empresa_id = $1 and id = $2`,
    defunciones: `select fecha as f from defunciones where empresa_id = $1 and id = $2`,
    ventas: `select l.fecha as f from ventas v join ventas_lotes l on l.id = v.lote_id where v.empresa_id = $1 and v.id = $2`,
    ventas_lotes: `select fecha as f from ventas_lotes where empresa_id = $1 and id = $2`,
    insumo_movimientos: `select fecha as f from insumo_movimientos where empresa_id = $1 and id = $2`,
    tandas: `select fecha as f from tandas where empresa_id = $1 and id = $2`,
    insumo_compras: `select m.fecha as f from insumo_compras c join insumo_movimientos m on m.id = c.movimiento_id where c.empresa_id = $1 and c.id = $2`,
  };
  if (!sql[t]) return null;
  return (await tx.query<{ f: string }>(sql[t], [empresaId, id])).rows[0]?.f ?? null;
}

const masTemprana = (a: string | null, b: string | null) => (a === null || b === null ? null : a < b ? a : b);

type Cambio = { antes: unknown; despues: unknown };

function diferencias(antes: Record<string, unknown> | null, despues: Record<string, unknown> | null): Record<string, Cambio> {
  const claves = new Set([...Object.keys(antes ?? {}), ...Object.keys(despues ?? {})]);
  const salida: Record<string, Cambio> = {};
  for (const k of claves) {
    if (SELLO.has(k)) continue;
    const a = antes?.[k] ?? null;
    const d = despues?.[k] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(d)) salida[k] = { antes: a, despues: d };
  }
  return salida;
}

export function registrarHerramientasRegistros(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'editar_registro', {
    description: 'Corrige columnas de un registro por su id. Solo se permiten estas tablas y columnas: '
      + Object.entries(EDITABLES).map(([t, c]) => `${t} (${c.join(', ')})`).join('; ')
      + '. Cambiar el ₡/kg o el flete de compra, o el peso de ingreso, recalcula el total de la compra. '
      + 'Para cambiar el monto o el reparto de un gasto, elimínelo y regístrelo de nuevo.',
    inputSchema: {
      tabla: z.string().min(1),
      id: z.string().min(1),
      descripcion: z.string().max(200).optional().describe('Póngala siempre: qué registro es, en palabras de la finca. Si es de un animal, empiece por el arete («sin arete» si no tiene); si es un gasto, ponga el monto con ₡, por ejemplo «102, novillo hosco de 260 kg» o «gasto de diésel ₡25.000 del 25/12». Es lo que la persona lee en la tarjeta'),
      cambios: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
    },
    annotations: REGISTRO,
  }, async (args: { tabla: string; id: string; descripcion?: string; cambios: Record<string, string | number | boolean | null> }, tx) => {
    const cols = columnasDe(args.tabla);
    const claves = Object.keys(args.cambios);
    if (!claves.length) throw new ErrorFinca('Diga qué columnas cambiar.');
    const malas = claves.filter((c) => !cols.includes(c));
    if (malas.length) throw new ErrorFinca(`No se puede cambiar ${malas.join(', ')} en ${args.tabla}. Columnas que sí: ${cols.join(', ')}.`);
    const antes = await existe(tx, empresaId, args.tabla, args.id, claves);
    await exigirMismoRegistro(tx, empresaId, args.tabla, args.id, args.descripcion, false);
    const recalcula = AL_EDITAR_RECALCULA[args.tabla]?.some((c) => claves.includes(c)) ?? false;
    const fechaAntes = recalcula ? await fechaDelRegistro(tx, empresaId, args.tabla, args.id) : null;
    if (args.tabla === 'defunciones' && claves.includes('fecha')) {
      const d = await existe(tx, empresaId, 'defunciones', args.id, ['animal_id']);
      await moverSalida(tx, empresaId, [d.animal_id as string], String(args.cambios.fecha), 'muerte');
    }
    if (args.tabla === 'ventas_lotes' && claves.includes('fecha')) {
      const animales = (await tx.query<{ animal_id: string }>(`select animal_id from ventas where empresa_id = $1 and lote_id = $2`, [empresaId, args.id])).rows;
      await moverSalida(tx, empresaId, animales.map((a) => a.animal_id), String(args.cambios.fecha), 'venta');
    }
    if (args.tabla === 'compra_lineas') {
      // En una sola sentencia, para que el historial muestre el cambio y el total recalculado juntos.
      await tx.query(
        `update compra_lineas cl set precio_kg = coalesce($3, cl.precio_kg), flete = coalesce($4, cl.flete),
                monto = round(a.peso_ingreso_kg * coalesce($3, cl.precio_kg)),
                total_compra = round(a.peso_ingreso_kg * coalesce($3, cl.precio_kg)) + coalesce($4, cl.flete)
           from animales a where a.id = cl.animal_id and cl.empresa_id = $1 and cl.id = $2`,
        [empresaId, args.id, args.cambios.precio_kg ?? null, args.cambios.flete ?? null]);
    } else {
      await tx.query(`update "${args.tabla}" set ${claves.map((c, i) => `"${c}" = $${i + 3}`).join(', ')} where empresa_id = $1 and id = $2`,
        [empresaId, args.id, ...claves.map((c) => args.cambios[c])]);
    }
    // Solo si de verdad cambió el producto: corregir mayúsculas o tildes no le cambia los días de retiro.
    if (args.tabla === 'tratamientos' && claves.includes('producto')
      && normalizarTexto(String(antes.producto)) !== normalizarTexto(String(args.cambios.producto))) {
      await retiroSegunCatalogo(tx, empresaId, args.id, ctx.identidad.rol, ctx.hoy());
    }
    if (args.tabla === 'animales' && claves.includes('peso_ingreso_kg')) await recalcularCompra(tx, empresaId, args.id);
    if (args.tabla === 'animales' && claves.includes('fecha_ingreso')) {
      await tx.query(`update movimientos set fecha = $3 where empresa_id = $1 and animal_id = $2 and motivo = 'ingreso'`, [empresaId, args.id, args.cambios.fecha_ingreso]);
    }
    const despues = await existe(tx, empresaId, args.tabla, args.id, claves);
    let recalculo = '';
    if (recalcula) {
      const desde = masTemprana(fechaAntes, await fechaDelRegistro(tx, empresaId, args.tabla, args.id));
      recalculo = notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, desde), desde);
    }
    return {
      texto: `Cambié ${args.tabla}: ${claves.map((c) => `${c} ${JSON.stringify(antes[c])} → ${JSON.stringify(despues[c])}`).join('; ')}.${recalculo}`,
      datos: { tabla: args.tabla, id: args.id, antes, despues },
    };
  });

  agregar(server, ctx, 'eliminar_registro', {
    description: 'Elimina un registro por su id (de las mismas tablas que editar_registro). Eliminar un animal borra sus movimientos, pesas, compra, costos, '
      + 'venta y defunción. Eliminar una venta o una defunción devuelve el animal a la finca. Las salidas de una mezcla se anulan con anular_mezcla. Eliminar una tanda del mixer (tabla tandas; el código sale en receta_mixer) devuelve sus insumos a bodega.',
    inputSchema: {
      tabla: z.string().min(1), id: z.string().min(1),
      descripcion: z.string().max(200).optional().describe('Póngala siempre: qué registro es, en palabras de la finca. Si es de un animal, empiece por el arete («sin arete» si no tiene); si es un gasto, ponga el monto con ₡, por ejemplo «102, novillo hosco de 260 kg» o «gasto de diésel ₡25.000 del 25/12». Es lo que la persona lee en la tarjeta'),
    },
    annotations: BORRADO,
  }, async (args: { tabla: string; id: string; descripcion?: string }, tx) => {
    columnasDe(args.tabla);
    await existe(tx, empresaId, args.tabla, args.id);
    await exigirMismoRegistro(tx, empresaId, args.tabla, args.id, args.descripcion, true);
    const recalcula = AL_BORRAR_RECALCULA.has(args.tabla);
    const desde = recalcula ? await fechaDelRegistro(tx, empresaId, args.tabla, args.id) : null;
    let insumos: string[] = [];
    if (args.tabla === 'tandas') {
      insumos = (await tx.query<{ id: string }>(`select distinct insumo_id as id from insumo_movimientos where empresa_id = $1 and tanda_id = $2`, [empresaId, args.id])).rows.map((f) => f.id);
    }
    if (args.tabla === 'insumo_movimientos') {
      const m = await existe(tx, empresaId, args.tabla, args.id, ['mezcla_id', 'tanda_id', 'fecha', 'insumo_id']);
      insumos = [m.insumo_id as string];
      if (m.tanda_id) throw new ErrorFinca(`Esa salida es de la tanda del ${fecha(m.fecha as string)}. Corrija la cantidad con editar_registro, o borre la tanda entera (tabla tandas, código ${m.tanda_id as string}) y los insumos vuelven a bodega.`);
      if (m.mezcla_id) throw new ErrorFinca(`Esa salida es de la mezcla del ${fecha(m.fecha as string)}; use anular_mezcla para ese día.`);
    }
    if (args.tabla === 'ventas') {
      const v = await existe(tx, empresaId, args.tabla, args.id, ['animal_id']);
      await devolverAFinca(tx, empresaId, v.animal_id as string, 'venta');
    }
    if (args.tabla === 'ventas_lotes') {
      await existe(tx, empresaId, args.tabla, args.id);
      for (const v of (await tx.query<{ animal_id: string }>(`select animal_id from ventas where empresa_id = $1 and lote_id = $2`, [empresaId, args.id])).rows) {
        await devolverAFinca(tx, empresaId, v.animal_id, 'venta');
      }
    }
    if (args.tabla === 'defunciones') {
      const d = await existe(tx, empresaId, args.tabla, args.id, ['animal_id']);
      await devolverAFinca(tx, empresaId, d.animal_id as string, 'muerte');
    }
    await tx.query(`delete from "${args.tabla}" where empresa_id = $1 and id = $2`, [empresaId, args.id]);
    // Si salió de una factura electrónica y era lo último que quedaba de ella, la factura queda libre para registrarla de nuevo.
    const libres = ['gastos', 'insumo_movimientos', 'compras'].includes(args.tabla) ? await soltarDeFactura(tx, empresaId, args.id) : [];
    const nota = libres.length ? ` La factura electrónica ${libres.join(', ')} quedó sin registros: se puede registrar de nuevo.` : '';
    const recalculo = recalcula ? notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, desde), desde) : '';
    const quedan = insumos.length ? await enBodega(tx, empresaId, insumos) : [];
    const bodega = quedan.length ? ` En bodega quedan ${quedan.map((q) => `${numero(q.queda)} ${q.unidad} de ${q.insumo}`).join(', ')}.` : '';
    return {
      texto: `Eliminé el registro de ${args.tabla}.${nota}${recalculo}${bodega}`,
      datos: { tabla: args.tabla, id: args.id, facturasLibres: libres, ...(quedan.length ? { enBodega: quedan } : {}) },
    };
  });

  agregar(server, ctx, 'historial_cambios', {
    description: 'Quién cambió qué y por qué canal (app, WhatsApp...): los últimos cambios de la finca, con el valor de antes y el de después.',
    inputSchema: {
      desde: zFecha.optional(),
      tabla: z.string().optional(),
      limite: z.number().int().min(1).max(500).optional().describe('Por defecto 50'),
    },
    annotations: LECTURA,
  }, async (args: { desde?: string; tabla?: string; limite?: number }, tx) => {
    const filtros: string[] = [];
    const params: unknown[] = [empresaId];
    if (args.desde) { params.push(args.desde); filtros.push(`a.en >= $${params.length}::date`); }
    if (args.tabla) { params.push(args.tabla); filtros.push(`a.tabla = $${params.length}`); }
    params.push(args.limite ?? 50);
    const filas = (await tx.query<{ en: string; tabla: string; registro_id: string | null; accion: string; antes: Record<string, unknown> | null; despues: Record<string, unknown> | null; usuario_id: string | null; canal: string | null; rol: string | null }>(
      `select a.en, a.tabla, a.registro_id, a.accion, a.antes, a.despues, a.usuario_id, a.canal, m.rol
         from auditoria a left join miembros m on m.empresa_id = a.empresa_id and m.usuario_id = a.usuario_id
        where a.empresa_id = $1 ${filtros.map((f) => `and ${f}`).join(' ')}
        order by a.id desc limit $${params.length}`, params)).rows;
    const cambios = filas.map((f) => ({
      en: f.en, tabla: f.tabla, registroId: f.registro_id, accion: f.accion,
      quien: f.rol ?? (f.usuario_id ? 'ex miembro' : 'sistema'), canal: f.canal, cambios: diferencias(f.antes, f.despues),
    }));
    const resumen = (c: Record<string, Cambio>) => Object.entries(c).slice(0, 6)
      .map(([k, v]) => `${k}: ${JSON.stringify(v.antes)} → ${JSON.stringify(v.despues)}`).join('; ');
    return {
      texto: tabla(['Cuándo', 'Quién', 'Canal', 'Acción', 'Tabla', 'Cambios'],
        cambios.map((c) => [c.en.slice(0, 16), c.quien, c.canal === 'sin_senal' ? 'sin señal' : c.canal, c.accion, c.tabla, resumen(c.cambios)])),
      datos: { cambios },
    };
  });

  agregar(server, ctx, 'actividad_usuarios', {
    description: 'Qué hizo cada persona de la finca en un período: cuántas pesas, tratamientos, gastos, compras, movimientos… '
      + 'anotó, cambió o borró, y el último día que anotó algo. Incluye a quien no anotó nada. Por defecto, los últimos 7 días. '
      + 'Cuenta acciones (cada tarjeta confirmada una vez), no lo que el sistema hace solo. Para ver un cambio puntual con el antes '
      + 'y el después, use historial_cambios.',
    inputSchema: {
      desde: zFecha.optional().describe('Primer día (AAAA-MM-DD). Por defecto, 6 días antes de hasta.'),
      hasta: zFecha.optional().describe('Último día (AAAA-MM-DD), incluido. Por defecto, hoy.'),
    },
    annotations: LECTURA,
  }, async (args: { desde?: string; hasta?: string }, tx) => {
    const hasta = args.hasta ?? ctx.hoy();
    const desde = args.desde ?? sumarDias(hasta, -6);
    if (desde > hasta) throw new ErrorFinca(`Revise las fechas: el ${fecha(desde)} es después del ${fecha(hasta)}.`);
    if (diasEntre(desde, hasta) > 366) throw new ErrorFinca('Pida como máximo un año de actividad a la vez.');
    const lista = await actividadDeEmpresa(tx, empresaId, desde, hasta,
      (ids) => comoSistema(tx, ctx.identidad, () => personasDeLaFinca(tx, empresaId, ids)));
    const yo = ctx.identidad.usuarioId;
    const nombre = (a: ActividadPersona) => (a.usuarioId === yo ? `Usted (${a.email || 'dueño'})` : quienEs(a));
    const filas = lista.map((a) => [nombre(a), a.acciones, textoHechos(a), a.ultimoDia ? fecha(a.ultimoDia) : null]);
    return {
      texto: `Actividad del ${fecha(desde)} al ${fecha(hasta)}:\n`
        + tabla(['Persona', 'Acciones', 'Qué hizo', 'Último día'], filas),
      datos: { desde, hasta, personas: lista },
    };
  });
}
