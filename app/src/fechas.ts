/** Las fechas como se dicen en la finca. Las de la base vienen como AAAA-MM-DD, sin hora: se leen al mediodía para no cambiar de día. */
const fechaDia = new Intl.DateTimeFormat('es-CR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fechaLarga = new Intl.DateTimeFormat('es-CR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const alMediodia = (iso: string) => new Date(`${iso}T12:00:00Z`);

export const esFecha = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

export const hoyCR = (): string => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });

/** "2026-12-19" → "hoy, sáb 19 dic" o "jue 17 dic": la fecha como se dice, no como se guarda. */
export function fechaLegible(iso: string): string {
  const dia = fechaDia.format(alMediodia(iso)).replace(/^(\S+?),/, '$1').replace(/\.$/, '');
  return iso === hoyCR() ? `hoy, ${dia}` : dia;
}

/** "3 de febrero": ese día más `dias`. */
export function diaLargo(iso: string, dias = 0): string {
  const d = alMediodia(iso);
  d.setUTCDate(d.getUTCDate() + dias);
  return fechaLarga.format(d);
}

/** "7:10 a. m.", en la hora de Costa Rica. */
export const horaCR = (iso: string): string => new Date(iso).toLocaleTimeString('es-CR', { timeZone: 'America/Costa_Rica', hour: 'numeric', minute: '2-digit' });

export const conMayuscula = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
