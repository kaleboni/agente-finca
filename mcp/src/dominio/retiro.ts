import { retiros, type RetiroAnimal, type TratamientoParaRetiro } from '../calculos/retiro.js';
import { normalizarTexto } from '../calculos/salud.js';
import { ErrorFinca } from '../errores.js';
import type { Rol, Tx } from '../tipos.js';

export interface Medicamento {
  id: string;
  nombre: string;
  clave: string;
  retiroDias: number;
}

/** El catálogo de medicamentos de la finca, por clave (nombre sin tildes ni mayúsculas). */
export async function cargarMedicamentos(tx: Tx, empresaId: string): Promise<Map<string, Medicamento>> {
  const filas = (await tx.query<{ id: string; nombre: string; clave: string; retiro_dias: number }>(
    `select id, nombre, clave, retiro_dias from medicamentos where empresa_id = $1 order by nombre`, [empresaId])).rows;
  return new Map(filas.map((f) => [f.clave, { id: f.id, nombre: f.nombre, clave: f.clave, retiroDias: f.retiro_dias }]));
}

/** Tratamientos de la finca (o de esos animales) con sus días de retiro tal como se anotaron. */
export async function tratamientosParaRetiro(tx: Tx, empresaId: string, animalIds?: string[]): Promise<TratamientoParaRetiro[]> {
  return (await tx.query<{ animal_id: string; fecha: string; producto: string; retiro_dias: number | null }>(
    `select animal_id, fecha, producto, retiro_dias from tratamientos
      where empresa_id = $1 and ($2::uuid[] is null or animal_id = any($2))`, [empresaId, animalIds ?? null])).rows
    .map((t) => ({ animalId: t.animal_id, fecha: t.fecha, producto: t.producto, retiroDias: t.retiro_dias }));
}

/** Estado de retiro en `fecha` de los animales de la finca (o de esos): solo vienen los que algo detiene. */
export async function retirosDeEmpresa(tx: Tx, empresaId: string, fecha: string, animalIds?: string[]): Promise<Map<string, RetiroAnimal>> {
  return retiros(await tratamientosParaRetiro(tx, empresaId, animalIds), fecha);
}

/**
 * Anota o corrige los días de retiro de un producto. Pasan a esos días los tratamientos de ese producto sin dato, los que
 * todavía tienen al animal en retiro hoy y los que con los días nuevos lo volverían a tener (si se anotaron 14 y la etiqueta
 * dice 35, el animal vuelve a quedar en retiro). Los que ni con los días nuevos lo tendrían quedan como estaban (historia).
 * Devuelve cuántos tratamientos cambiaron y los días de antes (null si el producto era nuevo).
 * Bajar los días adelanta el día en que se puede vender: como vender en retiro, eso solo lo hace el dueño (la base también lo frena).
 */
export async function guardarMedicamento(tx: Tx, empresaId: string, producto: string, retiroDias: number, hoy: string, rol: Rol):
  Promise<{ nombre: string; retiroDias: number; antes: number | null; actualizados: number }> {
  const nombre = producto.trim().replace(/\s+/g, ' ');
  const clave = normalizarTexto(nombre);
  const previo = (await tx.query<{ nombre: string; retiro_dias: number }>(
    `select nombre, retiro_dias from medicamentos where empresa_id = $1 and clave = $2`, [empresaId, clave])).rows[0];
  if (previo && retiroDias < previo.retiro_dias && rol !== 'dueno') {
    throw new ErrorFinca(`No se guardó nada: solo el dueño puede bajar los días de retiro de ${previo.nombre} (de ${previo.retiro_dias} a ${retiroDias}). `
      + 'Si la etiqueta dice menos días, que él lo corrija.');
  }
  if (!previo) {
    await tx.query(`insert into medicamentos (empresa_id, nombre, clave, retiro_dias) values ($1, $2, $3, $4)`, [empresaId, nombre, clave, retiroDias]);
  } else if (previo.retiro_dias !== retiroDias) {
    await tx.query(`update medicamentos set retiro_dias = $3 where empresa_id = $1 and clave = $2`, [empresaId, clave, retiroDias]);
  }
  const afectados = (await tx.query<{ id: string; producto: string; retiro_dias: number | null }>(
    `select id, producto, retiro_dias from tratamientos
      where empresa_id = $1 and (retiro_dias is null or libre_desde > $2 or fecha + $3::int > $2)`, [empresaId, hoy, retiroDias])).rows
    .filter((t) => normalizarTexto(t.producto) === clave && t.retiro_dias !== retiroDias)
    .map((t) => t.id);
  if (afectados.length) {
    await tx.query(`update tratamientos set retiro_dias = $3 where empresa_id = $1 and id = any($2)`, [empresaId, afectados, retiroDias]);
  }
  return { nombre: previo?.nombre ?? nombre, retiroDias, antes: previo?.retiro_dias ?? null, actualizados: afectados.length };
}

/**
 * Tras cambiar el producto de un tratamiento con `editar_registro`: toma los días de retiro del producto nuevo (o ninguno).
 * Si con eso el animal saldría antes de retiro, solo lo puede hacer el dueño.
 */
export async function retiroSegunCatalogo(tx: Tx, empresaId: string, tratamientoId: string, rol: Rol, hoy: string): Promise<void> {
  const t = (await tx.query<{ producto: string; retiro_dias: number | null; libre_desde: string | null }>(
    `select producto, retiro_dias, libre_desde from tratamientos where empresa_id = $1 and id = $2`, [empresaId, tratamientoId])).rows[0];
  if (!t) return;
  const nuevo = (await cargarMedicamentos(tx, empresaId)).get(normalizarTexto(t.producto))?.retiroDias ?? null;
  // Pasar a un producto sin dato (null) también cuenta: después bastaría ponerle 0 días a ese producto.
  const acorta = t.retiro_dias !== null && t.libre_desde! > hoy && (nuevo === null || nuevo < t.retiro_dias);
  if (acorta && rol !== 'dueno') {
    throw new ErrorFinca(`No se guardó el cambio: con ${t.producto} el animal saldría antes de retiro (${nuevo === null ? 'sin dato de retiro' : `${nuevo} días`} en vez de ${t.retiro_dias}). Eso solo lo puede cambiar el dueño.`);
  }
  await tx.query(`update tratamientos set retiro_dias = $3 where empresa_id = $1 and id = $2`, [empresaId, tratamientoId, nuevo]);
}
