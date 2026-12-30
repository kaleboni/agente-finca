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

const diaMes = new Intl.DateTimeFormat('es-CR', { day: 'numeric', month: 'short', timeZone: 'America/Costa_Rica' });
const mesLargo = new Intl.DateTimeFormat('es-CR', { month: 'long', timeZone: 'America/Costa_Rica' });
const anio = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' }).slice(0, 4);
/** Una fecha con hora (creada, actualizada); si viene sin hora, se lee al mediodía. */
const deIso = (iso: string) => (esFecha(iso) ? alMediodia(iso) : new Date(iso));

/** "29 dic", y con el año si no es este: "3 mar 2025". */
export function diaCorto(iso: string): string {
  const d = deIso(iso);
  const dia = diaMes.format(d).replace(/\./g, '');
  return anio(d) === anio(new Date()) ? dia : `${dia} ${anio(d)}`;
}

/** "Diciembre", y con el año si no es este: "Noviembre 2025". */
export function mesDe(iso: string): string {
  const d = deIso(iso);
  const mes = conMayuscula(mesLargo.format(d));
  return anio(d) === anio(new Date()) ? mes : `${mes} ${anio(d)}`;
}

/** Parte una lista ya ordenada en grupos seguidos con el mismo nombre («Diciembre», «Hoy»). */
export function agrupar<T>(lista: T[], nombre: (x: T) => string): { nombre: string; de: T[] }[] {
  const grupos: { nombre: string; de: T[] }[] = [];
  for (const x of lista) {
    const n = nombre(x);
    if (grupos.at(-1)?.nombre === n) grupos.at(-1)!.de.push(x);
    else grupos.push({ nombre: n, de: [x] });
  }
  return grupos;
}

export const diaCR = (iso: string): string => (esFecha(iso) ? iso : new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' }));
/** Cuántos días de calendario hace, en la hora de Costa Rica: 0 es hoy y 1 es ayer. */
export const diasDesde = (iso: string): number => Math.round((alMediodia(hoyCR()).getTime() - alMediodia(diaCR(iso)).getTime()) / 86_400_000);

/** Cuándo fue, con lo que hace falta: la hora si es de hoy, «Ayer», o el día. */
export function cuando(iso: string): string {
  const dias = diasDesde(iso);
  return dias <= 0 ? horaCR(iso) : dias === 1 ? 'Ayer' : diaCorto(iso);
}
