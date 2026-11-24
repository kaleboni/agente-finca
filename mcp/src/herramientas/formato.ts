import { fechaCR } from '../calculos/numeros.js';

const fmtColones = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', minimumFractionDigits: 0, maximumFractionDigits: 0 });
const fmtKg = new Intl.NumberFormat('es-CR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtNum = new Intl.NumberFormat('es-CR', { maximumFractionDigits: 2 });

export const colones = (n: number): string => fmtColones.format(n);
export const kg = (n: number): string => `${fmtKg.format(n)} kg`;
export const numero = (n: number): string => fmtNum.format(n);
export const fecha = (iso: string): string => fechaCR(iso);

const celda = (v: string | number | null): string =>
  v === null || v === '' ? '—' : String(v).replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** Tabla markdown, una fila por registro (nunca tarjetas). */
export function tabla(columnas: string[], filas: (string | number | null)[][]): string {
  if (!filas.length) return '(sin registros)';
  return [
    `| ${columnas.join(' | ')} |`,
    `| ${columnas.map(() => '---').join(' | ')} |`,
    ...filas.map((f) => `| ${f.map(celda).join(' | ')} |`),
  ].join('\n');
}
