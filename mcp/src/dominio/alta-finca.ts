import type { Region } from '../calculos/ganado.js';
import { ErrorFinca } from '../errores.js';
import type { Rol, Tx } from '../tipos.js';

export interface AltaFinca {
  nombre: string;
  region: Region;
  zonas: { nombre: string; tipo: string }[];
  /** Cuentas ya creadas (invitadas en Supabase) y su puesto en la finca. */
  miembros: { correo: string; rol: Rol }[];
}

/**
 * Crea una finca vacía (sin animales) con sus zonas y su gente, todo o nada. Corre como el sistema.
 * No crea otra si ya hay una con ese nombre, y pide al menos un dueño (si no, nadie podría administrarla).
 */
export async function crearFinca(tx: Tx, a: AltaFinca): Promise<string> {
  if (!a.miembros.some((m) => m.rol === 'dueno')) throw new ErrorFinca('Hace falta al menos un dueño.');
  const ya = (await tx.query<{ id: string }>(`select id from empresas where lower(trim(nombre)) = lower(trim($1))`, [a.nombre])).rows[0];
  if (ya) throw new ErrorFinca(`Ya existe una finca llamada ${a.nombre} (${ya.id}).`);

  const cuentas = new Map((await tx.query<{ id: string; email: string }>(
    `select id, lower(email) as email from auth.users where lower(email) = any($1)`,
    [a.miembros.map((m) => m.correo.trim().toLowerCase())])).rows.map((u) => [u.email, u.id]));
  const faltan = a.miembros.map((m) => m.correo.trim().toLowerCase()).filter((c) => !cuentas.has(c));
  if (faltan.length) {
    throw new ErrorFinca(`Estos correos no tienen cuenta todavía: ${faltan.join(', ')}. Invítelos en Supabase (Authentication → Users) y vuelva a correrlo.`);
  }

  const id = (await tx.query<{ id: string }>(`insert into empresas (nombre, region) values ($1, $2) returning id`, [a.nombre.trim(), a.region])).rows[0].id;
  for (const z of a.zonas) await tx.query(`insert into zonas (empresa_id, nombre, tipo) values ($1, $2, $3)`, [id, z.nombre, z.tipo]);
  for (const m of a.miembros) {
    await tx.query(`insert into miembros (empresa_id, usuario_id, rol) values ($1, $2, $3) on conflict (empresa_id, usuario_id) do update set rol = excluded.rol`,
      [id, cuentas.get(m.correo.trim().toLowerCase()), m.rol]);
  }
  return id;
}
