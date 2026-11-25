import type { Tasas } from '../calculos/planilla.js';
import type { Tx } from '../tipos.js';

/** CCSS vigente en la fecha (la fecha de pago de la planilla) y la tasa INS de la finca (0 si no tiene). */
export async function tasasVigentes(tx: Tx, empresaId: string, fecha: string): Promise<Tasas> {
  const ccss = (await tx.query<{ patronal: number; obrero: number }>(
    `select patronal::float8 as patronal, obrero::float8 as obrero from tasas_ccss where vigente_desde <= $1 order by vigente_desde desc limit 1`,
    [fecha])).rows[0];
  const ins = (await tx.query<{ ins: number | null }>(`select ins_tasa::float8 as ins from empresas where id = $1`, [empresaId])).rows[0]?.ins ?? 0;
  if (!ccss) throw new Error(`No hay tasas de la CCSS vigentes el ${fecha}.`);
  return { ...ccss, ins };
}

export async function minimoVigente(tx: Tx, categoria: string, fecha: string): Promise<number | null> {
  return (await tx.query<{ m: number }>(
    `select mensual::float8 as m from salarios_minimos where categoria = $1 and vigente_desde <= $2 order by vigente_desde desc limit 1`,
    [categoria, fecha])).rows[0]?.m ?? null;
}

/** Las tablas de preaviso y cesantía vigentes en la fecha de salida. */
export async function tablasLiquidacion(tx: Tx, fecha: string): Promise<{ preaviso: { desdeMeses: number; dias: number }[]; cesantia: { anios: number; dias: number }[] }> {
  const preaviso = (await tx.query<{ desdeMeses: number; dias: number }>(
    `select desde_meses as "desdeMeses", dias from tabla_preaviso
      where vigente_desde = (select max(vigente_desde) from tabla_preaviso where vigente_desde <= $1) order by desde_meses`, [fecha])).rows;
  const cesantia = (await tx.query<{ anios: number; dias: number }>(
    `select anios::float8 as anios, dias::float8 as dias from tabla_cesantia
      where vigente_desde = (select max(vigente_desde) from tabla_cesantia where vigente_desde <= $1) order by anios`, [fecha])).rows;
  return { preaviso, cesantia };
}
