import { comoUsuario } from '../db/sesion.js';
import { ErrorAcceso } from '../errores.js';
import type { Canal, Db, Identidad, Rol } from '../tipos.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Quién es el usuario en esa finca. ErrorAcceso si no es miembro. */
export async function resolverIdentidad(db: Db, usuarioId: string, empresaId: string, canal: Canal): Promise<Identidad> {
  if (!UUID.test(empresaId) || !UUID.test(usuarioId)) throw new ErrorAcceso('No tiene acceso a esa finca.');
  const rol = await comoUsuario(db, { usuarioId, canal }, async (tx) =>
    (await tx.query<{ rol: Rol | null }>(`select mi_rol($1) as rol`, [empresaId])).rows[0]?.rol ?? null);
  if (!rol) throw new ErrorAcceso('No tiene acceso a esa finca.');
  return { usuarioId, empresaId, rol, canal };
}
