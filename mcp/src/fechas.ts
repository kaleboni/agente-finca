/** Fecha de hoy en Costa Rica (AAAA-MM-DD). */
export function hoyCR(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
export const esFecha = (s: string): boolean => FECHA.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
