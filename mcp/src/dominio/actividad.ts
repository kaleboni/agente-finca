import { actividadPorPersona, type ActividadPersona, type FilaActividad, type PersonaFinca } from '../calculos/actividad.js';
import type { Tx } from '../tipos.js';

/**
 * Las acciones de las personas entre dos fechas de Costa Rica (ambas incluidas), agrupadas por transacción.
 * Lo que hizo el sistema solo (sin persona) no cuenta. Bajo RLS, la auditoría solo la lee el dueño.
 */
export async function filasDeActividad(tx: Tx, empresaId: string, desde: string, hasta: string): Promise<FilaActividad[]> {
  return (await tx.query<FilaActividad>(
    `select a.usuario_id as "usuarioId", a.en::text as en, to_char(a.en at time zone 'America/Costa_Rica', 'YYYY-MM-DD') as dia,
            a.tabla, a.accion, count(*)::int as filas
       from auditoria a
      where a.empresa_id = $1 and a.usuario_id is not null
        and a.en >= ($2::date)::timestamp at time zone 'America/Costa_Rica'
        and a.en < ($3::date + 1)::timestamp at time zone 'America/Costa_Rica'
      group by a.usuario_id, a.en, a.tabla, a.accion`,
    [empresaId, desde, hasta])).rows;
}

/**
 * Los miembros de la finca y las otras personas que aparecen (ex miembros), con su correo.
 * auth.users no es visible para los usuarios: llamar como el sistema (en una herramienta, dentro de comoSistema).
 */
export async function personasDeLaFinca(tx: Tx, empresaId: string, otros: string[]): Promise<PersonaFinca[]> {
  return (await tx.query<PersonaFinca>(
    `select x.id as "usuarioId", m.rol, coalesce(u.email, '') as email
       from (select usuario_id as id from miembros where empresa_id = $1 union select unnest($2::uuid[])) x
       left join miembros m on m.empresa_id = $1 and m.usuario_id = x.id
       left join auth.users u on u.id = x.id`,
    [empresaId, otros])).rows;
}

/** La actividad de la finca entre dos fechas. `personas` lee los correos (como el sistema). */
export async function actividadDeEmpresa(
  tx: Tx, empresaId: string, desde: string, hasta: string,
  personas: (ids: string[]) => Promise<PersonaFinca[]> = (ids) => personasDeLaFinca(tx, empresaId, ids),
): Promise<ActividadPersona[]> {
  const filas = await filasDeActividad(tx, empresaId, desde, hasta);
  return actividadPorPersona(filas, await personas([...new Set(filas.map((f) => f.usuarioId))]));
}
