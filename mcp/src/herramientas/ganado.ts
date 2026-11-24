import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { veDinero } from '../auth/permisos.js';
import { diasEntre, epoca, estadoZonas, type Region } from '../calculos/ganado.js';
import { redondear2 } from '../calculos/numeros.js';
import { cargarAnimales, cargarMovimientos, type AnimalCargado } from '../dominio/cargar.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';
import { agregar, buscarAnimalPorArete, buscarZona, LECTURA, normalizar, zFecha } from './comun.js';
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
    return {
      texto: `${animales.length} ${animales.length === 1 ? 'animal' : 'animales'}\n\n${filasAnimales(animales, dinero)}`,
      datos: { animales },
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
    description: 'Estado de cada zona hoy: cabezas, días ocupada o días de descanso, y el descanso que pide la época (seca o lluviosa) en la región de la finca.',
    inputSchema: {},
    annotations: LECTURA,
  }, async (_args, tx) => {
    const hoy = ctx.hoy();
    const region = await regionDe(tx, empresaId);
    const ep = epoca(region, hoy);
    const zonas = (await zonasDe(tx, empresaId)).filter((z) => z.activa);
    const estados = estadoZonas(await cargarMovimientos(tx, empresaId), zonas.map((z) => z.id), hoy);
    const filas = zonas.map((z, i) => ({
      zona: z.nombre,
      tipo: z.tipo,
      ...estados[i],
      objetivoDescanso: ep === 'seca' ? z.descanso_seca_dias : z.descanso_lluviosa_dias,
      ocupacionMaxDias: z.ocupacion_max_dias,
      epoca: ep,
    }));
    const estadoTexto = (f: (typeof filas)[number]) =>
      f.cabezas > 0 ? `ocupada ${f.diasOcupada} días`
        : f.diasDescanso !== null ? `descanso ${f.diasDescanso} de ${f.objetivoDescanso} días` : 'sin uso registrado';
    return {
      texto: `Época ${ep} (${fecha(hoy)})\n\n${tabla(['Zona', 'Tipo', 'Cabezas', 'Estado'], filas.map((f) => [f.zona, f.tipo, f.cabezas, estadoTexto(f)]))}`,
      datos: { epoca: ep, zonas: filas.map(({ zonaId: _z, ...f }) => f) },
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
    const movimientos = (await tx.query<{ fecha: string; zona_origen_id: string | null; zona_destino_id: string | null; motivo: string }>(
      `select fecha, zona_origen_id, zona_destino_id, motivo from movimientos where empresa_id = $1 and animal_id = $2 order by fecha, creado_en`,
      [empresaId, animal.id])).rows.map((m) => ({
      fecha: m.fecha,
      de: m.zona_origen_id ? zonas.get(m.zona_origen_id) ?? null : null,
      a: m.zona_destino_id ? zonas.get(m.zona_destino_id) ?? null : null,
      motivo: m.motivo,
    }));
    const pesadas = (await tx.query<{ fecha: string; peso_kg: number }>(
      `select p.fecha, pl.peso_kg from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
        where pl.empresa_id = $1 and pl.animal_id = $2 order by p.fecha`, [empresaId, animal.id])).rows;
    let previa = { fecha: animal.fechaIngreso, pesoKg: animal.pesoIngresoKg };
    const pesas = pesadas.map((p) => {
      const dif = redondear2(p.peso_kg - previa.pesoKg);
      const dias = diasEntre(previa.fecha, p.fecha);
      const fila = { fecha: p.fecha, pesoKg: p.peso_kg, diferenciaKg: dif, kgDia: dias > 0 ? redondear2(dif / dias) : null };
      previa = { fecha: p.fecha, pesoKg: p.peso_kg };
      return fila;
    });

    const datos: Record<string, unknown> = { animal, movimientos, pesas };
    const partes = [
      `Animal ${animal.arete || '—'} · ${animal.tipo} · ${animal.estado.replace('_', ' ')} · ${animal.zona ?? 'sin zona'} · ${animal.diasEnFinca} días · ${kg(animal.pesoActualKg)}`,
      '', 'Movimientos', tabla(['Fecha', 'De', 'A', 'Motivo'], movimientos.map((m) => [fecha(m.fecha), m.de, m.a ?? 'fuera de la finca', m.motivo])),
      '', 'Pesas', tabla(['Fecha', 'Peso', 'Diferencia', 'kg/día'], [
        [fecha(animal.fechaIngreso), kg(animal.pesoIngresoKg), 'ingreso', null],
        ...pesas.map((p) => [fecha(p.fecha), kg(p.pesoKg), kg(p.diferenciaKg), p.kgDia === null ? null : numero(p.kgDia)]),
      ]),
    ];
    if (dinero) {
      const compra = (await tx.query<{ fecha: string | null; subasta: string | null; numero_factura: string | null; precio_kg: number; monto: number; flete: number; total_compra: number }>(
        `select c.fecha, c.subasta, c.numero_factura, cl.precio_kg, cl.monto, cl.flete, cl.total_compra
           from compra_lineas cl join animales a on a.id = cl.animal_id left join compras c on c.id = a.compra_id
          where cl.empresa_id = $1 and cl.animal_id = $2`, [empresaId, animal.id])).rows[0];
      const costos = (await tx.query<{ fecha: string; concepto: string; monto: number }>(
        `select fecha, concepto, monto from costos_animal where empresa_id = $1 and animal_id = $2 order by fecha`, [empresaId, animal.id])).rows;
      datos.compra = compra ? {
        fecha: compra.fecha, subasta: compra.subasta, numeroFactura: compra.numero_factura,
        precioKg: compra.precio_kg, monto: compra.monto, flete: compra.flete, totalCompra: compra.total_compra,
      } : null;
      datos.costos = { total: animal.costos ?? 0, detalle: costos };
      datos.precioMercado = animal.precioMercado;
      partes.push('', 'Dinero', tabla(['Compra', 'Costos', '₡/kg mercado', 'Desde'], [[
        colones(compra?.total_compra ?? 0), colones(animal.costos ?? 0), colones(animal.precioMercado?.precioKg ?? 0),
        animal.precioMercado?.desde ? fecha(animal.precioMercado.desde) : `precio de ${animal.precioMercado?.fuente}`,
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
