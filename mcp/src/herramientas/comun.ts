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
  /** Lo que se le dice al agente además de los datos; por defecto, el texto sin sus tablas (ver mensajeDe). */
  mensaje?: string;
}

const LARGO_MENSAJE = 2500;

/**
 * El texto sin las tablas, que ya van en los datos. eve le pasa al modelo SOLO structuredContent cuando lo hay: hasta el
 * 28-dic-2026 el agente nunca vio los avisos que las herramientas escriben en el texto («no se descuenta de bodega»,
 * «quedó en negativo», «se recalculó desde…») y contestaba como si no existieran.
 */
export function mensajeDe(texto: string): string {
  const t = texto.split('\n').filter((l) => !/^\s*\|.*\|\s*$/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > LARGO_MENSAJE ? `${t.slice(0, LARGO_MENSAJE)}…` : t;
}

const VALOR_MALO = new Set(['22P02', '22007', '22008', '22003', '22001', '23514', '23502', '42804']);

/** Mensaje para el usuario según el error; null si es un error inesperado. */
export function mensajeError(e: unknown): string | null {
  if (e instanceof ErrorFinca) return e.message;
  const codigo = (e as { code?: string } | null)?.code;
  if (codigo === '42501') return 'No tiene permiso para eso.';
  if (codigo === '23505') return 'Ese registro ya existe; no se guardó nada.';
  if (codigo === '23503') return 'No se puede borrar: otros registros dependen de este (por ejemplo, movimientos de esa zona).';
  // Reglas de la finca que frena la base (raise exception en las migraciones): ya vienen en palabras de la finca.
  // Un valor que la columna no acepta (texto donde va un número, una fecha mal escrita, un dato obligatorio vacío…).
  if (codigo && VALOR_MALO.has(codigo)) return 'Alguno de los datos no sirve para ese campo (por ejemplo, texto donde va un número o una fecha mal escrita). No se guardó nada: revíselo e intente de nuevo.';
  if (codigo === 'P0001') return `${(e as Error).message} No se guardó nada.`;
  return null;
}

const LLAVE_FECHA = /^(fecha|desde|hasta|vigente|comprado|ingreso$|salida$)/i;
/** Cuándo pasó algo: no puede ser después de hoy. (Desde cuándo rige una receta o unas vacaciones sí.) */
const YA_PASO = new Set(['fecha', 'fechaIngreso', 'fecha_ingreso']);

/** Revisa las fechas de lo que se manda, en cualquier nivel: que existan en el calendario y, si es un registro, que ya hayan llegado. */
export function revisarFechas(v: unknown, hoy: string, registra: boolean): void {
  if (Array.isArray(v)) v.forEach((x) => revisarFechas(x, hoy, registra));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (typeof x !== 'string' || !LLAVE_FECHA.test(k) || !/^\d{4}-\d{2}-\d{2}$/.test(x)) {
        revisarFechas(x, hoy, registra);
        continue;
      }
      const [a, m, d] = x.split('-').map(Number);
      const dia = new Date(Date.UTC(a, m - 1, d));
      const dicha = `${x.slice(8)}/${x.slice(5, 7)}/${x.slice(0, 4)}`;
      if (dia.getUTCMonth() !== m - 1 || dia.getUTCDate() !== d) throw new ErrorFinca(`La fecha ${dicha} no existe en el calendario. No se guardó nada.`);
      if (registra && YA_PASO.has(k) && x > hoy) {
        throw new ErrorFinca(`No se guardó nada: el ${dicha} todavía no ha llegado (hoy es ${hoy.slice(8)}/${hoy.slice(5, 7)}/${hoy.slice(0, 4)}). ¿Cuál es la fecha correcta?`);
      }
    }
  }
}

/** Un cero de más o de menos («2500» por 250) no se guarda: se pide revisar. */
export function exigirPesos(pesos: { arete: string; pesoKg: number }[]): void {
  const raros = pesos.filter((p) => p.pesoKg < 15 || p.pesoKg > 1500);
  if (raros.length) {
    throw new ErrorFinca(`No se guardó nada: revise el peso de ${raros.slice(0, 8).map((p) => `${p.arete || 'uno sin arete'} (${String(p.pesoKg).replace('.', ',')} kg)`).join(', ')}. Un animal pesa entre 15 y 1.500 kg.`);
  }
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
      // Sí pueden llevar un día que viene: una nota («el 5 de enero llega el veterinario») y un lote de venta programado.
      const programable = nombre === 'anotar_nota' || nombre === 'crear_lote_venta'
        || (nombre === 'editar_registro' && ['notas', 'ventas_lotes'].includes((args as { tabla: string }).tabla));
      revisarFechas(args, ctx.hoy(), def.annotations.readOnlyHint !== true && !programable);
      const r = await comoUsuario(ctx.db, ctx.identidad, async (tx) => {
        // El «hoy» de la finca (Costa Rica) también para las reglas de la base (por ejemplo, el tiempo de retiro).
        await tx.query(`select set_config('app.hoy', $1, true)`, [ctx.hoy()]);
        return fn(args, tx);
      });
      return { content: [{ type: 'text' as const, text: r.texto }], structuredContent: { mensaje: r.mensaje ?? mensajeDe(r.texto), ...r.datos } };
    } catch (e) {
      const m = mensajeError(e);
      // Lo inesperado queda en el registro del servidor; a la persona no se le muestra en inglés.
      if (!m) console.error(`[${nombre}]`, (e as Error).message);
      return {
        content: [{ type: 'text' as const, text: m ?? 'No se pudo completar por una falla del sistema; no se guardó nada. Intente de nuevo en un momento.' }],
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

/** Lo que se dice antes del número y no es parte del arete: «el 9413», «al arete 9413», «la número 9413». */
const ANTES_DEL_ARETE = /^(?:(?:el|la|al|del|arete|n[uú]mero|no\.?|#)\s*)+(?=\d)/i;

/**
 * El animal con ese arete en esta finca. Acepta el arete completo o los últimos dígitos («el 9413») cuando solo un animal
 * en finca termina así. Si lo que dijeron puede ser más de un animal, no escoge: pide el arete completo.
 */
export async function buscarAnimalPorArete(tx: Tx, empresaId: string, dicho: string): Promise<AnimalBuscado> {
  const arete = dicho.trim().replace(ANTES_DEL_ARETE, '') || dicho;
  const exactos = (await tx.query<AnimalBuscado>(
    `select id, arete, estado, fecha_ingreso, peso_ingreso_kg, tipo from animales
      where empresa_id = $1 and arete <> '' and upper(arete) = upper($2)
      order by (estado = 'en_finca') desc, fecha_ingreso desc, creado_en desc`,
    [empresaId, normalizarArete(arete)])).rows;
  const exacto = exactos[0];
  const digitos = arete.replace(/\D/g, '');
  const parcial = digitos.length >= 3 && digitos.length < 9 && digitos.length === arete.replace(/[\s.\-–]/g, '').length;
  const parecidos = parcial ? (await tx.query<AnimalBuscado>(
    `select id, arete, estado, fecha_ingreso, peso_ingreso_kg, tipo from animales
      where empresa_id = $1 and estado = 'en_finca' and regexp_replace(arete, '\\D', '', 'g') like '%' || $2
      order by arete`,
    [empresaId, digitos])).rows : [];
  // Con los últimos dígitos, otro animal en finca puede terminar igual que el que coincide exacto: no se escoge a ciegas.
  const otros = parecidos.filter((p) => p.id !== exacto?.id);
  if (exacto && (!otros.length || !parcial)) return exacto;
  if (exacto && exacto.estado === 'en_finca') {
    throw new ErrorFinca(`${digitos} puede ser ${[exacto, ...otros].slice(0, 6).map((p) => p.arete).join(' o ')}. Diga el arete completo.`);
  }
  if (exacto) {
    // El que coincide exacto ya no está (vendido o muerto) y en finca hay otro que termina igual.
    throw new ErrorFinca(`${digitos} puede ser ${exacto.arete} (ya no está en finca) o ${otros.slice(0, 5).map((p) => p.arete).join(', ')} (en finca). Diga el arete completo.`);
  }
  if (parecidos.length === 1) return parecidos[0];
  if (parecidos.length > 1) {
    throw new ErrorFinca(`Hay ${parecidos.length} animales que terminan en ${digitos}: ${parecidos.slice(0, 6).map((p) => p.arete).join(', ')}. Diga el arete completo.`);
  }
  throw new ErrorFinca(`No encontré el animal ${dicho.trim()}.`);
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
