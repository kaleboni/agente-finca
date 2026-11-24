import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, normalizar, REGISTRO } from './comun.js';
import { tabla } from './formato.js';

const REGIONES = ['pacifico_norte', 'pacifico_central', 'pacifico_sur', 'valle_central', 'zona_norte', 'caribe'] as const;
const NOMBRE_REGION: Record<string, string> = {
  pacifico_norte: 'Pacífico Norte', pacifico_central: 'Pacífico Central', pacifico_sur: 'Pacífico Sur',
  valle_central: 'Valle Central', zona_norte: 'Zona Norte', caribe: 'Caribe',
};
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
    const zonas = (await tx.query<{ nombre: string; tipo: string; hectareas: number | null; pasto: string | null }>(
      `select nombre, tipo, hectareas, pasto from zonas where empresa_id = $1 and activa order by tipo, nombre`, [empresaId])).rows;
    const insumos = (await tx.query<{ nombre: string }>(`select nombre from insumos where empresa_id = $1 order by nombre`, [empresaId])).rows.map((i) => i.nombre);
    return {
      texto: [
        `${e.nombre} · ${NOMBRE_REGION[e.region] ?? e.region}${e.canton ? ` · ${e.canton}` : ''}`,
        e.perfil ? `Perfil: ${e.perfil}` : 'Perfil: (sin escribir todavía)',
        '',
        tabla(['Zona', 'Tipo', 'Hectáreas', 'Pasto'], zonas.map((z) => [z.nombre, z.tipo, z.hectareas, z.pasto])),
        '',
        `Insumos: ${insumos.length ? insumos.join(', ') : 'ninguno registrado'}`,
      ].join('\n'),
      datos: { ...e, zonas, insumos },
    };
  });

  agregar(server, ctx, 'actualizar_perfil_empresa', {
    description: 'Cambia los datos de la finca: nombre, región climática, cantón o el perfil (texto libre con lo que el agente debe saber: '
      + 'qué hace la finca, dónde compra, cómo trabaja). Solo el dueño.',
    inputSchema: {
      nombre: z.string().min(1).optional(),
      region: z.enum(REGIONES).optional(),
      canton: z.string().min(1).optional(),
      perfil: z.string().max(4000).optional(),
    },
    annotations: REGISTRO,
  }, async (args: { nombre?: string; region?: string; canton?: string; perfil?: string }, tx) => {
    const cambios = Object.entries(args).filter(([, v]) => v !== undefined) as [string, string][];
    if (!cambios.length) throw new ErrorFinca('Diga qué dato de la finca cambiar.');
    await tx.query(`update empresas set ${cambios.map(([c], i) => `${c} = $${i + 2}`).join(', ')} where id = $1`,
      [empresaId, ...cambios.map(([, v]) => v.trim())]);
    return {
      texto: `Listo, actualicé ${cambios.map(([c]) => c).join(', ')} de la finca.`,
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
