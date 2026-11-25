import { redondear2 } from './numeros.js';

/**
 * Planilla y liquidación de Costa Rica. Funciones puras: las tasas y tablas legales llegan como datos (tablas con
 * vigencia en la base), nunca escritas aquí. Todo resultado es un estimado: revisar con el contador o el MTSS.
 */

export interface Tasas {
  patronal: number;
  obrero: number;
  ins: number;
}

export interface LineaPlanillaEntrada {
  salario: number;
  tipoSalario: 'diario' | 'mensual';
  dias: number;
  horasExtra: number;
  feriados: number;
  otrosIngresos: number;
  rebajos: number;
  ccss: boolean;
  ins: boolean;
}

export interface LineaPlanilla {
  salarioDiario: number;
  valorHora: number;
  ordinario: number;
  extras: number;
  feriados: number;
  bruto: number;
  rebajoCcss: number;
  neto: number;
  patronalCcss: number;
  ins: number;
}

/** Salario de un día: el mensual entre 30. */
export function salarioDiario(salario: number, tipo: 'diario' | 'mensual'): number {
  return tipo === 'mensual' ? redondear2(salario / 30) : redondear2(salario);
}

/**
 * Una línea de planilla con los totales del periodo: días × salario diario, horas extra a 1,5 (hora = diario / 8),
 * feriados trabajados al doble (se suma un día más por cada uno), rebajo obrero de la CCSS y cargas patronales e INS.
 */
export function lineaPlanilla(e: LineaPlanillaEntrada, t: Tasas): LineaPlanilla {
  const diario = salarioDiario(e.salario, e.tipoSalario);
  const valorHora = redondear2(diario / 8);
  const ordinario = redondear2(diario * e.dias);
  const extras = redondear2(valorHora * 1.5 * e.horasExtra);
  const feriados = redondear2(diario * e.feriados);
  const bruto = redondear2(ordinario + extras + feriados + e.otrosIngresos);
  const rebajoCcss = e.ccss ? redondear2(bruto * t.obrero) : 0;
  return {
    salarioDiario: diario, valorHora, ordinario, extras, feriados, bruto, rebajoCcss,
    neto: redondear2(bruto - rebajoCcss - e.rebajos),
    patronalCcss: e.ccss ? redondear2(bruto * t.patronal) : 0,
    ins: e.ins ? redondear2(bruto * t.ins) : 0,
  };
}

/** La fila vigente en una fecha: la de mayor `vigenteDesde` que ya empezó. */
export function vigente<T extends { vigenteDesde: string }>(tabla: T[], fecha: string): T | null {
  return tabla.filter((f) => f.vigenteDesde <= fecha).sort((a, b) => b.vigenteDesde.localeCompare(a.vigenteDesde))[0] ?? null;
}

/** Meses completos entre dos fechas AAAA-MM-DD. */
export function mesesEntre(desde: string, hasta: string): number {
  const [ya, ma, da] = desde.split('-').map(Number);
  const [yb, mb, db] = hasta.split('-').map(Number);
  const meses = (yb - ya) * 12 + (mb - ma) - (db < da ? 1 : 0);
  return Math.max(0, meses);
}

export type Motivo = 'despido_responsabilidad' | 'despido_justificado' | 'renuncia';

export interface EntradaLiquidacion {
  ingreso: string;
  salida: string;
  motivo: Motivo;
  /** Lo devengado en las planillas aprobadas de los 6 meses antes de la salida y los días que cubren (prorrateado en los bordes). */
  ventana6Meses: { bruto: number; dias: number };
  salarioActualDiario: number;
  devengadoDesdeDiciembre: number;
  diasVacacionesTomadas: number;
  /** Si se sabe el saldo real (por ejemplo, de antes del sistema), reemplaza el cálculo de vacaciones. */
  diasVacacionesPendientes?: number;
  salarioPendiente: number;
}

export interface Liquidacion {
  mesesTrabajados: number;
  anios: number;
  salarioDiarioPromedio: number;
  salarioPendiente: number;
  vacaciones: { dias: number; monto: number };
  aguinaldo: number;
  preaviso: { dias: number; monto: number };
  cesantia: { dias: number; monto: number };
  total: number;
}

const TOPE_ANIOS = 8;

/**
 * Liquidación estimada (Código de Trabajo): salario pendiente, vacaciones (1 día por mes trabajado menos las tomadas),
 * aguinaldo proporcional (1/12 de lo devengado desde el 1 de diciembre) y, solo en despido con responsabilidad patronal,
 * preaviso (art. 28) y cesantía (art. 29, tope de 8 años). Salario diario: lo devengado en los últimos 6 meses entre los días que cubre.
 */
export function liquidacion(
  e: EntradaLiquidacion,
  tablas: { preaviso: { desdeMeses: number; dias: number }[]; cesantia: { anios: number; dias: number }[] },
): Liquidacion {
  const meses = mesesEntre(e.ingreso, e.salida);
  const anios = Math.floor(meses / 12);
  const v = e.ventana6Meses;
  const promedio = v.dias > 0 ? redondear2(v.bruto / v.dias) : e.salarioActualDiario;
  const monto = (dias: number) => ({ dias, monto: redondear2(dias * promedio) });

  const diasVacaciones = e.diasVacacionesPendientes ?? Math.max(0, meses - e.diasVacacionesTomadas);
  let diasPreaviso = 0;
  let diasCesantia = 0;
  if (e.motivo === 'despido_responsabilidad' && meses >= 3) {
    diasPreaviso = tablas.preaviso.filter((p) => p.desdeMeses <= meses).sort((a, b) => b.desdeMeses - a.desdeMeses)[0]?.dias ?? 0;
    const porAnios = (a: number) => tablas.cesantia.filter((c) => c.anios <= a).sort((x, y) => y.anios - x.anios)[0]?.dias ?? 0;
    if (meses < 6) diasCesantia = porAnios(0);
    else if (meses < 12) diasCesantia = porAnios(0.5);
    else {
      // Art. 29: los días por año dependen de toda la antigüedad; el tope de 8 años es sobre cuántos años se pagan.
      const completos = Math.min(anios, TOPE_ANIOS);
      const diasPorAnio = porAnios(anios);
      const fraccion = anios < TOPE_ANIOS ? (meses % 12) / 12 : 0;
      diasCesantia = redondear2(diasPorAnio * (completos + fraccion));
    }
  }
  const vacaciones = monto(diasVacaciones);
  const preaviso = monto(diasPreaviso);
  const cesantia = monto(diasCesantia);
  const aguinaldo = redondear2(e.devengadoDesdeDiciembre / 12);
  return {
    mesesTrabajados: meses, anios, salarioDiarioPromedio: promedio, salarioPendiente: redondear2(e.salarioPendiente),
    vacaciones, aguinaldo, preaviso, cesantia,
    total: redondear2(e.salarioPendiente + vacaciones.monto + aguinaldo + preaviso.monto + cesantia.monto),
  };
}

export const ESTIMADO = 'Estimado: revisar con el contador o el MTSS.';
