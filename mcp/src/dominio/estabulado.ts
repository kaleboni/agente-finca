import { repartir } from '../calculos/dinero.js';
import { ubicacionActual } from '../calculos/ganado.js';
import { costoMezcla, costoPromedio, type CostoMezcla } from '../calculos/insumos.js';
import { comoSistema } from '../db/sesion.js';
import type { Identidad, Tx } from '../tipos.js';
import { cargarMovimientos } from './cargar.js';
import { redondear2 } from '../calculos/numeros.js';
import { tandasDelDia, type TandaDias } from '../calculos/tandas.js';

const DIA_MS = 86_400_000;
const siguiente = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + DIA_MS).toISOString().slice(0, 10);

export interface DiaAplicado {
  fecha: string;
  cabezas: number;
  costo: CostoMezcla;
}

interface Receta {
  id: string;
  vigente_desde: string;
}

/** Lo que hace falta para armar la mezcla de cualquier día: recetas, animales en el estabulado y costos de insumos. */
async function prepararDatos(tx: Tx, empresaId: string) {
  const recetas = (await tx.query<Receta>(
    `select id, vigente_desde from recetas where empresa_id = $1 order by vigente_desde`, [empresaId])).rows;
  const lineas = (await tx.query<{ receta_id: string; insumo_id: string; nombre: string; cantidad_diaria: number }>(
    `select rl.receta_id, rl.insumo_id, i.nombre, rl.cantidad_diaria from receta_lineas rl join insumos i on i.id = rl.insumo_id
      where rl.empresa_id = $1`, [empresaId])).rows;
  const zonas = new Set((await tx.query<{ id: string }>(
    `select id from zonas where empresa_id = $1 and tipo = 'estabulado'`, [empresaId])).rows.map((z) => z.id));
  const movs = await cargarMovimientos(tx, empresaId);
  // Un animal marcado vendido o muerto sin movimiento de salida no cuenta nunca (dato incompleto).
  const conSalida = new Set(movs.filter((m) => m.motivo === 'venta' || m.motivo === 'muerte').map((m) => m.animalId));
  const fueraSinSalida = new Set((await tx.query<{ id: string }>(
    `select id from animales where empresa_id = $1 and estado <> 'en_finca'`, [empresaId])).rows
    .map((a) => a.id).filter((id) => !conSalida.has(id)));
  // Lo que se mezcló por tanda: ya salió de bodega el día que se hizo; aquí solo se reparte su costo entre los días.
  const tandas = (await tx.query<TandaDias & { id: string }>(
    `select id, fecha, dias from tandas where empresa_id = $1 order by fecha`, [empresaId])).rows;
  const lineasTanda = tandas.length ? (await tx.query<{ tanda_id: string; insumo_id: string; nombre: string; cantidad: number }>(
    `select m.tanda_id, m.insumo_id, i.nombre, m.cantidad from insumo_movimientos m join insumos i on i.id = m.insumo_id
      where m.empresa_id = $1 and m.tanda_id is not null`, [empresaId])).rows : [];
  const compras = (await tx.query<{ insumo_id: string; fecha: string; cantidad: number; costo_unitario: number }>(
    `select m.insumo_id, m.fecha, m.cantidad, c.costo_unitario from insumo_compras c join insumo_movimientos m on m.id = c.movimiento_id
      where c.empresa_id = $1`, [empresaId])).rows;
  return {
    recetas,
    nombres: new Map([...lineas, ...lineasTanda].map((l) => [l.insumo_id, l.nombre])),
    /** El primer día con algo que darles: la primera receta o la primera tanda. */
    inicio: [recetas[0]?.vigente_desde, tandas[0]?.fecha].filter((f): f is string => Boolean(f)).sort()[0] ?? null,
    /** Lo que se comió ese día de una tanda (ya descontada de bodega); null si ese día no había tanda. */
    tandaDe: (dia: string) => {
      const t = tandasDelDia(tandas, dia);
      if (!t) return null;
      const ids = new Set(t.tandas.map((x) => x.id));
      return { fecha: t.tandas[0].fecha, lineas: lineasTanda.filter((l) => ids.has(l.tanda_id))
        .map((l) => ({ insumo_id: l.insumo_id, cantidad_diaria: l.cantidad / t.dias })) };
    },
    zonaUnica: zonas.size === 1 ? [...zonas][0] : null,
    recetaDe: (dia: string) => [...recetas].reverse().find((r) => r.vigente_desde <= dia) ?? null,
    lineasDe: (recetaId: string) => lineas.filter((l) => l.receta_id === recetaId),
    animalesEn: (dia: string) => [...ubicacionActual(movs, dia)]
      .filter(([animal, zona]) => zona !== null && zonas.has(zona) && !fueraSinSalida.has(animal))
      .map(([animal]) => animal),
    /** Costo unitario promedio de lo comprado hasta ese día (null si nada tiene costo). */
    costoHasta: (insumoId: string, dia: string) => costoPromedio(compras.filter((c) => c.insumo_id === insumoId && c.fecha <= dia)
      .map((c) => ({ cantidad: c.cantidad, costoUnitario: c.costo_unitario }))),
  };
}

type Datos = Awaited<ReturnType<typeof prepararDatos>>;

/** Cuántos animales hay en el estabulado ese día (los mismos que cuenta la mezcla del mixer). */
export async function cabezasEnEstabulado(tx: Tx, empresaId: string, dia: string): Promise<number> {
  return (await prepararDatos(tx, empresaId)).animalesEn(dia).length;
}

/**
 * Arma la mezcla de un día (salidas de bodega y costo de alimento de cada animal). Un día sin animales queda anotado
 * con 0 cabezas y sin gasto, para saber que ya se revisó (si luego se anota un animal con fecha atrasada, se rehace).
 * Un día que se dio de una tanda no vuelve a sacar nada de bodega: solo se le carga su parte del costo a cada animal.
 */
async function construirDia(tx: Tx, empresaId: string, d: Datos, dia: string): Promise<DiaAplicado | null> {
  const receta = d.recetaDe(dia);
  const tanda = d.tandaDe(dia);
  if (!receta && !tanda) return null;
  const animales = d.animalesEn(dia);
  if (!animales.length) {
    await tx.query(`insert into mezclas (empresa_id, fecha, receta_id, cabezas) values ($1, $2, $3, 0)`, [empresaId, dia, receta?.id ?? null]);
    return null;
  }
  const lineas = tanda ? tanda.lineas : d.lineasDe(receta!.id);
  const costo = costoMezcla(lineas.map((l) => ({ insumoId: l.insumo_id, cantidad: l.cantidad_diaria })),
    new Map(lineas.map((l) => [l.insumo_id, d.costoHasta(l.insumo_id, tanda?.fecha ?? dia)])));
  const sinCosto = costo.sinCosto.map((id) => d.nombres.get(id) ?? id);
  const mezclaId = (await tx.query<{ id: string }>(
    `insert into mezclas (empresa_id, fecha, receta_id, cabezas, sin_costo) values ($1, $2, $3, $4, $5) returning id`,
    [empresaId, dia, receta?.id ?? null, animales.length, sinCosto])).rows[0].id;
  if (lineas.length && !tanda) {
    await tx.query(
      `insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad, zona_id, mezcla_id)
       select $1, insumo, $2, 'salida', cantidad, $3, $4 from unnest($5::uuid[], $6::numeric[]) as l(insumo, cantidad)`,
      [empresaId, dia, d.zonaUnica, mezclaId, lineas.map((l) => l.insumo_id), lineas.map((l) => l.cantidad_diaria)]);
  }
  const parte = repartir(costo.total, animales.length);
  if (parte > 0) {
    await tx.query(
      `insert into costos_animal (empresa_id, animal_id, fecha, concepto, monto, mezcla_id)
       select $1, animal, $2, 'alimento_estabulado', $3, $4 from unnest($5::uuid[]) as a(animal)`,
      [empresaId, dia, parte, mezclaId, animales]);
  }
  return { fecha: dia, cabezas: animales.length, costo: { ...costo, sinCosto } };
}

async function mezclasExistentes(tx: Tx, empresaId: string) {
  return new Map((await tx.query<{ id: string; fecha: string; anulada: boolean }>(
    `select id, fecha, anulada from mezclas where empresa_id = $1`, [empresaId])).rows.map((m) => [m.fecha, m]));
}

/** Borra la mezcla de un día con sus salidas y costos (las llaves en cascada se encargan). */
async function borrarDia(tx: Tx, empresaId: string, mezclaId: string): Promise<void> {
  await tx.query(`delete from mezclas where empresa_id = $1 and id = $2`, [empresaId, mezclaId]);
}

/**
 * Aplica la receta del mixer a cada día pendiente hasta `hasta`: desde el día siguiente a la última mezcla
 * (o desde la primera receta). Cada día crea la mezcla, una salida por insumo y el costo de alimento de cada animal.
 * Un día sin animales en el estabulado no gasta nada. Correrlo dos veces no duplica.
 */
export async function aplicarRecetasPendientes(tx: Tx, empresaId: string, hasta: string): Promise<DiaAplicado[]> {
  const d = await prepararDatos(tx, empresaId);
  if (!d.inicio) return [];
  const existentes = await mezclasExistentes(tx, empresaId);
  const ultima = [...existentes.keys()].sort().pop() ?? null;
  const aplicadas: DiaAplicado[] = [];
  let dia = ultima && ultima >= d.inicio ? siguiente(ultima) : d.inicio;
  for (; dia <= hasta; dia = siguiente(dia)) {
    if (existentes.has(dia)) continue;
    const hecho = await construirDia(tx, empresaId, d, dia);
    if (hecho) aplicadas.push(hecho);
  }
  return aplicadas;
}

/**
 * Rehace las mezclas ya aplicadas desde `desde` (null = desde la primera receta) hasta la última:
 * cabezas, salidas y costo de cada animal vuelven a salir de los datos de hoy (ventas, muertes, traslados,
 * recetas o facturas anotadas con fecha atrasada). Los días anulados se respetan. Devuelve cuántos días se revisaron.
 */
export async function recalcularMezclas(tx: Tx, empresaId: string, desde: string | null): Promise<number> {
  const existentes = await mezclasExistentes(tx, empresaId);
  const ultima = [...existentes.keys()].sort().pop() ?? null;
  if (!ultima) return 0;
  const d = await prepararDatos(tx, empresaId);
  if (!d.inicio) return 0;
  let dia = desde && desde > d.inicio ? desde : d.inicio;
  let revisados = 0;
  for (; dia <= ultima; dia = siguiente(dia)) {
    const m = existentes.get(dia);
    if (m?.anulada) continue;
    if (m) await borrarDia(tx, empresaId, m.id);
    await construirDia(tx, empresaId, d, dia);
    revisados++;
  }
  return revisados;
}

/**
 * Anula la mezcla de un día: devuelve los insumos y quita el costo de alimento de ese día.
 * El día queda marcado como anulado para que no se vuelva a aplicar. Devuelve false si no había mezcla.
 */
export async function anularMezcla(tx: Tx, quien: Identidad, fecha: string): Promise<boolean> {
  const empresaId = quien.empresaId;
  const m = (await tx.query<{ id: string; anulada: boolean }>(
    `select id, anulada from mezclas where empresa_id = $1 and fecha = $2`, [empresaId, fecha])).rows[0];
  if (!m || m.anulada) return false;
  await tx.query(`delete from insumo_movimientos where empresa_id = $1 and mezcla_id = $2`, [empresaId, m.id]);
  // El costo por animal solo lo toca el sistema; la anulación (abajo) queda a nombre de quien anula.
  await comoSistema(tx, quien, () => tx.query(`delete from costos_animal where empresa_id = $1 and mezcla_id = $2`, [empresaId, m.id]));
  await tx.query(`update mezclas set anulada = true, cabezas = 0, sin_costo = '{}' where id = $1`, [m.id]);
  return true;
}

/**
 * Si algo anotado con fecha `fecha` (null = desde el principio) cae en días ya aplicados, rehace esas mezclas.
 * Corre como el sistema porque quien anota (por ejemplo, el peón) no puede tocar costos; se limita a su finca.
 * Devuelve los días revisados.
 */
export async function recalcularSiHaceFalta(tx: Tx, quien: Identidad, fecha: string | null): Promise<number> {
  const ultima = (await tx.query<{ f: string | null }>(`select max(fecha) as f from mezclas where empresa_id = $1`, [quien.empresaId])).rows[0].f;
  if (!ultima || (fecha !== null && fecha > ultima)) return 0;
  return comoSistema(tx, quien, () => recalcularMezclas(tx, quien.empresaId, fecha));
}

/** Frase para el usuario cuando se recalculó; vacía si no. */
export function notaRecalculo(dias: number, desde: string | null): string {
  if (!dias) return '';
  const fecha = desde ? ` desde el ${desde.slice(8, 10)}/${desde.slice(5, 7)}/${desde.slice(0, 4)}` : '';
  return `\nRecalculé el estabulado${fecha} (${dias} ${dias === 1 ? 'día' : 'días'}).`;
}

/** Lo que costó alimentar una cabeza por día en el estabulado los últimos 7 días (hoy incluido); null si no hubo mezclas con animales. */
export async function costoCabezaDiaEstabulado(tx: Tx, empresaId: string, hoy: string): Promise<number | null> {
  const desde = new Date(Date.parse(`${hoy}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
  const c = (await tx.query<{ total: number; cabezas: number }>(
    `select coalesce((select sum(c.monto) from costos_animal c join mezclas m on m.id = c.mezcla_id
                       where m.empresa_id = $1 and m.fecha between $2 and $3), 0) as total,
            coalesce((select sum(cabezas) from mezclas where empresa_id = $1 and not anulada and fecha between $2 and $3), 0) as cabezas`,
    [empresaId, desde, hoy])).rows[0];
  return Number(c.cabezas) > 0 ? redondear2(Number(c.total) / Number(c.cabezas)) : null;
}
