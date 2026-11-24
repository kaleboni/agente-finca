import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';
import { agregar, BORRADO, LECTURA, REGISTRO, salidaAntesDeTiempo, zFecha } from './comun.js';
import { fecha, tabla } from './formato.js';

/** Tablas y columnas que se pueden corregir. Cualquier otra cosa se rechaza. */
export const EDITABLES: Record<string, readonly string[]> = {
  animales: ['arete', 'tipo', 'sexo', 'raza', 'color', 'fecha_ingreso', 'peso_ingreso_kg', 'cd', 'iv', 'obs'],
  compra_lineas: ['precio_kg', 'flete'],
  compras: ['fecha', 'subasta', 'numero_factura', 'camionero', 'obs'],
  movimientos: ['fecha'],
  pesaje_lineas: ['peso_kg'],
  pesajes: ['fecha', 'nota'],
  insumo_movimientos: ['fecha', 'cantidad', 'nota'],
  insumo_compras: ['costo_unitario', 'proveedor', 'numero_factura'],
  gastos: ['fecha', 'categoria', 'descripcion'],
  precios_mercado: ['fecha', 'precio_kg'],
  ventas: ['id_venta', 'peso_venta_kg', 'precio_kg', 'flete', 'obs'],
  ventas_lotes: ['fecha', 'subasta', 'comision_pct', 'adelanto', 'n_liquidacion', 'camionero'],
  zonas: ['nombre', 'tipo', 'hectareas', 'pasto', 'descanso_lluviosa_dias', 'descanso_seca_dias', 'ocupacion_max_dias', 'activa'],
  defunciones: ['fecha', 'lugar', 'motivo', 'obs'],
};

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
      cambios: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
    },
    annotations: REGISTRO,
  }, async (args: { tabla: string; id: string; cambios: Record<string, string | number | boolean | null> }, tx) => {
    const cols = columnasDe(args.tabla);
    const claves = Object.keys(args.cambios);
    if (!claves.length) throw new ErrorFinca('Diga qué columnas cambiar.');
    const malas = claves.filter((c) => !cols.includes(c));
    if (malas.length) throw new ErrorFinca(`No se puede cambiar ${malas.join(', ')} en ${args.tabla}. Columnas que sí: ${cols.join(', ')}.`);
    const antes = await existe(tx, empresaId, args.tabla, args.id, claves);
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
    if (args.tabla === 'animales' && claves.includes('peso_ingreso_kg')) await recalcularCompra(tx, empresaId, args.id);
    if (args.tabla === 'animales' && claves.includes('fecha_ingreso')) {
      await tx.query(`update movimientos set fecha = $3 where empresa_id = $1 and animal_id = $2 and motivo = 'ingreso'`, [empresaId, args.id, args.cambios.fecha_ingreso]);
    }
    const despues = await existe(tx, empresaId, args.tabla, args.id, claves);
    return {
      texto: `Cambié ${args.tabla}: ${claves.map((c) => `${c} ${JSON.stringify(antes[c])} → ${JSON.stringify(despues[c])}`).join('; ')}.`,
      datos: { tabla: args.tabla, id: args.id, antes, despues },
    };
  });

  agregar(server, ctx, 'eliminar_registro', {
    description: 'Elimina un registro por su id (de las mismas tablas que editar_registro). Eliminar un animal borra sus movimientos, pesas, compra, costos, '
      + 'venta y defunción. Eliminar una venta o una defunción devuelve el animal a la finca. Las salidas de una mezcla se anulan con anular_mezcla.',
    inputSchema: { tabla: z.string().min(1), id: z.string().min(1) },
    annotations: BORRADO,
  }, async (args: { tabla: string; id: string }, tx) => {
    columnasDe(args.tabla);
    if (args.tabla === 'insumo_movimientos') {
      const m = await existe(tx, empresaId, args.tabla, args.id, ['mezcla_id', 'fecha']);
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
    await existe(tx, empresaId, args.tabla, args.id);
    await tx.query(`delete from "${args.tabla}" where empresa_id = $1 and id = $2`, [empresaId, args.id]);
    return { texto: `Eliminé el registro de ${args.tabla}.`, datos: { tabla: args.tabla, id: args.id } };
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
        cambios.map((c) => [c.en.slice(0, 16), c.quien, c.canal, c.accion, c.tabla, resumen(c.cambios)])),
      datos: { cambios },
    };
  });
}
