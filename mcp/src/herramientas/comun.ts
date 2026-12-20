import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z, type ZodRawShape } from 'zod';
import { LABORALES, PERMISOS, puede } from '../auth/permisos.js';
import { comoUsuario } from '../db/sesion.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';

export const zFecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD').describe('Fecha AAAA-MM-DD');

export const LECTURA: ToolAnnotations = { readOnlyHint: true };
export const REGISTRO: ToolAnnotations = { readOnlyHint: false, destructiveHint: false };
export const BORRADO: ToolAnnotations = { readOnlyHint: false, destructiveHint: true };

export interface Salida {
  texto: string;
  datos: Record<string, unknown>;
}

/** Mensaje para el usuario según el error; null si es un error inesperado. */
export function mensajeError(e: unknown): string | null {
  if (e instanceof ErrorFinca) return e.message;
  const codigo = (e as { code?: string } | null)?.code;
  if (codigo === '42501') return 'No tiene permiso para eso.';
  if (codigo === '23505') return 'Ese registro ya existe; no se guardó nada.';
  if (codigo === '23503') return 'No se puede borrar: otros registros dependen de este (por ejemplo, movimientos de esa zona).';
  // Reglas de la finca que frena la base (raise exception en las migraciones): ya vienen en palabras de la finca.
  if (codigo === 'P0001') return `${(e as Error).message} No se guardó nada.`;
  return null;
}

/**
 * Registra una herramienta solo si el puesto la permite. Cada llamada corre en una transacción como el usuario:
 * si algo falla no se guarda nada.
 */
export function agregar(
  server: McpServer,
  ctx: Contexto,
  nombre: string,
  def: { description: string; inputSchema: ZodRawShape; annotations: ToolAnnotations },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fn: (args: any, tx: Tx) => Promise<Salida>,
): void {
  if (!(nombre in PERMISOS)) throw new Error(`La herramienta ${nombre} no está en PERMISOS.`);
  // Las laborales no dependen solo del puesto: el administrador las recibe si el dueño le activó ve_planilla.
  if (LABORALES.has(nombre) ? !ctx.identidad.vePlanilla : !puede(ctx.identidad.rol, nombre)) return;
  ctx.recolector?.set(nombre, { esquema: z.object(def.inputSchema), correr: fn });
  const manejar = async (args: unknown) => {
    try {
      const r = await comoUsuario(ctx.db, ctx.identidad, async (tx) => {
        // El «hoy» de la finca (Costa Rica) también para las reglas de la base (por ejemplo, el tiempo de retiro).
        await tx.query(`select set_config('app.hoy', $1, true)`, [ctx.hoy()]);
        return fn(args, tx);
      });
      return { content: [{ type: 'text' as const, text: r.texto }], structuredContent: r.datos };
    } catch (e) {
      const m = mensajeError(e);
      return {
        content: [{ type: 'text' as const, text: m ?? `No se pudo completar; no se guardó nada. (${(e as Error).message})` }],
        isError: true,
      };
    }
  };
  server.registerTool(nombre, { description: def.description, inputSchema: def.inputSchema, annotations: def.annotations }, manejar as never);
}

/** Sin tildes, minúsculas y espacios simples: "Panamá  Afuera" → "panama afuera". */
export function normalizar(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

/**
 * El arete como se guarda: el de SENASA (9 dígitos) siempre como 00-158-9413, aunque lo escriban con espacios,
 * puntos o sin guiones; cualquier otro, en mayúsculas. Igual que normalizar_arete() en la base.
 */
export function normalizarArete(s: string): string {
  const d = s.replace(/[\s.\-–]/g, '');
  if (/^\d{9}$/.test(d)) return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
  return s.trim().replace(/\s+/g, ' ').toUpperCase();
}

export interface AnimalBuscado {
  id: string;
  arete: string;
  estado: string;
  fecha_ingreso: string;
  peso_ingreso_kg: number;
  tipo: string;
}

/**
 * El animal con ese arete en esta finca (prefiere el que está en finca). Si no hay uno con el arete completo,
 * acepta los últimos dígitos ("el 9413") cuando solo un animal en finca termina así.
 */
export async function buscarAnimalPorArete(tx: Tx, empresaId: string, arete: string): Promise<AnimalBuscado> {
  const f = (await tx.query<AnimalBuscado>(
    `select id, arete, estado, fecha_ingreso, peso_ingreso_kg, tipo from animales
      where empresa_id = $1 and arete <> '' and upper(arete) = upper($2)
      order by (estado = 'en_finca') desc, fecha_ingreso desc, creado_en desc limit 1`,
    [empresaId, normalizarArete(arete)])).rows[0];
  if (f) return f;
  const digitos = arete.replace(/\D/g, '');
  if (digitos.length >= 3 && digitos.length < 9 && digitos.length === arete.replace(/[\s.\-–]/g, '').length) {
    const parecidos = (await tx.query<AnimalBuscado>(
      `select id, arete, estado, fecha_ingreso, peso_ingreso_kg, tipo from animales
        where empresa_id = $1 and estado = 'en_finca' and regexp_replace(arete, '\\D', '', 'g') like '%' || $2`,
      [empresaId, digitos])).rows;
    if (parecidos.length === 1) return parecidos[0];
    if (parecidos.length > 1) {
      throw new ErrorFinca(`Hay ${parecidos.length} animales que terminan en ${digitos}: ${parecidos.slice(0, 6).map((p) => p.arete).join(', ')}. Diga el arete completo.`);
    }
  }
  throw new ErrorFinca(`No encontré el animal ${arete}.`);
}

/** El último movimiento del animal que no es su salida (venta o muerte): una salida no puede ir antes que él. */
export async function ultimoMovimiento(tx: Tx, empresaId: string, animalId: string): Promise<{ fecha: string; zona: string | null } | null> {
  return (await tx.query<{ fecha: string; zona: string | null }>(
    `select m.fecha, z.nombre as zona from movimientos m left join zonas z on z.id = m.zona_destino_id
      where m.empresa_id = $1 and m.animal_id = $2 and m.motivo not in ('venta', 'muerte')
      order by m.fecha desc, m.creado_en desc limit 1`, [empresaId, animalId])).rows[0] ?? null;
}

/** Texto del error cuando una salida va antes del último movimiento; null si la fecha sirve. */
export async function salidaAntesDeTiempo(tx: Tx, empresaId: string, animalId: string, fechaSalida: string): Promise<string | null> {
  const u = await ultimoMovimiento(tx, empresaId, animalId);
  if (!u || fechaSalida >= u.fecha) return null;
  const [a, m, d] = u.fecha.split('-');
  return `la fecha es anterior a su último movimiento (${d}/${m}/${a}${u.zona ? `, a ${u.zona}` : ''})`;
}

export interface ZonaBuscada {
  id: string;
  nombre: string;
  tipo: string;
}

/** La zona por nombre (sin distinguir mayúsculas ni tildes) o por id. */
export async function buscarZona(tx: Tx, empresaId: string, nombreOId: string): Promise<ZonaBuscada> {
  const zonas = (await tx.query<ZonaBuscada>(`select id, nombre, tipo from zonas where empresa_id = $1`, [empresaId])).rows;
  const buscado = normalizar(nombreOId);
  const z = zonas.find((x) => x.id === nombreOId || normalizar(x.nombre) === buscado);
  if (!z) throw new ErrorFinca(`No encontré la zona ${nombreOId}. Zonas: ${zonas.map((x) => x.nombre).join(', ')}.`);
  return z;
}
