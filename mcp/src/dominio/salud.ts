import { estadoPlanes, type EstadoPlan, type PlanSanitario } from '../calculos/salud.js';
import type { Tx } from '../tipos.js';

export async function cargarPlanes(tx: Tx, empresaId: string, soloActivos = true): Promise<(PlanSanitario & { activo: boolean })[]> {
  return (await tx.query<{ id: string; nombre: string; producto: string; cada_dias: number; activo: boolean }>(
    `select id, nombre, producto, cada_dias, activo from plan_sanitario where empresa_id = $1 ${soloActivos ? 'and activo' : ''} order by nombre`,
    [empresaId])).rows.map((p) => ({ id: p.id, nombre: p.nombre, producto: p.producto, cadaDias: Number(p.cada_dias), activo: p.activo }));
}

/** Cómo va cada plan sanitario activo hoy, con los animales en finca. */
export async function estadoPlanesDeEmpresa(tx: Tx, empresaId: string, hoy: string): Promise<EstadoPlan[]> {
  const planes = await cargarPlanes(tx, empresaId);
  if (!planes.length) return [];
  const animales = (await tx.query<{ id: string; arete: string; fecha_ingreso: string }>(
    `select id, arete, fecha_ingreso from animales where empresa_id = $1 and estado = 'en_finca' and fecha_ingreso <= $2`, [empresaId, hoy])).rows
    .map((a) => ({ id: a.id, arete: a.arete, fechaIngreso: a.fecha_ingreso }));
  const tratamientos = (await tx.query<{ animal_id: string; fecha: string; producto: string }>(
    `select t.animal_id, t.fecha, t.producto from tratamientos t join animales a on a.id = t.animal_id
      where t.empresa_id = $1 and a.estado = 'en_finca'`, [empresaId])).rows
    .map((t) => ({ animalId: t.animal_id, fecha: t.fecha, producto: t.producto }));
  return estadoPlanes(planes, animales, tratamientos, hoy);
}

export interface HallazgoAbierto {
  id: string;
  fecha: string;
  tipo: string;
  detalle: string | null;
  arete: string | null;
  zona: string | null;
}

export async function hallazgosAbiertos(tx: Tx, empresaId: string): Promise<HallazgoAbierto[]> {
  return (await tx.query<HallazgoAbierto>(
    `select h.id, h.fecha, h.tipo, h.detalle, nullif(a.arete, '') as arete, z.nombre as zona
       from hallazgos h left join animales a on a.id = h.animal_id left join zonas z on z.id = h.zona_id
      where h.empresa_id = $1 and h.atendido_en is null and (h.animal_id is null or a.estado = 'en_finca')
      order by h.fecha, h.creado_en`, [empresaId])).rows;
}

/** Animales en finca que llevan más de `dias` sin pesarse (contando desde el ingreso si nunca se pesaron). */
export async function sinPesar(tx: Tx, empresaId: string, hoy: string, dias: number): Promise<number> {
  const f = (await tx.query<{ n: number }>(
    `select count(*)::int as n from animales a
      where a.empresa_id = $1 and a.estado = 'en_finca'
        and coalesce((select max(p.fecha) from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
                       where pl.empresa_id = a.empresa_id and pl.animal_id = a.id and p.fecha <= $2), a.fecha_ingreso) <= ($2::date - $3::int)`,
    [empresaId, hoy, dias])).rows[0];
  return Number(f.n);
}
