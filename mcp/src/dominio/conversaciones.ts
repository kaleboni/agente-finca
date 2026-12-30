import { numero } from '../herramientas/formato.js';
import { veDinero } from '../auth/permisos.js';
import { kilosDe } from '../calculos/tandas.js';
import type { Rol, Tx } from '../tipos.js';

/**
 * La memoria de las conversaciones. eve borra el texto de una conversación apenas se cierra (por inactividad, por un
 * error o porque la cuenta de IA se quedó sin saldo): por eso cada mensaje se copia aquí en el momento.
 * Las tablas no tienen permisos para los usuarios: todo lo de este archivo corre como el sistema y filtra SIEMPRE por
 * la persona y la finca que ya se comprobaron.
 */
export type RolMensaje = 'persona' | 'agente' | 'registro';
export interface MensajeGuardado { rol: RolMensaje; texto: string; en: string }
export interface ConversacionGuardada { id: string; titulo: string; actualizada: string; mensajes: number }
export interface Persona { empresaId: string; usuarioId: string }

/** La hora en ISO con T y Z: con el texto de Postgres («2026-12-29 01:45:30+00») el iPhone dice «Invalid Date». */
const iso = (columna: string) => `to_char(${columna} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

// Quién ve plata y quién ve planilla HOY (lo mismo que decide auth/identidad.ts), sobre la fila `yo` de miembros.
const VE_DINERO = `yo.rol in (${(['dueno', 'administrador', 'contador', 'peon'] as Rol[]).filter(veDinero).map((r) => `'${r}'`).join(', ')})`;
const VE_PLANILLA = `(yo.rol in ('dueno', 'contador') or (yo.rol = 'administrador' and yo.ve_planilla))`;
/**
 * Toda lectura pasa por aquí: `s` es sesiones_agente. Quien ya no está en la finca no ve nada, y a quien le bajaron el
 * puesto no se le muestra lo que habló cuando sí podía ver plata o planilla.
 */
export const CON_PUESTO = 'join miembros yo on yo.empresa_id = s.empresa_id and yo.usuario_id = s.usuario_id';
export const PUEDE_VER = `(not s.vio_dinero or ${VE_DINERO}) and (not s.vio_planilla or ${VE_PLANILLA})`;

const LARGO_MENSAJE = 20_000;
const MAXIMO_CADENA = 6;

/** Guarda un mensaje; la misma clave no se repite. Devuelve false si la conversación no está registrada. */
export async function guardarMensaje(tx: Tx, m: { sesionId: string; clave: string; rol: RolMensaje; texto: string }): Promise<boolean> {
  // Postgres no acepta el carácter nulo en un texto.
  const texto = m.texto.replaceAll('\u0000', '').trim().slice(0, LARGO_MENSAJE);
  if (!texto) return true;
  const existe = (await tx.query(`select 1 from sesiones_agente where sesion_id = $1`, [m.sesionId])).rows.length > 0;
  if (!existe) return false;
  await tx.query(
    `insert into conversacion_mensajes (sesion_id, clave, rol, texto) values ($1, $2, $3, $4) on conflict (sesion_id, clave) do nothing`,
    [m.sesionId, m.clave.slice(0, 300), m.rol, texto]);
  const titulo = m.rol === 'persona' ? texto.replace(/\s+/g, ' ').slice(0, 80) : null;
  const veia = (que: string) => `coalesce((select ${que} from miembros yo where yo.empresa_id = s.empresa_id and yo.usuario_id = s.usuario_id), true)`;
  await tx.query(
    `update sesiones_agente s set actualizada_en = now(), titulo = coalesce(titulo, $2),
            vio_dinero = s.vio_dinero or ${veia(VE_DINERO)}, vio_planilla = s.vio_planilla or ${veia(VE_PLANILLA)}
      where s.sesion_id = $1`, [m.sesionId, titulo]);
  return true;
}

/** Las conversaciones de esta persona en esta finca que tienen algo guardado, la más reciente primero. */
export async function conversacionesDe(tx: Tx, p: Persona, limite = 60): Promise<ConversacionGuardada[]> {
  return (await tx.query<ConversacionGuardada>(
    `select s.sesion_id as id, coalesce(s.titulo, 'Conversación') as titulo, ${iso('s.actualizada_en')} as actualizada, count(m.id)::int as mensajes
       from sesiones_agente s join conversacion_mensajes m on m.sesion_id = s.sesion_id ${CON_PUESTO}
      where s.usuario_id = $1 and s.empresa_id = $2 and ${PUEDE_VER}
      group by s.sesion_id order by s.actualizada_en desc limit $3`, [p.usuarioId, p.empresaId, limite])).rows;
}

/** ¿Esa conversación es de esta persona en esta finca, y la puede ver con el puesto que tiene hoy? */
export async function esSuya(tx: Tx, p: Persona, sesionId: string): Promise<boolean> {
  return (await tx.query(`select 1 from sesiones_agente s ${CON_PUESTO} where s.sesion_id = $1 and s.usuario_id = $2 and s.empresa_id = $3 and ${PUEDE_VER}`,
    [sesionId, p.usuarioId, p.empresaId])).rows.length > 0;
}

/** Los mensajes de una conversación y, antes, los de las que siguió; null si no es de esta persona. */
export async function mensajesDe(tx: Tx, p: Persona, sesionId: string): Promise<{ anteriores: MensajeGuardado[]; mensajes: MensajeGuardado[] } | null> {
  if (!(await esSuya(tx, p, sesionId))) return null;
  const cadena = (await tx.query<{ id: string; nivel: number }>(
    `with recursive c as (
       select sesion_id, continua_de, 0 as nivel from sesiones_agente where sesion_id = $1
       union all
       select s.sesion_id, s.continua_de, c.nivel + 1 from sesiones_agente s join c on s.sesion_id = c.continua_de ${CON_PUESTO}
        where s.usuario_id = $2 and s.empresa_id = $3 and c.nivel < $4 and ${PUEDE_VER})
     select sesion_id as id, nivel from c`, [sesionId, p.usuarioId, p.empresaId, MAXIMO_CADENA])).rows;
  const filas = (await tx.query<MensajeGuardado & { sesion: string }>(
    `select sesion_id as sesion, rol, texto, ${iso('creado_en')} as en from conversacion_mensajes where sesion_id = any($1) order by id desc limit 500`,
    [cadena.map((c) => c.id)])).rows.reverse();
  const limpio = ({ rol, texto, en }: MensajeGuardado) => ({ rol, texto, en });
  return { anteriores: filas.filter((f) => f.sesion !== sesionId).map(limpio), mensajes: filas.filter((f) => f.sesion === sesionId).map(limpio) };
}

/** Anota que `sesionId` siguió a `de`. Solo la primera vez, solo entre conversaciones de la misma persona y nunca en círculo. */
export async function anotarContinuacion(tx: Tx, p: Persona, sesionId: string, de: string): Promise<boolean> {
  if (sesionId === de || !(await esSuya(tx, p, sesionId)) || !(await esSuya(tx, p, de))) return false;
  await tx.query(
    `update sesiones_agente s set continua_de = $2 where s.sesion_id = $1 and s.continua_de is null
        and exists (select 1 from sesiones_agente v where v.sesion_id = $2 and v.creado_en <= s.creado_en)`, [sesionId, de]);
  return true;
}

const LARGO_CONTEXTO = 14_000;
const QUIEN: Record<RolMensaje, string> = { persona: 'La persona', agente: 'Usted', registro: 'Guardado en la finca' };

/** Lo último de una conversación que se cerró, para que el agente la siga. Lo más nuevo entra completo; lo viejo se corta. */
export function textoParaSeguir(mensajes: MensajeGuardado[]): string {
  const lineas: string[] = [];
  let largo = 0;
  for (const m of [...mensajes].reverse()) {
    const linea = `${QUIEN[m.rol]}: ${m.texto.length > 2500 ? `${m.texto.slice(0, 2500)}…` : m.texto}`;
    if (largo + linea.length > LARGO_CONTEXTO) break;
    lineas.unshift(linea);
    largo += linea.length;
  }
  return lineas.join('\n\n');
}

const dia = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const corto = (t: string, n: number) => { const x = t.replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n)}…` : x; };

/**
 * Lo último de la finca que el agente tiene presente al empezar cualquier conversación: la dieta, la última tanda y la
 * bitácora. Corre con los permisos de la persona (el peón y el contador no ven la bitácora).
 */
export async function loUltimo(tx: Tx, empresaId: string, hoy: string): Promise<string[]> {
  const lineas: string[] = [];
  const receta = (await tx.query<{ id: string; desde: string }>(
    `select id, vigente_desde as desde from recetas where empresa_id = $1 and vigente_desde <= $2 order by vigente_desde desc limit 1`, [empresaId, hoy])).rows[0];
  if (receta) {
    const l = (await tx.query<{ insumo: string; unidad: string; cantidad: number }>(
      `select i.nombre as insumo, i.unidad, rl.cantidad_diaria as cantidad from receta_lineas rl join insumos i on i.id = rl.insumo_id
        where rl.empresa_id = $1 and rl.receta_id = $2 order by rl.cantidad_diaria desc`, [empresaId, receta.id])).rows;
    lineas.push(`Dieta del mixer vigente desde el ${dia(receta.desde)}: ${numero(kilosDe(l))} kg por día (${l.map((x) => `${x.insumo} ${numero(x.cantidad)} ${x.unidad}`).join(', ')}).`);
  }
  const tanda = (await tx.query<{ fecha: string; dias: number; cabezas: number | null }>(
    `select fecha, dias, cabezas from tandas where empresa_id = $1 order by fecha desc, creado_en desc limit 1`, [empresaId])).rows[0];
  if (tanda) lineas.push(`Última tanda del mixer: ${dia(tanda.fecha)}, para ${tanda.dias} días${tanda.cabezas ? ` y ${tanda.cabezas} animales` : ''}.`);
  const notas = (await tx.query<{ fecha: string; texto: string }>(
    `select fecha, texto from notas where empresa_id = $1 order by creado_en desc limit 6`, [empresaId])).rows;
  if (notas.length) lineas.push(`Bitácora, lo más nuevo primero: ${notas.map((n) => `${dia(n.fecha)}, «${corto(n.texto, 260)}»`).join(' · ')}`);
  return lineas;
}

/** Los títulos de las últimas conversaciones de esta persona: con eso el agente sabe qué buscar. */
export async function temasRecientes(tx: Tx, p: Persona): Promise<string | null> {
  const l = (await conversacionesDe(tx, p, 6)).map((c) => `${dia(new Date(new Date(c.actualizada).getTime() - 6 * 3_600_000).toISOString())}, «${corto(c.titulo, 80)}»`);
  return l.length ? `Conversaciones anteriores con esta persona: ${l.join(' · ')}` : null;
}
