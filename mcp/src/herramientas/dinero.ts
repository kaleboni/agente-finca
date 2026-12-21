import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { vincularDocumento } from '../dominio/documentos.js';
import { z } from 'zod';
import { parametrosVenta, precioActualizado, precioMinimo, rentabilidad, repartir } from '../calculos/dinero.js';
import { diasEntre, ubicacionActual } from '../calculos/ganado.js';
import { redondear2 } from '../calculos/numeros.js';
import { categoriaDeAnimal, DIAS_VIGENCIA_SUBASTA, referenciaSubasta } from '../calculos/precios-subasta.js';
import { cargarPreciosSubasta } from '../dominio/precios-subasta.js';
import { textoReferencia } from './precios.js';
import { retiroDe, sumarDias, textoRetiro } from '../calculos/retiro.js';
import { avisoSinArete, esAreteSenasa } from '../calculos/trazabilidad.js';
import { cargarAnimales, cargarMovimientos } from '../dominio/cargar.js';
import { comoSistema } from '../db/sesion.js';
import { notaRecalculo, recalcularSiHaceFalta } from '../dominio/estabulado.js';
import { retirosDeEmpresa } from '../dominio/retiro.js';
import { cargarLotes, ventasLiquidadas, type LoteCargado } from '../dominio/ventas.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Identidad, Tx } from '../tipos.js';
import { agregar, buscarAnimalPorArete, buscarZona, LECTURA, normalizar, normalizarArete, REGISTRO, salidaAntesDeTiempo, zFecha } from './comun.js';
import { colones, fecha, kg, tabla } from './formato.js';

export const CATEGORIAS = ['paca', 'alimento', 'empleado', 'veterinario', 'combustible', 'mantenimiento', 'otro'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** El tipo como ya está escrito en los animales de la finca ("novillo" → "Novillo"); si no hay, como viene. */
async function tipoCanonico(tx: Tx, empresaId: string, tipo: string): Promise<string> {
  const tipos = (await tx.query<{ tipo: string }>(`select distinct tipo from animales where empresa_id = $1`, [empresaId])).rows.map((t) => t.tipo);
  return tipos.find((t) => normalizar(t) === normalizar(tipo)) ?? tipo.trim();
}

/** Lo que se pagó por insumos que entraron entre dos fechas (cantidad × costo), y los que entraron sin costo. */
export async function comprasDeInsumos(tx: Tx, empresaId: string, desde: string, hasta: string) {
  const filas = (await tx.query<{ insumo: string; cantidad: number; costo_unitario: number | null }>(
    `select i.nombre as insumo, m.cantidad, c.costo_unitario from insumo_movimientos m join insumos i on i.id = m.insumo_id
       left join insumo_compras c on c.movimiento_id = m.id
      where m.empresa_id = $1 and m.tipo = 'entrada' and m.fecha between $2 and $3`, [empresaId, desde, hasta])).rows;
  const porInsumo = new Map<string, number>();
  const sinCosto = new Set<string>();
  for (const f of filas) {
    if (f.costo_unitario === null) sinCosto.add(f.insumo);
    else porInsumo.set(f.insumo, redondear2((porInsumo.get(f.insumo) ?? 0) + f.cantidad * f.costo_unitario));
  }
  const lista = [...porInsumo].map(([insumo, monto]) => ({ insumo, monto })).sort((a, b) => b.monto - a.monto);
  return { total: redondear2(lista.reduce((s, c) => s + c.monto, 0)), porInsumo: lista, sinCosto: [...sinCosto].sort() };
}

function buscarLote(lotes: LoteCargado[], ref: string): LoteCargado {
  const lote = UUID.test(ref) ? lotes.find((l) => l.id === ref)
    : lotes.find((l) => l.nLiquidacion !== null && normalizar(l.nLiquidacion) === normalizar(ref));
  if (!lote) throw new ErrorFinca(`No encontré el lote ${ref}. Use el id del lote o su número de liquidación (vea historial_ventas).`);
  return lote;
}

function textoLiquidacion(l: LoteCargado): string {
  const q = l.liquidacion;
  return [
    tabla(['Arete', 'Tipo', 'Kilos', '₡/kg', 'Monto', 'Comisión', 'Adelanto', 'Flete', 'Costos', 'Compra', 'Neto'],
      l.ventas.map((v, i) => [v.arete, v.tipo, kg(v.pesoVentaKg), colones(v.precioKg), colones(q.porAnimal[i].monto),
        colones(q.porAnimal[i].comision), colones(q.porAnimal[i].adelanto), colones(v.flete), colones(v.costos), colones(v.totalCompra),
        colones(q.porAnimal[i].neto)])),
    '',
    `Monto ${colones(q.monto)} − comisión ${colones(q.comision)} − adelanto ${colones(q.adelanto)} − fletes ${colones(q.flete)} `
      + `− costos ${colones(q.costos)} − compra ${colones(q.totalCompra)} = neto ${colones(q.neto)}`,
  ].join('\n');
}

export interface DatosGasto {
  fecha: string; categoria: string; monto: number; documentoId?: string; descripcion?: string;
  asignacion: 'general' | 'zona' | 'animales'; zona?: string; aretes?: string[];
}

/**
 * Anota un gasto (lo que hace registrar_gasto): revisa la zona o los aretes, vincula la factura y reparte el monto
 * entre los animales. vincular: false cuando quien llama ya vinculó el documento (una factura electrónica con varias líneas).
 */
export async function anotarGasto(tx: Tx, identidad: Identidad, args: DatosGasto, opciones: { vincular?: boolean } = {}) {
  const { empresaId } = identidad;
  let animales: string[] = [];
  let zonaId: string | null = null;
  let destino = 'la finca';
  if (args.asignacion === 'zona') {
    if (!args.zona) throw new ErrorFinca('Diga a qué zona va el gasto.');
    const zona = await buscarZona(tx, empresaId, args.zona);
    zonaId = zona.id;
    destino = zona.nombre;
    animales = [...ubicacionActual(await cargarMovimientos(tx, empresaId), args.fecha)].filter(([, z]) => z === zona.id).map(([a]) => a);
    if (!animales.length) throw new ErrorFinca(`No hay animales en ${zona.nombre} el ${fecha(args.fecha)}; regístrelo como general o por aretes.`);
  } else if (args.asignacion === 'animales') {
    if (!args.aretes?.length) throw new ErrorFinca('Diga los aretes a los que va el gasto.');
    const problemas: string[] = [];
    for (const arete of new Set(args.aretes.map((a) => a.trim()))) {
      try {
        const a = await buscarAnimalPorArete(tx, empresaId, arete);
        if (a.estado !== 'en_finca') problemas.push(`${arete} no está en finca`);
        else animales.push(a.id);
      } catch (e) {
        problemas.push((e as Error).message.replace(/\.$/, ''));
      }
    }
    if (problemas.length) throw new ErrorFinca(`No se guardó el gasto: ${problemas.join('; ')}.`);
    destino = `${animales.length} animales`;
  }
  if (args.documentoId && opciones.vincular !== false) await vincularDocumento(tx, empresaId, args.documentoId, 'factura_gasto');
  const gastoId = (await tx.query<{ id: string }>(
    `insert into gastos (empresa_id, fecha, categoria, descripcion, monto, asignacion, zona_id, documento_id) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [empresaId, args.fecha, args.categoria, args.descripcion ?? null, args.monto, args.asignacion, zonaId, args.documentoId ?? null])).rows[0].id;
  const porAnimal = animales.length ? repartir(args.monto, animales.length) : 0;
  if (animales.length) {
    // El reparto lo escribe el sistema: el gasto (auditado, a nombre del usuario) es su origen.
    await comoSistema(tx, identidad, () => tx.query(
      `insert into costos_animal (empresa_id, animal_id, fecha, concepto, monto, gasto_id)
       select $1, animal, $2, 'gasto', $3, $4 from unnest($5::uuid[]) as a(animal)`,
      [empresaId, args.fecha, porAnimal, gastoId, animales]));
  }
  return {
    texto: `Gasto de ${args.categoria} por ${colones(args.monto)} el ${fecha(args.fecha)} a ${destino}`
      + (animales.length ? `: ${colones(porAnimal)} a cada uno de ${animales.length} animales.` : '.'),
    datos: { gastoId, reparto: animales.length ? { animales: animales.length, porAnimal } : null },
  };
}

export function registrarHerramientasDinero(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'registrar_gasto', {
    description: 'Registra un gasto de la finca. Asignación: general (de toda la finca), zona (se reparte por partes iguales entre los animales '
      + 'que estaban en esa zona ese día) o animales (se reparte entre los aretes dados). Para cambiar el monto o el reparto, elimínelo y regístrelo de nuevo.',
    inputSchema: {
      fecha: zFecha,
      categoria: z.enum(CATEGORIAS),
      monto: z.number().positive(),
      documentoId: z.string().optional().describe('Id del documento adjunto (la factura), si lo hay'),
      descripcion: z.string().optional(),
      asignacion: z.enum(['general', 'zona', 'animales']),
      zona: z.string().optional().describe('Si la asignación es por zona'),
      aretes: z.array(z.string().min(1)).optional().describe('Si la asignación es por animales'),
    },
    annotations: REGISTRO,
  }, async (args: DatosGasto, tx) => anotarGasto(tx, ctx.identidad, args));

  agregar(server, ctx, 'fijar_precio_mercado', {
    description: 'Fija el ₡/kg de mercado para valorar el ganado: de un animal (arete), de un tipo (Toro, Novillo...) o de todos. '
      + 'Para cada animal vale el precio más reciente que le aplique. Sin ninguno fijado, el ganado se valora con el precio de subasta '
      + 'de su categoría y peso (precios_subasta) y, si tampoco hay, con el de compra.',
    inputSchema: {
      alcance: z.enum(['animal', 'tipo', 'global']),
      precioKg: z.number().positive(),
      fecha: zFecha,
      arete: z.string().optional(),
      tipo: z.string().optional(),
    },
    annotations: REGISTRO,
  }, async (args: { alcance: 'animal' | 'tipo' | 'global'; precioKg: number; fecha: string; arete?: string; tipo?: string }, tx) => {
    let animalId: string | null = null;
    let tipo: string | null = null;
    let a = 'todos los animales';
    if (args.alcance === 'animal') {
      if (!args.arete) throw new ErrorFinca('Para fijar el precio de un animal diga su arete.');
      animalId = (await buscarAnimalPorArete(tx, empresaId, args.arete)).id;
      a = `el animal ${args.arete}`;
    } else if (args.alcance === 'tipo') {
      if (!args.tipo) throw new ErrorFinca('Para fijar el precio de un tipo diga cuál (Toro, Novillo...).');
      tipo = await tipoCanonico(tx, empresaId, args.tipo);
      a = `los de tipo ${tipo}`;
    }
    await tx.query(`insert into precios_mercado (empresa_id, fecha, alcance, animal_id, tipo, precio_kg) values ($1, $2, $3, $4, $5, $6)`,
      [empresaId, args.fecha, args.alcance, animalId, tipo, args.precioKg]);
    return {
      texto: `Precio de mercado de ${a}: ${colones(args.precioKg)}/kg desde el ${fecha(args.fecha)}.`,
      datos: { alcance: args.alcance, tipo, precioKg: args.precioKg, fecha: args.fecha },
    };
  });

  agregar(server, ctx, 'registrar_referencia_precio', {
    description: 'Anota un precio de referencia visto afuera (subasta o planta, en pie o en canal) para comparar.',
    inputSchema: {
      fecha: zFecha,
      fuente: z.enum(['subasta', 'planta']),
      lugar: z.string().min(1),
      tipo: z.string().min(1),
      base: z.enum(['en_pie', 'canal']),
      precioKg: z.number().positive(),
    },
    annotations: REGISTRO,
  }, async (args: { fecha: string; fuente: string; lugar: string; tipo: string; base: string; precioKg: number }, tx) => {
    const tipo = await tipoCanonico(tx, empresaId, args.tipo);
    await tx.query(`insert into referencias_precio (empresa_id, fecha, fuente, lugar, tipo, base, precio_kg) values ($1, $2, $3, $4, $5, $6, $7)`,
      [empresaId, args.fecha, args.fuente, args.lugar, tipo, args.base, args.precioKg]);
    return { texto: `Anoté ${tipo} a ${colones(args.precioKg)}/kg ${args.base.replace('_', ' ')} en ${args.lugar} (${fecha(args.fecha)}).`, datos: { tipo } };
  });

  agregar(server, ctx, 'crear_lote_venta', {
    description: 'Registra un lote de animales que salen a vender (por ejemplo, a subasta): los saca de la finca y calcula la liquidación estimada. '
      + 'Avisa cuáles van por debajo de su precio mínimo, a cuáles les falta CD o IV y cuáles no tienen arete de SENASA (no frena el lote), y arma el texto para mandar por WhatsApp. '
      + 'No deja vender animales en tiempo de retiro de un medicamento ni con productos sin dato de retiro (revise antes animales_en_retiro con la fecha de la venta). '
      + 'Solo el dueño puede venderlos igual, con el motivo que él mismo escriba en motivoRetiro.',
    inputSchema: {
      fecha: zFecha,
      subasta: z.string().min(1),
      comisionPct: z.number().min(0).max(99),
      adelanto: z.number().min(0).optional(),
      nLiquidacion: z.string().optional(),
      camionero: z.string().optional(),
      animales: z.array(z.object({
        arete: z.string().min(1), pesoKg: z.number().positive(), precioKg: z.number().positive(),
        flete: z.number().min(0).optional(), idVenta: z.string().optional().describe('Tiquete de la subasta donde se vende (cambia en cada subasta; el arete es el que manda)'), obs: z.string().optional(),
      })).min(1),
      motivoRetiro: z.string().trim().min(5).max(300).optional()
        .describe('Solo el dueño: por qué se venden animales que están en retiro. Lo escribe el dueño con sus palabras; nunca lo invente ni lo resuma'),
    },
    annotations: REGISTRO,
  }, async (args: { fecha: string; subasta: string; comisionPct: number; adelanto?: number; nLiquidacion?: string; camionero?: string; motivoRetiro?: string;
    animales: { arete: string; pesoKg: number; precioKg: number; flete?: number; idVenta?: string; obs?: string }[] }, tx) => {
    const problemas: string[] = [];
    const elegidos: { id: string; arete: string; tipo: string; ingreso: string }[] = [];
    const vistos = new Set<string>();
    for (const v of args.animales) {
      if (vistos.has(normalizarArete(v.arete))) { problemas.push(`${v.arete} viene repetido`); continue; }
      vistos.add(normalizarArete(v.arete));
      try {
        const a = await buscarAnimalPorArete(tx, empresaId, v.arete);
        const mismo = elegidos.find((e) => e.id === a.id);
        if (mismo) problemas.push(`${v.arete} es el mismo animal que ${mismo.arete}`);
        else if (a.estado !== 'en_finca') problemas.push(`${v.arete} no está en finca`);
        else if (args.fecha < a.fecha_ingreso) problemas.push(`la fecha es anterior al ingreso de ${v.arete}`);
        else {
          const tarde = await salidaAntesDeTiempo(tx, empresaId, a.id, args.fecha);
          if (tarde) problemas.push(`${v.arete}: ${tarde}`);
          else elegidos.push({ id: a.id, arete: a.arete, tipo: a.tipo, ingreso: a.fecha_ingreso });
        }
      } catch (e) {
        problemas.push((e as Error).message.replace(/\.$/, ''));
      }
    }
    if (problemas.length) throw new ErrorFinca(`No se creó el lote: ${problemas.join('; ')}.`);

    // Tiempo de retiro: nadie vende animales en retiro, salvo el dueño con un motivo escrito (queda en la auditoría del lote).
    // Una venta anotada con fecha lejana no esquiva el retiro: se revisa a lo sumo a una semana de hoy.
    const tope = sumarDias(ctx.hoy(), 7);
    const diaRetiro = args.fecha > tope ? tope : args.fecha;
    const retiro = await retirosDeEmpresa(tx, empresaId, diaRetiro, elegidos.map((a) => a.id));
    const enRetiro = elegidos.filter((a) => retiro.has(a.id)).map((a) => ({ arete: a.arete, ...retiroDe(retiro, a.id) }));
    const esDueno = ctx.identidad.rol === 'dueno';
    if (enRetiro.length && !(esDueno && args.motivoRetiro?.trim())) {
      const detalle = enRetiro.map((r) => `${r.arete} ${textoRetiro(r)}`).join('; ');
      const sinDato = [...new Set(enRetiro.flatMap((r) => r.sinDato.map((s) => s.producto)))];
      throw new ErrorFinca(`No se creó el lote: hay animales en tiempo de retiro el ${fecha(diaRetiro)}${diaRetiro !== args.fecha ? ' (en una venta de más de una semana adelante, el retiro se revisa a 7 días)' : ''}: ${detalle}. `
        + 'Sáquelos del lote o espere a que queden libres.'
        + (sinDato.length ? ` De ${sinDato.join(', ')} no se sabe el retiro: si la etiqueta lo dice, anótelo con configurar_medicamento.` : '')
        + (esDueno ? ' Si aun así los quiere vender, diga el motivo y queda anotado.' : ' Solo el dueño puede autorizar venderlos en retiro.'));
    }
    const motivoRetiro = enRetiro.length ? args.motivoRetiro!.trim() : null;

    const parametros = parametrosVenta(ventasLiquidadas(await cargarLotes(tx, empresaId)));
    const donde = ubicacionActual(await cargarMovimientos(tx, empresaId));
    const loteId = (await tx.query<{ id: string }>(
      `insert into ventas_lotes (empresa_id, fecha, subasta, comision_pct, adelanto, n_liquidacion, camionero, retiro_forzado) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [empresaId, args.fecha, args.subasta, args.comisionPct, args.adelanto ?? 0, args.nLiquidacion ?? null, args.camionero ?? null, motivoRetiro])).rows[0].id;
    for (const [i, v] of args.animales.entries()) {
      const a = elegidos[i];
      await tx.query(
        `insert into ventas (empresa_id, lote_id, animal_id, id_venta, peso_venta_kg, precio_kg, flete, obs) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [empresaId, loteId, a.id, v.idVenta ?? null, v.pesoKg, v.precioKg, v.flete ?? 0, v.obs ?? null]);
      await tx.query(`update animales set estado = 'vendido' where empresa_id = $1 and id = $2`, [empresaId, a.id]);
      await tx.query(
        `insert into movimientos (empresa_id, animal_id, fecha, zona_origen_id, zona_destino_id, motivo) values ($1, $2, $3, $4, null, 'venta')`,
        [empresaId, a.id, args.fecha, donde.get(a.id) ?? null]);
    }
    const recalculo = notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, args.fecha), args.fecha);
    const lote = (await cargarLotes(tx, empresaId)).find((l) => l.id === loteId)!;
    const bajoMinimo = lote.ventas.filter((v, i) => {
      const minimo = precioMinimo({ totalCompra: v.totalCompra, costos: v.costos, pesoKg: v.pesoVentaKg },
        { comisionPct: args.comisionPct, fletePromedio: args.animales[i].flete ?? parametros.fletePromedio });
      return minimo !== null && v.precioKg < minimo;
    }).map((v) => v.arete);
    // Contra el promedio de subasta de su categoría y peso (de las últimas semanas antes de la fecha del lote).
    const subastas = await cargarPreciosSubasta(tx, empresaId, sumarDias(args.fecha, -DIAS_VIGENCIA_SUBASTA), args.fecha);
    const rasgos = new Map((await tx.query<{ id: string; tipo: string; sexo: string | null; raza: string | null }>(
      `select id, tipo, sexo, raza from animales where empresa_id = $1 and id = any($2::uuid[])`, [empresaId, lote.ventas.map((v) => v.animalId)])).rows
      .map((a) => [a.id, a]));
    const referencias = lote.ventas.map((v) => {
      const a = rasgos.get(v.animalId);
      return { arete: v.arete, precioKg: v.precioKg, referencia: a ? referenciaSubasta(categoriaDeAnimal(a), v.pesoVentaKg, subastas, args.fecha) : null };
    });
    const bajoSubasta = referencias.filter((r) => r.referencia && r.precioKg < r.referencia.precioKg);
    const sinDocumentos = lote.ventas
      .map((v) => ({ arete: v.arete, falta: [...(v.cd !== true ? ['CD'] : []), ...(v.iv !== true ? ['IV'] : [])] }))
      .filter((x) => x.falta.length);
    // Trazabilidad de SENASA: un animal sin arete oficial no debería salir (Decreto 44336, art. 7). Solo se avisa: no frena el lote.
    const sinAreteSenasa = elegidos.filter((a) => !esAreteSenasa(a.arete)).map((a) => a.arete);
    const kgTotal = redondear2(lote.ventas.reduce((s, v) => s + v.pesoVentaKg, 0));
    const textoWhatsApp = [
      `Lote ${fecha(args.fecha)} · ${args.subasta}`,
      ...lote.ventas.map((v, i) => `${v.arete} · ${v.tipo} · ${kg(v.pesoVentaKg)} · ${colones(v.precioKg)}/kg · ${colones(lote.liquidacion.porAnimal[i].monto)}`),
      `Total: ${lote.ventas.length} animales · ${kg(kgTotal)} · ${colones(lote.liquidacion.monto)}`,
    ].join('\n');
    const avisos = [
      ...(enRetiro.length ? [`Van en tiempo de retiro, con permiso del dueño: ${enRetiro.map((r) => `${r.arete} ${textoRetiro(r)}`).join('; ')}. Motivo: ${motivoRetiro}`] : []),
      ...(bajoMinimo.length ? [`Por debajo del precio mínimo: ${bajoMinimo.join(', ')}.`] : []),
      ...(bajoSubasta.length ? [`Por debajo del promedio de subasta: ${bajoSubasta.slice(0, 8).map((r) => `${r.arete} va a ${colones(r.precioKg)} y en subasta ${textoReferencia(r.referencia!)}`).join('; ')}`
        + `${bajoSubasta.length > 8 ? ` (y ${bajoSubasta.length - 8} más)` : ''}.`] : []),
      ...(sinDocumentos.length ? [`Sin documentos: ${sinDocumentos.map((s) => `${s.arete} (${s.falta.join(' y ')})`).join(', ')}.`] : []),
      ...(sinAreteSenasa.length ? [avisoSinArete(sinAreteSenasa)!] : []),
    ];
    return {
      texto: [`Lote del ${fecha(args.fecha)} en ${args.subasta}: ${lote.ventas.length} animales (estimado).`, '', textoLiquidacion(lote),
        ...(avisos.length ? ['', ...avisos] : []), '', 'Para WhatsApp:', textoWhatsApp].join('\n') + recalculo,
      datos: { loteId, liquidacion: lote.liquidacion, bajoMinimo, bajoSubasta: bajoSubasta.map((r) => r.arete), referencias, sinDocumentos, sinAreteSenasa, enRetiro, textoWhatsApp },
    };
  });

  agregar(server, ctx, 'registrar_liquidacion_venta', {
    description: 'Registra la liquidación final de un lote vendido (por su id o número de liquidación): comisión, adelanto y los kilos, ₡/kg o flete reales '
      + 'de cada animal. Marca el lote como liquidado y devuelve el neto.',
    inputSchema: {
      lote: z.string().min(1).describe('Id del lote o número de liquidación'),
      nLiquidacion: z.string().optional(),
      documentoId: z.string().optional().describe('Id del documento adjunto (la factura), si lo hay'),
      comisionPct: z.number().min(0).max(99).optional(),
      adelanto: z.number().min(0).optional(),
      animales: z.array(z.object({
        arete: z.string().min(1), pesoKg: z.number().positive().optional(), precioKg: z.number().positive().optional(), flete: z.number().min(0).optional(),
      })).optional(),
    },
    annotations: REGISTRO,
  }, async (args: { lote: string; nLiquidacion?: string; documentoId?: string; comisionPct?: number; adelanto?: number; animales?: { arete: string; pesoKg?: number; precioKg?: number; flete?: number }[] }, tx) => {
    const lote = buscarLote(await cargarLotes(tx, empresaId), args.lote);
    const cambios = (args.animales ?? []).map((c) => ({ c, v: lote.ventas.find((v) => normalizarArete(v.arete) === normalizarArete(c.arete)) }));
    const fuera = cambios.filter((x) => !x.v).map((x) => `${x.c.arete} no está en ese lote`);
    if (fuera.length) throw new ErrorFinca(`No se guardó la liquidación: ${fuera.join('; ')}.`);
    if (args.documentoId) await vincularDocumento(tx, empresaId, args.documentoId, 'liquidacion_venta');
    await tx.query(
      `update ventas_lotes set n_liquidacion = $3, comision_pct = $4, adelanto = $5, estado = 'liquidado', documento_id = coalesce($6, documento_id) where empresa_id = $1 and id = $2`,
      [empresaId, lote.id, args.nLiquidacion ?? lote.nLiquidacion, args.comisionPct ?? lote.comisionPct, args.adelanto ?? lote.adelanto, args.documentoId ?? null]);
    for (const { c, v } of cambios) {
      await tx.query(`update ventas set peso_venta_kg = $3, precio_kg = $4, flete = $5 where empresa_id = $1 and id = $2`,
        [empresaId, v!.id, c.pesoKg ?? v!.pesoVentaKg, c.precioKg ?? v!.precioKg, c.flete ?? v!.flete]);
    }
    const final = (await cargarLotes(tx, empresaId)).find((l) => l.id === lote.id)!;
    return {
      texto: `Liquidación del lote del ${fecha(final.fecha)} (${final.subasta ?? 'sin subasta'}${final.nLiquidacion ? `, n.º ${final.nLiquidacion}` : ''}).\n\n${textoLiquidacion(final)}`,
      datos: { loteId: final.id, liquidacion: final.liquidacion },
    };
  });

  agregar(server, ctx, 'rentabilidad', {
    description: 'Rentabilidad de cada animal en finca: lo que costó más sus costos contra lo que vale hoy (peso actual × ₡/kg de mercado), ganancia y ganancia por día. '
      + 'El ₡/kg es el fijado a mano o, si no hay, el de subasta de su categoría y peso (marcado «subasta»).',
    inputSchema: { orden: z.enum(['ganancia', 'porDia', 'dias']).optional().describe('Por defecto, ganancia de mayor a menor') },
    annotations: LECTURA,
  }, async (args: { orden?: 'ganancia' | 'porDia' | 'dias' }, tx) => {
    const hoy = ctx.hoy();
    const filas = (await cargarAnimales(tx, empresaId, true, hoy)).filter((a) => a.estado === 'en_finca').map((a) => {
      const r = rentabilidad({ totalCompra: a.totalCompra!, costos: a.costos!, pesoKg: a.pesoActualKg, precioMercadoKg: a.precioMercado!.precioKg, fechaIngreso: a.fechaIngreso }, hoy);
      return {
        arete: a.arete, tipo: a.tipo, zona: a.zona, dias: r.dias, pesoActualKg: a.pesoActualKg, totalCompra: a.totalCompra!, costos: a.costos!,
        precioKg: a.precioMercado!.precioKg, fuentePrecio: a.precioMercado!.fuente, precioActualizado: precioActualizado(a.precioMercado!.fuente, a.ganancia.gananciaUltimaKg !== null),
        valorMercado: r.valorMercado, ganancia: r.ganancia, porDia: r.porDia,
      };
    });
    const orden = args.orden ?? 'ganancia';
    filas.sort((x, y) => orden === 'dias' ? y.dias - x.dias : ((y[orden] ?? -Infinity) - (x[orden] ?? -Infinity)));
    const suma = (f: (x: (typeof filas)[number]) => number) => redondear2(filas.reduce((s, x) => s + f(x), 0));
    const totales = { animales: filas.length, inversion: suma((x) => x.totalCompra), costos: suma((x) => x.costos), valorMercado: suma((x) => x.valorMercado), ganancia: suma((x) => x.ganancia) };
    return {
      texto: [
        `${totales.animales} animales · inversión ${colones(totales.inversion)} · costos ${colones(totales.costos)} · valor ${colones(totales.valorMercado)} · ganancia ${colones(totales.ganancia)}`,
        '',
        tabla(['Arete', 'Tipo', 'Días', 'Peso', '₡/kg', 'Compra', 'Costos', 'Valor', 'Ganancia', 'Por día'], filas.map((f) => [
          f.arete, f.tipo, f.dias, kg(f.pesoActualKg), colones(f.precioKg) + (f.precioActualizado ? (f.fuentePrecio === 'subasta' ? ' (subasta)' : '') : ' (sin actualizar)'), colones(f.totalCompra),
          colones(f.costos), colones(f.valorMercado), colones(f.ganancia), f.porDia === null ? null : colones(f.porDia)])),
      ].join('\n'),
      datos: { animales: filas, totales },
    };
  });

  agregar(server, ctx, 'resumen_gastos', {
    description: 'Gastos entre dos fechas, agrupados por categoría (por defecto), por zona o por animal.',
    inputSchema: { desde: zFecha, hasta: zFecha, agrupar: z.enum(['categoria', 'zona', 'animal']).optional() },
    annotations: LECTURA,
  }, async (args: { desde: string; hasta: string; agrupar?: 'categoria' | 'zona' | 'animal' }, tx) => {
    const agrupar = args.agrupar ?? 'categoria';
    let filas: { grupo: string; monto: number }[];
    if (agrupar === 'animal') {
      filas = (await tx.query<{ grupo: string; monto: number }>(
        `select coalesce(nullif(a.arete, ''), 'sin arete') as grupo, c.monto from costos_animal c join animales a on a.id = c.animal_id
          where c.empresa_id = $1 and c.concepto = 'gasto' and c.fecha between $2 and $3`, [empresaId, args.desde, args.hasta])).rows;
    } else {
      filas = (await tx.query<{ categoria: string; asignacion: string; zona: string | null; monto: number }>(
        `select g.categoria, g.asignacion, z.nombre as zona, g.monto from gastos g left join zonas z on z.id = g.zona_id
          where g.empresa_id = $1 and g.fecha between $2 and $3`, [empresaId, args.desde, args.hasta])).rows.map((g) => ({
        grupo: agrupar === 'categoria' ? g.categoria : g.asignacion === 'zona' ? g.zona ?? 'Zona' : g.asignacion === 'general' ? 'General' : 'Por animales',
        monto: g.monto,
      }));
    }
    const grupos = new Map<string, { grupo: string; monto: number; n: number }>();
    for (const f of filas) {
      const g = grupos.get(f.grupo) ?? { grupo: f.grupo, monto: 0, n: 0 };
      g.monto = redondear2(g.monto + f.monto);
      g.n += 1;
      grupos.set(f.grupo, g);
    }
    const lista = [...grupos.values()].sort((a, b) => b.monto - a.monto || a.grupo.localeCompare(b.grupo));
    const total = redondear2(lista.reduce((s, g) => s + g.monto, 0));
    // Cada gasto con su id, para corregirlo o borrarlo.
    const gastos = (await tx.query<{ id: string; fecha: string; categoria: string; descripcion: string | null; monto: number; asignacion: string; zona: string | null }>(
      `select g.id, g.fecha, g.categoria, g.descripcion, g.monto, g.asignacion, z.nombre as zona from gastos g left join zonas z on z.id = g.zona_id
        where g.empresa_id = $1 and g.fecha between $2 and $3 order by g.fecha desc, g.creado_en desc`, [empresaId, args.desde, args.hasta])).rows;
    // Las compras de insumos (pacas, coquito...) no son gastos: entran a bodega y su costo pasa al animal cuando se consume.
    const comprasInsumos = await comprasDeInsumos(tx, empresaId, args.desde, args.hasta);
    return {
      texto: `Gastos del ${fecha(args.desde)} al ${fecha(args.hasta)}: ${colones(total)}\n\n`
        + tabla([agrupar === 'categoria' ? 'Categoría' : agrupar === 'zona' ? 'Zona' : 'Animal', 'Monto', 'Registros'], lista.map((g) => [g.grupo, colones(g.monto), g.n]))
        + (comprasInsumos.total || comprasInsumos.sinCosto.length
          ? `\n\nCompras de insumos en esas fechas (aparte de los gastos): ${colones(comprasInsumos.total)}`
            + (comprasInsumos.porInsumo.length ? ` (${comprasInsumos.porInsumo.map((c) => `${c.insumo} ${colones(c.monto)}`).join(', ')})` : '')
            + (comprasInsumos.sinCosto.length ? `; sin costo anotado: ${comprasInsumos.sinCosto.join(', ')}` : '')
          : ''),
      datos: { total, grupos: lista, gastos, comprasInsumos },
    };
  });

  agregar(server, ctx, 'historial_ventas', {
    description: 'Historial de ventas: por lote (fecha, subasta, estado, animales, monto y neto) o por animal (como el historial de la app vieja: '
      + 'días en finca, pesos y ₡/kg de compra y venta, monto, comisión, adelanto, flete, costos y ganancia neta).',
    inputSchema: {
      desde: zFecha.optional(), hasta: zFecha.optional(),
      texto: z.string().optional().describe('Arete, subasta o número de liquidación'),
      agrupar: z.enum(['lote', 'animal']).optional(),
    },
    annotations: LECTURA,
  }, async (args: { desde?: string; hasta?: string; texto?: string; agrupar?: 'lote' | 'animal' }, tx) => {
    const buscado = args.texto ? normalizar(args.texto) : null;
    const lotes = (await cargarLotes(tx, empresaId)).filter((l) => (!args.desde || l.fecha >= args.desde) && (!args.hasta || l.fecha <= args.hasta));
    const coincideLote = (l: LoteCargado) => !buscado || normalizar(l.subasta ?? '').includes(buscado) || normalizar(l.nLiquidacion ?? '').includes(buscado);
    if ((args.agrupar ?? 'lote') === 'lote') {
      const filas = lotes.filter((l) => coincideLote(l) || l.ventas.some((v) => normalizar(v.arete).includes(buscado!))).reverse().map((l) => ({
        loteId: l.id, fecha: l.fecha, subasta: l.subasta, estado: l.estado, nLiquidacion: l.nLiquidacion, animales: l.ventas.length,
        kg: redondear2(l.ventas.reduce((s, v) => s + v.pesoVentaKg, 0)), monto: l.liquidacion.monto, comision: l.liquidacion.comision,
        adelanto: l.liquidacion.adelanto, flete: l.liquidacion.flete, neto: l.liquidacion.neto,
      }));
      return {
        texto: tabla(['Fecha', 'Subasta', 'Estado', 'Liquidación', 'Animales', 'Kilos', 'Monto', 'Neto'], filas.map((f) => [
          fecha(f.fecha), f.subasta, f.estado === 'liquidado' ? 'liquidado' : 'en subasta (estimado)', f.nLiquidacion, f.animales, kg(f.kg), colones(f.monto), colones(f.neto)])),
        datos: { lotes: filas },
      };
    }
    const ventas = lotes.slice().reverse().flatMap((l) => l.ventas.map((v, i) => ({ l, v, q: l.liquidacion.porAnimal[i] })))
      .filter(({ l, v }) => coincideLote(l) || normalizar(v.arete).includes(buscado!))
      .map(({ l, v, q }) => ({
        ventaId: v.id, loteId: l.id,
        arete: v.arete, tipo: v.tipo, fecha: l.fecha, subasta: l.subasta, estado: l.estado, diasEnFinca: diasEntre(v.fechaIngreso, l.fecha),
        pesoCompraKg: v.pesoCompraKg, pesoVentaKg: v.pesoVentaKg, precioKgCompra: v.precioKgCompra, precioKgVenta: v.precioKg,
        monto: q.monto, comision: q.comision, adelanto: q.adelanto, flete: v.flete, costos: v.costos, totalCompra: v.totalCompra, ganancia: q.neto,
      }));
    return {
      texto: tabla(['Arete', 'Tipo', 'Fecha', 'Días', 'Kg compra', 'Kg venta', '₡/kg compra', '₡/kg venta', 'Monto', 'Comisión', 'Adelanto', 'Flete', 'Costos', 'Ganancia'],
        ventas.map((v) => [v.arete, v.tipo, fecha(v.fecha), v.diasEnFinca, kg(v.pesoCompraKg), kg(v.pesoVentaKg), colones(v.precioKgCompra), colones(v.precioKgVenta),
          colones(v.monto), colones(v.comision), colones(v.adelanto), colones(v.flete), colones(v.costos), colones(v.ganancia)])),
      datos: { ventas },
    };
  });

  agregar(server, ctx, 'referencias_precio', {
    description: 'Precios de referencia por tipo de animal: la última venta propia liquidada (₡/kg, dónde y cuándo), el promedio de los últimos 90 días '
      + 'y las referencias anotadas a mano recientes de subastas y plantas. Los precios que la finca trae sola de las subastas están en precios_subasta.',
    inputSchema: { tipo: z.string().optional() },
    annotations: LECTURA,
  }, async (args: { tipo?: string }, tx) => {
    const hoy = ctx.hoy();
    const quiere = (t: string | null) => !args.tipo || normalizar(t ?? '') === normalizar(args.tipo);
    const ventas = (await cargarLotes(tx, empresaId)).filter((l) => l.estado === 'liquidado')
      .flatMap((l) => l.ventas.map((v) => ({ tipo: v.tipo, precioKg: v.precioKg, fecha: l.fecha, lugar: l.subasta })))
      .filter((v) => quiere(v.tipo) && v.fecha <= hoy);
    const porTipo = new Map<string, typeof ventas>();
    for (const v of ventas) porTipo.set(v.tipo, [...(porTipo.get(v.tipo) ?? []), v]);
    const tipos = [...porTipo.entries()].map(([tipo, vs]) => {
      const ultima = vs[vs.length - 1];
      const recientes = vs.filter((v) => diasEntre(v.fecha, hoy) <= 90);
      return {
        tipo,
        ultima: { precioKg: ultima.precioKg, lugar: ultima.lugar, fecha: ultima.fecha },
        promedio90: recientes.length ? redondear2(recientes.reduce((s, v) => s + v.precioKg, 0) / recientes.length) : null,
        n: recientes.length,
      };
    }).sort((a, b) => a.tipo.localeCompare(b.tipo));
    const anotadas = (await tx.query<{ fecha: string; fuente: string; lugar: string | null; tipo: string | null; base: string; precio_kg: number }>(
      `select fecha, fuente, lugar, tipo, base, precio_kg from referencias_precio where empresa_id = $1 and origen = 'manual' and fecha <= $2 order by fecha desc, creado_en desc`,
      [empresaId, hoy])).rows.filter((r) => quiere(r.tipo) && diasEntre(r.fecha, hoy) <= 90)
      .map((r) => ({ fecha: r.fecha, fuente: r.fuente, lugar: r.lugar, tipo: r.tipo, base: r.base, precioKg: r.precio_kg }));
    return {
      texto: [
        tabla(['Tipo', 'Última venta', 'Dónde', 'Cuándo', 'Promedio 90 días', 'Ventas'], tipos.map((t) => [
          t.tipo, colones(t.ultima.precioKg), t.ultima.lugar, fecha(t.ultima.fecha), t.promedio90 === null ? null : colones(t.promedio90), t.n])),
        ...(anotadas.length ? ['', 'Referencias anotadas', tabla(['Fecha', 'Fuente', 'Lugar', 'Tipo', 'Base', '₡/kg'], anotadas.map((r) => [
          fecha(r.fecha), r.fuente, r.lugar, r.tipo, r.base.replace('_', ' '), colones(r.precioKg)]))] : []),
      ].join('\n'),
      datos: { tipos, anotadas },
    };
  });
}
