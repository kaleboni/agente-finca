import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { documentoVisible, MIME_XML, vincularDocumento } from '../dominio/documentos.js';
import { exigirNoRegistrada, facturaPorClave, guardarDestinos, guardarFactura, leerComprobante } from '../dominio/facturas.js';
import { aColones } from '../calculos/facturas.js';
import type { Comprobante } from '../documentos/hacienda.js';
import { z } from 'zod';
import { veDinero } from '../auth/permisos.js';
import { diasEntre, epoca, estadoZonas, ubicacionActual, type Region } from '../calculos/ganado.js';
import { DIAS_PROMEDIO, listoParaEntrar, textoNdvi } from '../calculos/ndvi.js';
import { redondear2 } from '../calculos/numeros.js';
import { retiroDe, sumarDias, textoRetiro } from '../calculos/retiro.js';
import { buscarPorSenas, sexoDe, type AnimalConSenas } from '../calculos/senas.js';
import { cargarAnimales, cargarMovimientos, type AnimalCargado } from '../dominio/cargar.js';
import { notaRecalculo, recalcularSiHaceFalta } from '../dominio/estabulado.js';
import { registrarPesa } from '../dominio/pesa.js';
import { verdeDeEmpresa } from '../dominio/ndvi.js';
import { retirosDeEmpresa } from '../dominio/retiro.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';
import { agregar, buscarAnimalPorArete, buscarZona, exigirPesos, LECTURA, normalizar, normalizarArete, REGISTRO, salidaAntesDeTiempo, zFecha } from './comun.js';
import { colones, fecha, kg, numero, tabla } from './formato.js';

const ESTADOS = ['en_finca', 'vendido', 'muerto'] as const;

async function zonasDe(tx: Tx, empresaId: string) {
  return (await tx.query<{ id: string; nombre: string; tipo: string; activa: boolean; descanso_lluviosa_dias: number; descanso_seca_dias: number; ocupacion_max_dias: number | null }>(
    `select id, nombre, tipo, activa, descanso_lluviosa_dias, descanso_seca_dias, ocupacion_max_dias
       from zonas where empresa_id = $1 order by nombre`, [empresaId])).rows;
}

export async function regionDe(tx: Tx, empresaId: string): Promise<Region> {
  return (await tx.query<{ region: Region }>(`select region from empresas where id = $1`, [empresaId])).rows[0].region;
}

/** Filas de la tabla de animales: sin columnas de dinero para quien no lo ve. */
function filasAnimales(animales: AnimalCargado[], dinero: boolean) {
  const columnas = ['Arete', 'Tipo', 'Zona', 'Días', 'Peso actual', ...(dinero ? ['Compra', 'Costos', '₡/kg mercado'] : [])];
  const filas = animales.map((a) => [
    a.arete || '—', a.tipo, a.zona, a.diasEnFinca, kg(a.pesoActualKg),
    ...(dinero ? [colones(a.totalCompra ?? 0), colones(a.costos ?? 0), colones(a.precioMercado?.precioKg ?? 0)] : []),
  ]);
  return tabla(columnas, filas);
}

export function registrarHerramientasGanado(server: McpServer, ctx: Contexto): void {
  registrarConsultasGanado(server, ctx);
  registrarRegistrosGanado(server, ctx);
}

/** Lo que costó un animal más sus costos: lo que se pierde si muere. */
async function inversionDe(tx: Tx, empresaId: string, animalId: string): Promise<number> {
  const f = (await tx.query<{ total: number }>(
    `select coalesce((select total_compra from compra_lineas where empresa_id = $1 and animal_id = $2), 0)
          + coalesce((select sum(monto) from costos_animal where empresa_id = $1 and animal_id = $2), 0) as total`,
    [empresaId, animalId])).rows[0];
  return redondear2(f.total);
}

const sinPunto = (s: string) => s.replace(/\.$/, '');

function registrarRegistrosGanado(server: McpServer, ctx: Contexto): void {
  const { empresaId, rol } = ctx.identidad;
  const dinero = veDinero(rol);

  agregar(server, ctx, 'registrar_compra', {
    description: 'Registra una compra de ganado (por ejemplo, de una factura de subasta): cada animal con arete, tipo, kilos y ₡/kg, '
      + 'y los deja en la zona indicada. Monto = kilos × ₡/kg redondeado; total = monto + flete. Si un arete ya está en finca no guarda nada.',
    inputSchema: {
      fecha: zFecha,
      subasta: z.string().min(1).describe('Subasta o lugar de compra, por ejemplo Cañas'),
      numeroFactura: z.string().optional(),
      documentoId: z.string().optional().describe('Id del documento adjunto (la factura), si lo hay'),
      camionero: z.string().optional(),
      zona: z.string().describe('Zona donde quedan los animales'),
      animales: z.array(z.object({
        arete: z.string().describe('Arete de SENASA (por ejemplo 00-158-9413): es el que identifica al animal. Vacío si no tiene'),
        tiquete: z.string().max(30).optional().describe('Número de tiquete que le tocó en la subasta (cambia en cada subasta; es aparte del arete)'),
        tipo: z.string().min(1).describe('Toro, Novillo, Novilla, Vaca...'),
        sexo: z.string().optional(),
        raza: z.string().optional(),
        color: z.string().optional().describe('Color como lo dicen en la finca: gris, hosco, barcino, colorado, blanco...'),
        pesoKg: z.number().positive(),
        precioKg: z.number().positive(),
        flete: z.number().min(0).optional(),
        cd: z.boolean().optional().describe('Trae condición (CD)'),
        iv: z.boolean().optional().describe('Trae ivermectina (IV)'),
        obs: z.string().optional().describe('Observaciones de la factura tal como vienen: renco, preñada, cacho quebrado...'),
      })).min(1),
    },
    annotations: REGISTRO,
  }, async (args: {
    fecha: string; subasta: string; numeroFactura?: string; documentoId?: string; camionero?: string; zona: string;
    animales: { arete: string; tiquete?: string; tipo: string; sexo?: string; raza?: string; color?: string; pesoKg: number; precioKg: number; flete?: number; cd?: boolean; iv?: boolean; obs?: string }[];
  }, tx) => {
    for (const a of args.animales) a.arete = a.arete.trim() ? normalizarArete(a.arete) : '';
    exigirPesos(args.animales);
    const zona = await buscarZona(tx, empresaId, args.zona);
    const aretes = args.animales.map((a) => a.arete.trim()).filter(Boolean);
    const vistos = new Set<string>();
    for (const a of aretes) {
      if (vistos.has(a.toUpperCase())) throw new ErrorFinca(`No se guardó nada: el arete ${a} viene repetido en la compra.`);
      vistos.add(a.toUpperCase());
    }
    const enFinca = new Set((await tx.query<{ arete: string }>(
      `select upper(arete) as arete from animales where empresa_id = $1 and estado = 'en_finca' and upper(arete) = any($2)`,
      [empresaId, aretes.map((a) => a.toUpperCase())])).rows.map((f) => f.arete));
    const repetidos = aretes.filter((a) => enFinca.has(a.toUpperCase()));
    if (repetidos.length) throw new ErrorFinca(`No se guardó nada: ${repetidos.map((a) => `${a} ya está en finca`).join('; ')}.`);

    // Con la factura electrónica (XML) de la subasta: se revisa que no esté registrada y queda guardada con la compra.
    let factura: Comprobante | null = null;
    if (args.documentoId) {
      if ((await documentoVisible(tx, empresaId, args.documentoId))?.mime === MIME_XML) {
        factura = (await leerComprobante(tx, ctx.almacen, empresaId, args.documentoId)).xml;
        if (factura.tipo === 'nota_credito' || factura.tipo === 'nota_debito') {
          throw new ErrorFinca('Ese XML es una nota de crédito o débito: regístrela con registrar_factura_electronica. No se guardó nada.');
        }
        exigirNoRegistrada(await facturaPorClave(tx, empresaId, factura.clave), factura);
      }
      await vincularDocumento(tx, empresaId, args.documentoId, 'factura_compra', { xml: factura !== null });
    }
    const compraId = (await tx.query<{ id: string }>(
      `insert into compras (empresa_id, fecha, subasta, numero_factura, camionero, documento_id) values ($1, $2, $3, $4, $5, $6) returning id`,
      [empresaId, args.fecha, args.subasta, args.numeroFactura ?? factura?.consecutivo ?? null, args.camionero ?? null, args.documentoId ?? null])).rows[0].id;
    const creados: { id: string; arete: string }[] = [];
    const filas: (string | number | null)[][] = [];
    let total = 0;
    for (const a of args.animales) {
      const id = (await tx.query<{ id: string }>(
        `insert into animales (empresa_id, arete, tipo, sexo, raza, color, compra_id, fecha_ingreso, peso_ingreso_kg, subasta_origen, cd, iv, obs, tiquete_compra)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
        [empresaId, a.arete.trim(), a.tipo, a.sexo ?? null, a.raza ?? null, a.color ?? null, compraId, args.fecha, a.pesoKg, args.subasta,
          a.cd ?? null, a.iv ?? null, a.obs ?? null, a.tiquete?.trim() || null])).rows[0].id;
      const monto = Math.round(a.pesoKg * a.precioKg);
      const flete = a.flete ?? 0;
      await tx.query(
        `insert into compra_lineas (empresa_id, animal_id, precio_kg, monto, flete, total_compra) values ($1, $2, $3, $4, $5, $6)`,
        [empresaId, id, a.precioKg, monto, flete, monto + flete]);
      await tx.query(
        `insert into movimientos (empresa_id, animal_id, fecha, zona_destino_id, motivo) values ($1, $2, $3, $4, 'ingreso')`,
        [empresaId, id, args.fecha, zona.id]);
      creados.push({ id, arete: a.arete.trim() });
      total += monto + flete;
      filas.push([a.arete.trim() || '—', a.tipo, kg(a.pesoKg), colones(a.precioKg), colones(monto), colones(flete), colones(monto + flete)]);
    }
    total = redondear2(total);
    let ojo = '';
    if (factura) {
      const c = factura;
      const facturaId = await guardarFactura(tx, empresaId, c, args.documentoId!);
      await guardarDestinos(tx, empresaId, facturaId, c.lineas.map((l) => ({
        linea: l.numero, destino: 'compra' as const, tabla: 'compras', registroId: compraId, monto: aColones(l.total, c.tipoCambio),
      })));
      const totalXml = aColones(c.totales.comprobante, c.tipoCambio);
      if (Math.abs(totalXml - total) > Math.max(1, totalXml * 0.01)) {
        ojo = `\nOjo: la factura electrónica dice ${colones(totalXml)} y lo anotado suma ${colones(total)} (la diferencia puede ser la comisión o el impuesto de la subasta).`;
      }
    }
    const recalculo = notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, args.fecha), args.fecha);
    return {
      texto: `Compra del ${fecha(args.fecha)} en ${args.subasta}: ${creados.length} animales a ${zona.nombre}.\n\n`
        + `${tabla(['Arete', 'Tipo', 'Kilos', '₡/kg', 'Monto', 'Flete', 'Total'], filas)}\n\nTotal de la compra: ${colones(total)}${ojo}${recalculo}`,
      datos: { compraId, animales: creados, total },
    };
  });

  agregar(server, ctx, 'cargar_inventario', {
    description: 'Carga los animales que YA están en la finca al empezar a usar el agente (sin factura de compra a mano): arete, tipo, '
      + 'sexo, raza, color, peso, fecha en que entraron y zona. Si se sabe a cuánto se compraron, use registrar_compra. Si un arete ya está en finca no guarda nada.',
    inputSchema: {
      zona: z.string().describe('Zona donde están (si están en varias, una carga por zona)'),
      fechaIngreso: zFecha.describe('Fecha en que entraron a la finca; si no se sabe, la de hoy'),
      subasta: z.string().optional().describe('De dónde vinieron, si se sabe'),
      animales: z.array(z.object({
        arete: z.string().describe('Arete de SENASA (00-158-9413). Vacío si no tiene'),
        tipo: z.string().min(1).describe('Toro, Novillo, Novilla, Vaca, Ternero...'),
        sexo: z.string().optional(),
        raza: z.string().optional(),
        color: z.string().optional(),
        pesoKg: z.number().positive().describe('Peso actual o el último que se sepa'),
        fechaIngreso: zFecha.optional().describe('Si este animal entró en otra fecha que los demás'),
        obs: z.string().optional().describe('Observaciones: renco, preñada, cacho quebrado...'),
      })).min(1).max(300),
    },
    annotations: REGISTRO,
  }, async (args: { zona: string; fechaIngreso: string; subasta?: string; animales: { arete: string; tipo: string; sexo?: string; raza?: string; color?: string; pesoKg: number; fechaIngreso?: string; obs?: string }[] }, tx) => {
    for (const a of args.animales) a.arete = a.arete.trim() ? normalizarArete(a.arete) : '';
    exigirPesos(args.animales);
    const zona = await buscarZona(tx, empresaId, args.zona);
    const aretes = args.animales.map((a) => a.arete).filter(Boolean);
    const repetidoEnLista = aretes.find((a, i) => aretes.indexOf(a) !== i);
    if (repetidoEnLista) throw new ErrorFinca(`No se guardó nada: el arete ${repetidoEnLista} viene repetido.`);
    const enFinca = (await tx.query<{ arete: string }>(
      `select arete from animales where empresa_id = $1 and estado = 'en_finca' and arete = any($2)`, [empresaId, aretes])).rows.map((f) => f.arete);
    if (enFinca.length) throw new ErrorFinca(`No se guardó nada: ${enFinca.map((a) => `${a} ya está en finca`).join('; ')}.`);
    const filas: (string | number | null)[][] = [];
    for (const a of args.animales) {
      const fechaIngreso = a.fechaIngreso ?? args.fechaIngreso;
      const id = (await tx.query<{ id: string }>(
        `insert into animales (empresa_id, arete, tipo, sexo, raza, color, fecha_ingreso, peso_ingreso_kg, subasta_origen, obs)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [empresaId, a.arete, a.tipo, a.sexo ?? null, a.raza ?? null, a.color ?? null, fechaIngreso, a.pesoKg, args.subasta ?? null, a.obs ?? null])).rows[0].id;
      await tx.query(
        `insert into movimientos (empresa_id, animal_id, fecha, zona_destino_id, motivo) values ($1, $2, $3, $4, 'ingreso')`,
        [empresaId, id, fechaIngreso, zona.id]);
      filas.push([a.arete || '—', a.tipo, [a.sexo, a.color, a.obs].filter(Boolean).join(', ') || '—', kg(a.pesoKg), fecha(fechaIngreso)]);
    }
    const recalculo = notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, args.fechaIngreso), args.fechaIngreso);
    return {
      texto: `${filas.length} ${filas.length === 1 ? 'animal cargado' : 'animales cargados'} en ${zona.nombre}.\n\n`
        + `${tabla(['Arete', 'Tipo', 'Cómo es', 'Peso', 'Entró'], filas)}${recalculo}`,
      datos: { cargados: filas.length },
    };
  });

  agregar(server, ctx, 'mover_animales', {
    description: 'Pasa animales (por arete) a otra zona en una fecha. Todo o nada: si alguno no está en finca, ya está en esa zona '
      + 'o la fecha es anterior a su ingreso, no se mueve ninguno.',
    inputSchema: {
      aretes: z.array(z.string().min(1)).min(1),
      zona: z.string().describe('Zona destino'),
      fecha: zFecha,
    },
    annotations: REGISTRO,
  }, async (args: { aretes: string[]; zona: string; fecha: string }, tx) => {
    const zona = await buscarZona(tx, empresaId, args.zona);
    const zonas = new Map((await zonasDe(tx, empresaId)).map((z) => [z.id, z.nombre]));
    const donde = ubicacionActual(await cargarMovimientos(tx, empresaId), args.fecha);
    const problemas: string[] = [];
    const mover: { id: string; arete: string; de: string | null }[] = [];
    const vistos = new Set<string>();
    for (const arete of args.aretes) {
      if (vistos.has(normalizarArete(arete))) continue;
      vistos.add(normalizarArete(arete));
      let a;
      try {
        a = await buscarAnimalPorArete(tx, empresaId, arete);
      } catch (e) {
        problemas.push(sinPunto((e as Error).message));
        continue;
      }
      const actual = donde.get(a.id) ?? null;
      if (a.estado !== 'en_finca') problemas.push(`${arete} no está en finca`);
      else if (args.fecha < a.fecha_ingreso) problemas.push(`la fecha es anterior al ingreso de ${arete} (${fecha(a.fecha_ingreso)})`);
      else if (actual === zona.id) problemas.push(`${arete} ya está en ${zona.nombre}`);
      else mover.push({ id: a.id, arete, de: actual });
    }
    if (problemas.length) throw new ErrorFinca(`No se movió ninguno: ${problemas.join('; ')}.`);
    for (const m of mover) {
      await tx.query(
        `insert into movimientos (empresa_id, animal_id, fecha, zona_origen_id, zona_destino_id, motivo) values ($1, $2, $3, $4, $5, 'traslado')`,
        [empresaId, m.id, args.fecha, m.de, zona.id]);
    }
    const movidos = mover.map((m) => ({ arete: m.arete, de: m.de ? zonas.get(m.de) ?? null : null, a: zona.nombre }));
    const recalculo = notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, args.fecha), args.fecha);
    return {
      texto: `Moví ${movidos.length} ${movidos.length === 1 ? 'animal' : 'animales'} a ${zona.nombre} el ${fecha(args.fecha)}.\n\n`
        + tabla(['Arete', 'De', 'A'], movidos.map((m) => [m.arete, m.de ?? 'sin zona', m.a])) + recalculo,
      datos: { movidos },
    };
  });

  agregar(server, ctx, 'registrar_pesa', {
    description: 'Registra una pesa: el peso de cada animal (por arete) en una fecha. Devuelve, por animal, la diferencia con su pesa anterior '
      + '(o con el ingreso) y los kg por día. Todo o nada.',
    inputSchema: {
      fecha: zFecha,
      zona: z.string().optional().describe('Zona donde se pesó'),
      nota: z.string().optional(),
      pesos: z.array(z.object({ arete: z.string().min(1), pesoKg: z.number().positive() })).min(1),
    },
    annotations: REGISTRO,
  }, async (args: { fecha: string; zona?: string; nota?: string; pesos: { arete: string; pesoKg: number }[] }, tx) => {
    exigirPesos(args.pesos);
    const zona = args.zona ? await buscarZona(tx, empresaId, args.zona) : null;
    const { pesajeId, pesos, promedioKg } = await registrarPesa(tx, empresaId, { fecha: args.fecha, zonaId: zona?.id, nota: args.nota, pesos: args.pesos });
    return {
      texto: `Pesa del ${fecha(args.fecha)}${zona ? ` en ${zona.nombre}` : ''}: ${pesos.length} animales, promedio ${kg(promedioKg)}.

`
        + tabla(['Arete', 'Peso', 'Anterior', 'Diferencia', 'kg/día'], pesos.map((p) => [
          p.arete, kg(p.pesoKg), kg(p.anteriorKg), kg(p.diferenciaKg), p.kgDia === null ? null : numero(p.kgDia)])),
      datos: { pesajeId, pesos },
    };
  });

  agregar(server, ctx, 'registrar_muerte', {
    description: 'Registra la muerte de un animal (por arete): fecha, lugar y motivo. Lo saca de su zona'
      + (dinero ? ' y dice cuánto se pierde (compra más costos).' : '.'),
    inputSchema: {
      arete: z.string().min(1),
      fecha: zFecha,
      lugar: z.string().optional(),
      motivo: z.string().optional(),
      obs: z.string().optional(),
    },
    annotations: REGISTRO,
  }, async (args: { arete: string; fecha: string; lugar?: string; motivo?: string; obs?: string }, tx) => {
    const a = await buscarAnimalPorArete(tx, empresaId, args.arete);
    if (a.estado !== 'en_finca') throw new ErrorFinca(`${args.arete} no está en finca.`);
    if (args.fecha < a.fecha_ingreso) throw new ErrorFinca(`La fecha es anterior al ingreso de ${args.arete} (${fecha(a.fecha_ingreso)}).`);
    const tarde = await salidaAntesDeTiempo(tx, empresaId, a.id, args.fecha);
    if (tarde) throw new ErrorFinca(`No se guardó la muerte de ${args.arete}: ${tarde}.`);
    const zonaActual = ubicacionActual(await cargarMovimientos(tx, empresaId)).get(a.id) ?? null;
    await tx.query(`insert into defunciones (empresa_id, animal_id, fecha, lugar, motivo, obs) values ($1, $2, $3, $4, $5, $6)`,
      [empresaId, a.id, args.fecha, args.lugar ?? null, args.motivo ?? null, args.obs ?? null]);
    await tx.query(`update animales set estado = 'muerto' where empresa_id = $1 and id = $2`, [empresaId, a.id]);
    await tx.query(
      `insert into movimientos (empresa_id, animal_id, fecha, zona_origen_id, zona_destino_id, motivo) values ($1, $2, $3, $4, null, 'muerte')`,
      [empresaId, a.id, args.fecha, zonaActual]);
    const zonaNombre = zonaActual ? (await zonasDe(tx, empresaId)).find((z) => z.id === zonaActual)?.nombre ?? null : null;
    const datos: Record<string, unknown> = { arete: a.arete, fecha: args.fecha, zona: zonaNombre };
    const recalculo = notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, args.fecha), args.fecha);
    let texto = `Registré la muerte de ${a.arete} el ${fecha(args.fecha)}${zonaNombre ? ` en ${zonaNombre}` : ''}${args.motivo ? ` (${args.motivo})` : ''}.${recalculo}`;
    if (dinero) {
      datos.perdida = await inversionDe(tx, empresaId, a.id);
      texto += `\nPérdida: ${colones(datos.perdida as number)} (compra más costos).`;
    }
    return { texto, datos };
  });
}

function registrarConsultasGanado(server: McpServer, ctx: Contexto): void {
  const { empresaId, rol } = ctx.identidad;
  const dinero = veDinero(rol);

  agregar(server, ctx, 'buscar_animales', {
    description: 'Busca animales de la finca por arete, tipo, zona o estado (por defecto, los que están en finca). '
      + 'Devuelve una fila por animal con zona, días en finca y peso actual'
      + (dinero ? ', más lo que costó, sus costos y el precio de mercado.' : '.'),
    inputSchema: {
      texto: z.string().optional().describe('Parte del arete o del tipo'),
      tipo: z.string().optional().describe('Tipo exacto: Toro, Novillo, Novilla, Vaca...'),
      zona: z.string().optional().describe('Nombre de la zona'),
      estado: z.enum(ESTADOS).optional().describe('en_finca (por defecto), vendido o muerto'),
    },
    annotations: LECTURA,
  }, async (args: { texto?: string; tipo?: string; zona?: string; estado?: (typeof ESTADOS)[number] }, tx) => {
    const zona = args.zona ? await buscarZona(tx, empresaId, args.zona) : null;
    const texto = args.texto ? normalizar(args.texto) : null;
    const animales = (await cargarAnimales(tx, empresaId, dinero, ctx.hoy())).filter((a) =>
      a.estado === (args.estado ?? 'en_finca')
      && (!zona || a.zonaId === zona.id)
      && (!args.tipo || normalizar(a.tipo) === normalizar(args.tipo))
      && (!texto || normalizar(a.arete).includes(texto) || normalizar(a.tipo).includes(texto)));
    // Tiempo de retiro de los que siguen en la finca: cuáles no se pueden vender hoy (sin montos, lo ve también el peón).
    const retiro = await retirosDeEmpresa(tx, empresaId, ctx.hoy(), animales.filter((a) => a.estado === 'en_finca').map((a) => a.id));
    const enRetiro = animales.filter((a) => retiro.has(a.id)).map((a) => ({ arete: a.arete || 'sin arete', ...retiroDe(retiro, a.id) }));
    const lineaRetiro = enRetiro.length
      ? `\n\nEn retiro, no se pueden vender hoy: ${enRetiro.slice(0, 20).map((r) => `${r.arete} ${textoRetiro(r)}`).join('; ')}`
        + `${enRetiro.length > 20 ? `; y ${enRetiro.length - 20} más (vea animales_en_retiro)` : ''}.`
      : '';
    return {
      texto: `${animales.length} ${animales.length === 1 ? 'animal' : 'animales'}\n\n${filasAnimales(animales, dinero)}${lineaRetiro}`,
      datos: { animales, enRetiro },
    };
  });

  agregar(server, ctx, 'identificar_animal', {
    description: 'Encuentra un animal cuando no se sabe el arete, por cómo lo describen: "el toretillo gris que compramos en Limonal el 30, '
      + 'como de 300 kilos, con una mancha en la frente". Filtra por lo seguro (sexo, tipo, subasta, fecha de compra, peso, zona) y ordena por '
      + 'las palabras de la descripción contra lo que traía la factura (color, raza, observaciones). Si quedan varios, dice qué característica conviene preguntar para separarlos.',
    inputSchema: {
      descripcion: z.string().optional().describe('Color, raza y señas en palabras de la persona: "gris, orejas rojas, le falta un dedo"'),
      sexo: z.enum(['macho', 'hembra']).optional(),
      tipo: z.string().optional().describe('Toro, Novillo, Novilla, Vaca, Ternero...'),
      subasta: z.string().optional().describe('Subasta donde se compró (basta parte del nombre)'),
      compradoDesde: zFecha.optional().describe('Si dicen "lo compramos el lunes" o "a finales de noviembre", el rango de fechas de compra'),
      compradoHasta: zFecha.optional(),
      pesoKg: z.number().positive().optional().describe('Peso aproximado, el de la subasta o el de ahora: se busca con un margen de ±12 % contra los dos'),
      zona: z.string().optional().describe('Potrero o zona donde se cree que está'),
      incluirSalidos: z.boolean().optional().describe('También vendidos y muertos (por defecto solo los que están en finca)'),
    },
    annotations: LECTURA,
  }, async (args: { descripcion?: string; sexo?: 'macho' | 'hembra'; tipo?: string; subasta?: string; compradoDesde?: string; compradoHasta?: string; pesoKg?: number; zona?: string; incluirSalidos?: boolean }, tx) => {
    const cargados = (await cargarAnimales(tx, empresaId, false, ctx.hoy())).filter((a) => args.incluirSalidos || a.estado === 'en_finca');
    const rasgos = new Map((await tx.query<{ id: string; sexo: string | null; raza: string | null; color: string | null; obs: string | null; subasta_origen: string | null; tiquete_compra: string | null }>(
      `select id, sexo, raza, color, obs, subasta_origen, tiquete_compra from animales where empresa_id = $1`, [empresaId])).rows.map((r) => [r.id, r]));
    const animales: AnimalConSenas[] = cargados.map((a) => {
      const r = rasgos.get(a.id);
      return {
        id: a.id, arete: a.arete, tipo: a.tipo, sexo: r?.sexo ?? null, raza: r?.raza ?? null, color: r?.color ?? null,
        obs: r?.obs ?? null, subasta: r?.subasta_origen ?? null, tiquete: r?.tiquete_compra ?? null, fechaIngreso: a.fechaIngreso,
        pesoActualKg: a.pesoActualKg, pesoIngresoKg: a.pesoIngresoKg, zona: a.zona,
      };
    });
    const r = buscarPorSenas(animales, args);
    const MAX = 8;
    const filas = r.candidatos.slice(0, MAX).map((a) => [
      a.arete || '—', a.tipo, sexoDe(a) ?? '—', [a.color, a.raza, a.obs].filter(Boolean).join(', ') || '—',
      a.subasta ? `${a.subasta} ${fecha(a.fechaIngreso)}` : fecha(a.fechaIngreso), kg(a.pesoActualKg), a.zona ?? '—']);
    const n = r.candidatos.length;
    const encabezado = n === 0 ? 'Ningún animal coincide con eso. Pruebe quitando un dato (por ejemplo la fecha o el peso).'
      : n === 1 ? `Es este: ${r.candidatos[0].arete || 'sin arete'}.`
      : `${n} animales coinciden${n > MAX ? ` (muestro ${MAX})` : ''}.`;
    const pregunta = r.reparto[0]
      ? `\n\nPara separarlos, lo que más ayuda es el ${r.reparto[0].caracteristica}: `
        + r.reparto[0].grupos.map((g) => `${g.n} ${g.valor}`).join(', ') + '.'
      : '';
    return {
      texto: `${encabezado}${n ? `\n\n${tabla(['Arete', 'Tipo', 'Sexo', 'Cómo es', 'Comprado', 'Peso', 'Zona'], filas)}` : ''}${pregunta}`,
      datos: { candidatos: r.candidatos.slice(0, MAX).map((a) => ({ id: a.id, arete: a.arete, coincide: a.coincide })), total: n, reparto: r.reparto.slice(0, 3) },
    };
  });

  agregar(server, ctx, 'ganado_por_zona', {
    description: 'Cuántas cabezas y cuántos kilos hay en cada zona hoy, y cuántos animales no tienen ubicación.',
    inputSchema: {},
    annotations: LECTURA,
  }, async (_args, tx) => {
    const animales = (await cargarAnimales(tx, empresaId, false, ctx.hoy())).filter((a) => a.estado === 'en_finca');
    const zonas = (await zonasDe(tx, empresaId)).map((z) => {
      const aqui = animales.filter((a) => a.zonaId === z.id);
      return { zona: z.nombre, tipo: z.tipo, cabezas: aqui.length, kg: redondear2(aqui.reduce((s, a) => s + a.pesoActualKg, 0)), activa: z.activa };
    }).filter((z) => z.activa || z.cabezas > 0).map(({ activa: _a, ...z }) => z);
    const sinUbicacion = animales.filter((a) => a.zonaId === null).length;
    const conGanado = zonas.filter((z) => z.cabezas > 0);
    const texto = [
      `${animales.length} cabezas en finca · ${kg(redondear2(animales.reduce((s, a) => s + a.pesoActualKg, 0)))}`,
      '',
      tabla(['Zona', 'Tipo', 'Cabezas', 'Kilos'], conGanado.map((z) => [z.zona, z.tipo, z.cabezas, kg(z.kg)])),
      ...(sinUbicacion ? ['', `Sin ubicación: ${sinUbicacion}`] : []),
    ].join('\n');
    return { texto, datos: { zonas, sinUbicacion } };
  });

  agregar(server, ctx, 'estado_zonas', {
    description: 'Estado de cada zona hoy: cabezas, días ocupada o días de descanso, el descanso que pide la época (seca o lluviosa) en la región de la finca, '
      + 'el índice verde del satélite (NDVI) si la zona está dibujada en el mapa, y si el potrero está listo para entrar.',
    inputSchema: {},
    annotations: LECTURA,
  }, async (_args, tx) => {
    const hoy = ctx.hoy();
    const region = await regionDe(tx, empresaId);
    const ep = epoca(region, hoy);
    const zonas = (await zonasDe(tx, empresaId)).filter((z) => z.activa);
    const estados = estadoZonas(await cargarMovimientos(tx, empresaId), zonas.map((z) => z.id), hoy);
    const verdes = await verdeDeEmpresa(tx, empresaId, hoy, sumarDias(hoy, -(DIAS_PROMEDIO + 20)));
    const filas = zonas.map((z, i) => {
      const objetivoDescanso = ep === 'seca' ? z.descanso_seca_dias : z.descanso_lluviosa_dias;
      const v = verdes.get(z.id) ?? null;
      return {
        zona: z.nombre,
        tipo: z.tipo,
        ...estados[i],
        objetivoDescanso,
        ocupacionMaxDias: z.ocupacion_max_dias,
        epoca: ep,
        // El índice verde del satélite (solo zonas dibujadas en el mapa y ya leídas).
        verde: v?.ultimaImagen ? { ndvi: v.ultima?.ndvi ?? null, fecha: v.ultima?.fecha ?? null, promedio: v.promedio, comparado: v.comparado, ultimaImagen: v.ultimaImagen } : null,
        ...(z.tipo === 'potrero' ? { paraEntrar: listoParaEntrar({ cabezas: estados[i].cabezas, diasDescanso: estados[i].diasDescanso, objetivoDescanso }, v) } : {}),
      };
    });
    const estadoTexto = (f: (typeof filas)[number]) =>
      f.cabezas > 0 ? `ocupada ${f.diasOcupada} días`
        : f.diasDescanso !== null ? `descanso ${f.diasDescanso} de ${f.objetivoDescanso} días` : 'sin uso registrado';
    const verdeTexto = (f: (typeof filas)[number]) => (f.verde?.ndvi != null ? `${textoNdvi(f.verde.ndvi)} (${fecha(f.verde.fecha!)})` : f.verde ? 'sin dato (nubes)' : null);
    const conVerde = filas.some((f) => f.verde);
    const columnas = ['Zona', 'Tipo', 'Cabezas', 'Estado', ...(conVerde ? ['Verde'] : []), '¿Listo?'];
    const listoTexto = (f: (typeof filas)[number]) => (!('paraEntrar' in f) || !f.paraEntrar || f.paraEntrar.listo === null ? null
      : f.paraEntrar.listo ? `sí: ${f.paraEntrar.motivo}` : `no: ${f.paraEntrar.motivo}`);
    return {
      texto: `Época ${ep} (${fecha(hoy)})\n\n${tabla(columnas, filas.map((f) => [f.zona, f.tipo, f.cabezas, estadoTexto(f), ...(conVerde ? [verdeTexto(f)] : []), listoTexto(f)]))}`,
      datos: { epoca: ep, zonas: filas.map(({ zonaId, ...f }) => ({ id: zonaId, ...f })) },
    };
  });

  agregar(server, ctx, 'historial_animal', {
    description: 'Historia de un animal por su arete: ingreso, movimientos entre zonas y pesas'
      + (dinero ? ', más su compra, costos y precio de mercado.' : '.'),
    inputSchema: { arete: z.string().min(1).describe('Arete del animal') },
    annotations: LECTURA,
  }, async (args: { arete: string }, tx) => {
    const hoy = ctx.hoy();
    const buscado = await buscarAnimalPorArete(tx, empresaId, args.arete);
    const animal = (await cargarAnimales(tx, empresaId, dinero, hoy)).find((a) => a.id === buscado.id)!;
    const zonas = new Map((await zonasDe(tx, empresaId)).map((z) => [z.id, z.nombre]));
    // Cada fila lleva su id para poder corregirla o borrarla con editar_registro / eliminar_registro.
    const movimientos = (await tx.query<{ id: string; fecha: string; zona_origen_id: string | null; zona_destino_id: string | null; motivo: string }>(
      `select id, fecha, zona_origen_id, zona_destino_id, motivo from movimientos where empresa_id = $1 and animal_id = $2 order by fecha, creado_en`,
      [empresaId, animal.id])).rows.map((m) => ({
      id: m.id,
      fecha: m.fecha,
      de: m.zona_origen_id ? zonas.get(m.zona_origen_id) ?? null : null,
      a: m.zona_destino_id ? zonas.get(m.zona_destino_id) ?? null : null,
      motivo: m.motivo,
    }));
    const pesadas = (await tx.query<{ id: string; pesaje_id: string; fecha: string; peso_kg: number }>(
      `select pl.id, pl.pesaje_id, p.fecha, pl.peso_kg from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
        where pl.empresa_id = $1 and pl.animal_id = $2 order by p.fecha`, [empresaId, animal.id])).rows;
    let previa = { fecha: animal.fechaIngreso, pesoKg: animal.pesoIngresoKg };
    const pesas = pesadas.map((p) => {
      const dif = redondear2(p.peso_kg - previa.pesoKg);
      const dias = diasEntre(previa.fecha, p.fecha);
      const fila = { id: p.id, pesajeId: p.pesaje_id, fecha: p.fecha, pesoKg: p.peso_kg, diferenciaKg: dif, kgDia: dias > 0 ? redondear2(dif / dias) : null };
      previa = { fecha: p.fecha, pesoKg: p.peso_kg };
      return fila;
    });
    const defuncion = (await tx.query<{ id: string; fecha: string; lugar: string | null; motivo: string | null }>(
      `select id, fecha, lugar, motivo from defunciones where empresa_id = $1 and animal_id = $2`, [empresaId, animal.id])).rows[0] ?? null;

    const extra = (await tx.query<{ compra_id: string | null; tiquete_compra: string | null; subasta_origen: string | null; sexo: string | null; raza: string | null; color: string | null; obs: string | null }>(
      `select compra_id, tiquete_compra, subasta_origen, sexo, raza, color, obs from animales where id = $1`, [animal.id])).rows[0];
    const aspecto = [extra.sexo, extra.raza, extra.color, extra.obs].filter(Boolean).join(' · ');
    const retiro = animal.estado === 'en_finca' ? retiroDe(await retirosDeEmpresa(tx, empresaId, ctx.hoy(), [animal.id]), animal.id) : null;
    const datos: Record<string, unknown> = { animal, compraId: extra.compra_id, tiqueteCompra: extra.tiquete_compra, sexo: extra.sexo, raza: extra.raza, color: extra.color, obs: extra.obs, movimientos, pesas, defuncion, retiro };
    const partes = [
      `Animal ${animal.arete || '—'} · ${animal.tipo} · ${animal.estado.replace('_', ' ')} · ${animal.zona ?? 'sin zona'} · ${animal.diasEnFinca} días · ${kg(animal.pesoActualKg)}`
        + (extra.tiquete_compra ? ` · tiquete ${extra.tiquete_compra}${extra.subasta_origen ? ` en ${extra.subasta_origen}` : ''}` : ''),
      ...(aspecto ? [`Cómo es: ${aspecto}`] : []),
      ...(retiro ? [retiro.estado === 'libre' ? 'Retiro: libre, se puede vender.' : `Retiro: ${textoRetiro(retiro)}; no se puede vender todavía.`] : []),
      '', 'Movimientos', tabla(['Fecha', 'De', 'A', 'Motivo'], movimientos.map((m) => [fecha(m.fecha), m.de, m.a ?? 'fuera de la finca', m.motivo])),
      '', 'Pesas', tabla(['Fecha', 'Peso', 'Diferencia', 'kg/día'], [
        [fecha(animal.fechaIngreso), kg(animal.pesoIngresoKg), 'ingreso', null],
        ...pesas.map((p) => [fecha(p.fecha), kg(p.pesoKg), kg(p.diferenciaKg), p.kgDia === null ? null : numero(p.kgDia)]),
      ]),
    ];
    if (dinero) {
      const compra = (await tx.query<{ id: string; fecha: string | null; subasta: string | null; numero_factura: string | null; precio_kg: number; monto: number; flete: number; total_compra: number }>(
        `select cl.id, c.fecha, c.subasta, c.numero_factura, cl.precio_kg, cl.monto, cl.flete, cl.total_compra
           from compra_lineas cl join animales a on a.id = cl.animal_id left join compras c on c.id = a.compra_id
          where cl.empresa_id = $1 and cl.animal_id = $2`, [empresaId, animal.id])).rows[0];
      const costos = (await tx.query<{ id: string; fecha: string; concepto: string; monto: number; gasto_id: string | null; mezcla_id: string | null }>(
        `select id, fecha, concepto, monto, gasto_id, mezcla_id from costos_animal where empresa_id = $1 and animal_id = $2 order by fecha`,
        [empresaId, animal.id])).rows.map((c) => ({ id: c.id, fecha: c.fecha, concepto: c.concepto, monto: c.monto, gastoId: c.gasto_id, mezclaId: c.mezcla_id }));
      const venta = (await tx.query<{ id: string; lote_id: string }>(
        `select id, lote_id from ventas where empresa_id = $1 and animal_id = $2`, [empresaId, animal.id])).rows[0];
      datos.compra = compra ? {
        id: compra.id, fecha: compra.fecha, subasta: compra.subasta, numeroFactura: compra.numero_factura,
        precioKg: compra.precio_kg, monto: compra.monto, flete: compra.flete, totalCompra: compra.total_compra,
      } : null;
      datos.venta = venta ? { id: venta.id, loteId: venta.lote_id } : null;
      datos.costos = { total: animal.costos ?? 0, detalle: costos };
      datos.precioMercado = animal.precioMercado;
      partes.push('', 'Dinero', tabla(['Compra', 'Costos', '₡/kg mercado', 'Desde'], [[
        colones(compra?.total_compra ?? 0), colones(animal.costos ?? 0), colones(animal.precioMercado?.precioKg ?? 0),
        animal.precioMercado?.desde
          ? `${fecha(animal.precioMercado.desde)}${animal.precioMercado.fuente === 'subasta' ? ' (subasta)' : ''}`
          : `precio de ${animal.precioMercado?.fuente}`,
      ]]));
    }
    return { texto: partes.join('\n'), datos };
  });

  agregar(server, ctx, 'resumen_pesas', {
    description: 'Resumen de cada pesa: fecha, zona, animales pesados, peso promedio y ganancia promedio en kg por día desde la pesa anterior de cada animal.',
    inputSchema: {
      zona: z.string().optional().describe('Solo las pesas de esa zona'),
      desde: zFecha.optional().describe('Solo pesas desde esta fecha (AAAA-MM-DD)'),
    },
    annotations: LECTURA,
  }, async (args: { zona?: string; desde?: string }, tx) => {
    const zona = args.zona ? await buscarZona(tx, empresaId, args.zona) : null;
    const zonas = new Map((await zonasDe(tx, empresaId)).map((z) => [z.id, z.nombre]));
    const lineas = (await tx.query<{ pesaje_id: string; fecha: string; zona_id: string | null; animal_id: string; peso_kg: number }>(
      `select p.id as pesaje_id, p.fecha, p.zona_id, pl.animal_id, pl.peso_kg
         from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id where pl.empresa_id = $1 order by p.fecha, p.creado_en`,
      [empresaId])).rows;
    const ingresos = new Map((await tx.query<{ id: string; fecha_ingreso: string; peso_ingreso_kg: number }>(
      `select id, fecha_ingreso, peso_ingreso_kg from animales where empresa_id = $1`, [empresaId])).rows
      .map((a) => [a.id, { fecha: a.fecha_ingreso, pesoKg: a.peso_ingreso_kg }]));
    const anterior = new Map<string, { fecha: string; pesoKg: number }>();
    const porPesa = new Map<string, { fecha: string; zonaId: string | null; pesos: number[]; kgDia: number[] }>();
    for (const l of lineas) {
      const previa = anterior.get(l.animal_id) ?? ingresos.get(l.animal_id)!;
      const dias = diasEntre(previa.fecha, l.fecha);
      const pesa = porPesa.get(l.pesaje_id) ?? { fecha: l.fecha, zonaId: l.zona_id, pesos: [], kgDia: [] };
      pesa.pesos.push(l.peso_kg);
      if (dias > 0) pesa.kgDia.push((l.peso_kg - previa.pesoKg) / dias);
      porPesa.set(l.pesaje_id, pesa);
      anterior.set(l.animal_id, { fecha: l.fecha, pesoKg: l.peso_kg });
    }
    const promedio = (xs: number[]) => (xs.length ? redondear2(xs.reduce((s, x) => s + x, 0) / xs.length) : null);
    const pesas = [...porPesa.values()]
      .filter((p) => (!zona || p.zonaId === zona.id) && (!args.desde || p.fecha >= args.desde))
      .map((p) => ({
        fecha: p.fecha,
        zona: p.zonaId ? zonas.get(p.zonaId) ?? null : null,
        animales: p.pesos.length,
        pesoPromedioKg: promedio(p.pesos),
        kgDiaPromedio: promedio(p.kgDia),
      }))
      .sort((a, b) => b.fecha.localeCompare(a.fecha));
    return {
      texto: tabla(['Fecha', 'Zona', 'Animales', 'Peso promedio', 'kg/día promedio'], pesas.map((p) => [
        fecha(p.fecha), p.zona, p.animales, p.pesoPromedioKg === null ? null : kg(p.pesoPromedioKg),
        p.kgDiaPromedio === null ? null : numero(p.kgDiaPromedio)])),
      datos: { pesas },
    };
  });
}
