import { redondear2 } from './numeros.js';

/** Lo que lleva la dieta por día (para todo el lote) o una tanda entera, según el caso. */
export interface LineaMezcla {
  insumo: string;
  unidad: string;
  cantidad: number;
}

/** Los kilos que suma una mezcla: una paca, un saco o un litro no tienen peso anotado y no se suman. */
export function kilosDe(lineas: Pick<LineaMezcla, 'unidad' | 'cantidad'>[]): number {
  return redondear2(lineas.filter((l) => l.unidad === 'kg').reduce((s, l) => s + l.cantidad, 0));
}

/** Todo por el mismo factor, para no cambiar la proporción de la dieta. */
export function escalar<T extends LineaMezcla>(lineas: T[], factor: number): T[] {
  return lineas.map((l) => ({ ...l, cantidad: redondear2(l.cantidad * factor) }));
}

export interface CuentaTanda {
  lineas: LineaMezcla[];
  /** Kilos que se comen por día y en todos los días. */
  kgPorDia: number;
  kgNecesarios: number;
  /** Lo que se hace ahora: lo necesario menos la mezcla que ya había. */
  kgAMezclar: number;
}

/**
 * Cuánto de cada insumo lleva una tanda para `dias` días con la dieta `porDia`. Si se da otra cantidad por día
 * (`kgPorDia`, por ejemplo cabezas × kilos por cabeza) se respeta la proporción de la dieta. La mezcla ya hecha
 * que sobró (`sobranteKg`) se usa primero y se descuenta en la misma proporción.
 */
export function cuentaDeTanda(porDia: LineaMezcla[], o: { dias: number; kgPorDia?: number; sobranteKg?: number }): CuentaTanda {
  const kgDieta = kilosDe(porDia);
  const kgPorDia = o.kgPorDia ?? kgDieta;
  const kgNecesarios = redondear2(kgPorDia * o.dias);
  const kgAMezclar = Math.max(0, redondear2(kgNecesarios - (o.sobranteKg ?? 0)));
  // Sin nada en kilos (solo pacas o sacos) no hay con qué comparar: van los días de la dieta tal cual.
  const factor = kgDieta > 0 ? kgAMezclar / kgDieta : o.dias;
  return { lineas: escalar(porDia, factor), kgPorDia, kgNecesarios, kgAMezclar };
}

/** De 91 a 100,1 kg: +10. null si no hay contra qué comparar. */
export function porcentajeEntre(antes: number, despues: number): number | null {
  return antes > 0 ? Math.round(((despues - antes) / antes) * 1000) / 10 : null;
}

/** Cuántos días, después de hoy, ya tienen la comida hecha. Una tanda del 26 para 3 días, vista el 26: 2 (el 27 y el 28). */
export function diasYaMezclados(tandas: TandaDias[], hoy: string): number {
  const t = tandasDelDia(tandas, hoy);
  if (!t) return 0;
  return Math.round((Date.parse(mas(t.tandas[0].fecha, t.dias)) - Date.parse(hoy)) / DIA_MS) - 1;
}

export interface TandaDias {
  fecha: string;
  dias: number;
}

const DIA_MS = 86_400_000;
const mas = (iso: string, dias: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + dias * DIA_MS).toISOString().slice(0, 10);

/**
 * Qué tandas se estaban comiendo ese día, y entre cuántos días se reparten. Si se hizo otra antes de terminar la
 * anterior, la anterior llegó hasta el día antes: así todo lo que se gastó se reparte una sola vez.
 */
export function tandasDelDia<T extends TandaDias>(tandas: T[], dia: string): { tandas: T[]; dias: number } | null {
  const fechas = [...new Set(tandas.map((t) => t.fecha))].sort();
  const inicio = fechas.filter((f) => f <= dia).pop();
  if (!inicio) return null;
  const suyas = tandas.filter((t) => t.fecha === inicio);
  const fin = mas(inicio, Math.max(...suyas.map((t) => t.dias)));
  const proxima = fechas.find((f) => f > inicio);
  const termina = proxima && proxima < fin ? proxima : fin;
  if (dia >= termina) return null;
  return { tandas: suyas, dias: Math.round((Date.parse(termina) - Date.parse(inicio)) / DIA_MS) };
}
