import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, normalizar, REGISTRO } from './comun.js';
import { pesosVentaDe } from '../dominio/pronosticos.js';
import { datosSenasaFinca, hayColumnasSenasa } from '../dominio/trazabilidad.js';
import { kg, tabla } from './formato.js';

/** «menos de 7 días» o, si alguno es distinto, «menos de 7 días (Pacas: 10)». */
function textoAvisoInsumos(lista: { insumo: string; dias: number }[]): string {
  const cuenta = new Map<number, number>();
  for (const i of lista) cuenta.set(i.dias, (cuenta.get(i.dias) ?? 0) + 1);
  const comun = [...cuenta].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  const otros = lista.filter((i) => i.dias !== comun).map((i) => `${i.insumo}: ${i.dias}`);
  return `menos de ${comun} días${otros.length ? ` (${otros.join(', ')})` : ''}`;
}

const REGIONES = ['pacifico_norte', 'pacifico_central', 'pacifico_sur', 'valle_central', 'zona_norte', 'caribe'] as const;
const NOMBRE_REGION: Record<string, string> = {
  pacifico_norte: 'Pacífico Norte', pacifico_central: 'Pacífico Central', pacifico_sur: 'Pacífico Sur',
  valle_central: 'Valle Central', zona_norte: 'Zona Norte', caribe: 'Caribe',
};
const NOMBRE_DATO: Record<string, string> = { cue: 'el CUE', cvo: 'el CVO', marca_ganado: 'la marca de ganado' };
const TIPOS_ZONA = ['potrero', 'corral', 'estabulado', 'otro'] as const;

/** Perfil de la finca y alta de zonas: lo que el agente usa en la guía de arranque. */
export function registrarHerramientasPerfil(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'ver_perfil_empresa', {
    description: 'El perfil de la finca: nombre, región climática, cantón, la descripción que dio el dueño, sus zonas y sus insumos. '
      + 'Úselo al empezar una conversación nueva o para la guía de arranque.',
    inputSchema: {},
    annotations: LECTURA,
  }, async (_args, tx) => {
    const e = (await tx.query<{ nombre: string; region: string; canton: string | null; perfil: string }>(
      `select nombre, region, canton, perfil from empresas where id = $1`, [empresaId])).rows[0];
    // Los datos de SENASA se leen aparte: si el código llega antes que la migración de trazabilidad, salen null y el perfil no falla.
    const senasa = await datosSenasaFinca(tx, empresaId);
    const zonas = (await tx.query<{ nombre: string; tipo: string; hectareas: number | null; pasto: string | null }>(
      `select nombre, tipo, hectareas, pasto from zonas where empresa_id = $1 and activa order by tipo, nombre`, [empresaId])).rows;
    const filasInsumo = (await tx.query<{ nombre: string; aviso_dias: number }>(
      `select nombre, aviso_dias from insumos where empresa_id = $1 order by nombre`, [empresaId])).rows;
    const insumos = filasInsumo.map((i) => i.nombre);
    const pesosVenta = await pesosVentaDe(tx, empresaId);
    const avisoInsumos = filasInsumo.map((i) => ({ insumo: i.nombre, dias: i.aviso_dias }));
    return {
      texto: [
        `${e.nombre} · ${NOMBRE_REGION[e.region] ?? e.region}${e.canton ? ` · ${e.canton}` : ''}`,
        e.perfil ? `Perfil: ${e.perfil}` : 'Perfil: (sin escribir todavía)',
        // Lo que pide la guía de movilización de SENASA sobre la finca (ver calculos/trazabilidad.ts).
        ...(senasa.guardados ? [`SENASA: CUE ${senasa.cue ?? '(sin anotar)'} · CVO ${senasa.cvo ?? '(sin anotar)'} · marca ${senasa.marcaGanado ?? '(sin anotar)'}`] : []),
        '',
        tabla(['Zona', 'Tipo', 'Hectáreas', 'Pasto'], zonas.map((z) => [z.nombre, z.tipo, z.hectareas, z.pasto])),
        '',
        `Insumos: ${insumos.length ? insumos.join(', ') : 'ninguno registrado'}`,
        `Peso de venta: ${pesosVenta.length ? pesosVenta.map((p) => `${p.tipo ?? 'toda la finca'} ${kg(p.pesoKg)} (aviso ${p.avisoDias} días antes)`).join('; ') : 'sin definir'}`,
        ...(avisoInsumos.length ? [`Aviso de insumos: ${textoAvisoInsumos(avisoInsumos)}`] : []),
      ].join('\n'),
      datos: { ...e, cue: senasa.cue, cvo: senasa.cvo, marca_ganado: senasa.marcaGanado, zonas, insumos, pesosVenta, avisoInsumos },
    };
  });

  agregar(server, ctx, 'actualizar_perfil_empresa', {
    description: 'Cambia los datos de la finca: nombre, región climática, cantón, el perfil (texto libre con lo que el agente debe saber: '
      + 'qué hace la finca, dónde compra, cómo trabaja) y los datos de SENASA para la guía de movilización: el código del establecimiento (CUE), '
      + 'el número de CVO y la marca de ganado (fierro); un texto vacío ("") borra uno de esos tres. Solo el dueño.',
    inputSchema: {
      nombre: z.string().min(1).optional(),
      region: z.enum(REGIONES).optional(),
      canton: z.string().min(1).optional(),
      perfil: z.string().max(4000).optional(),
      cue: z.string().trim().max(40).optional().describe('Código único del establecimiento en SENASA / Trazar-Agro; "" lo borra'),
      cvo: z.string().trim().max(40).optional().describe('Número del Certificado Veterinario de Operación (CVO); "" lo borra'),
      marcaGanado: z.string().trim().max(120).optional().describe('Marca de ganado (fierro) registrada, como la escriben en la guía; "" la borra'),
    },
    annotations: REGISTRO,
  }, async (args: { nombre?: string; region?: string; canton?: string; perfil?: string; cue?: string; cvo?: string; marcaGanado?: string }, tx) => {
    const COLUMNA: Record<string, string> = { marcaGanado: 'marca_ganado' };
    // Los datos de SENASA vacíos se borran (null); todo se guarda sin espacios a los lados.
    const cambios = Object.entries(args).filter(([, v]) => v !== undefined).map(([c, v]): [string, string | null] => {
      const columna = COLUMNA[c] ?? c;
      const valor = (v as string).trim();
      return [columna, columna in NOMBRE_DATO && !valor ? null : valor];
    });
    if (!cambios.length) throw new ErrorFinca('Diga qué dato de la finca cambiar.');
    if (cambios.some(([c]) => c in NOMBRE_DATO) && !await hayColumnasSenasa(tx)) {
      throw new ErrorFinca('Todavía no se pueden guardar el CUE, el CVO ni la marca de ganado: falta una actualización de la base de la finca. '
        + 'No se guardó nada; mientras tanto, escríbalos directo en la guía de Trazar-Agro.');
    }
    const r = await tx.query(`update empresas set ${cambios.map(([c], i) => `${c} = $${i + 2}`).join(', ')} where id = $1 returning id`,
      [empresaId, ...cambios.map(([, v]) => v)]);
    if (!r.rows.length) throw new ErrorFinca('Los datos de la finca los cambia solo el dueño, así que no guardé nada.');
    const nombres = (borrado: boolean) => cambios.filter(([, v]) => (v === null) === borrado).map(([c]) => NOMBRE_DATO[c] ?? c).join(', ');
    const puestos = nombres(false);
    const borrados = nombres(true);
    return {
      texto: `Listo, ${[puestos && `actualicé ${puestos}`, borrados && `borré ${borrados}`].filter(Boolean).join(' y ')} de la finca.`,
      datos: Object.fromEntries(cambios),
    };
  });

  agregar(server, ctx, 'crear_zona', {
    description: 'Agrega una zona a la finca: potrero, corral, estabulado u otro, con hectáreas, pasto y días de descanso objetivo '
      + '(lluviosa 30 y seca 45 si no se dicen).',
    inputSchema: {
      nombre: z.string().min(1),
      tipo: z.enum(TIPOS_ZONA),
      hectareas: z.number().positive().optional(),
      pasto: z.string().optional(),
      descansoLluviosaDias: z.number().int().positive().optional(),
      descansoSecaDias: z.number().int().positive().optional(),
      ocupacionMaxDias: z.number().int().positive().optional(),
    },
    annotations: REGISTRO,
  }, async (args: { nombre: string; tipo: string; hectareas?: number; pasto?: string; descansoLluviosaDias?: number; descansoSecaDias?: number; ocupacionMaxDias?: number }, tx) => {
    const nombre = args.nombre.trim();
    const existentes = (await tx.query<{ nombre: string }>(`select nombre from zonas where empresa_id = $1`, [empresaId])).rows;
    const igual = existentes.find((z) => normalizar(z.nombre) === normalizar(nombre));
    if (igual) throw new ErrorFinca(`Ya existe la zona ${igual.nombre}.`);
    const id = (await tx.query<{ id: string }>(
      `insert into zonas (empresa_id, nombre, tipo, hectareas, pasto, descanso_lluviosa_dias, descanso_seca_dias, ocupacion_max_dias)
       values ($1, $2, $3, $4, $5, coalesce($6, 30), coalesce($7, 45), $8) returning id`,
      [empresaId, nombre, args.tipo, args.hectareas ?? null, args.pasto ?? null, args.descansoLluviosaDias ?? null,
        args.descansoSecaDias ?? null, args.ocupacionMaxDias ?? null])).rows[0].id;
    return { texto: `Listo, agregué la zona ${nombre} (${args.tipo}).`, datos: { id, nombre, tipo: args.tipo } };
  });
}
