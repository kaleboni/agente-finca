import type { Aviso } from './avisos.js';
import { puntoDentro, type Punto } from './geometria.js';
import { fechaCR } from './numeros.js';

/**
 * Índice verde (NDVI) de los potreros con imágenes Sentinel-2 L2A.
 * NDVI = (infrarrojo − rojo) / (infrarrojo + rojo): cerca de 0,8 es pasto tupido y verde; cerca de 0,2, suelo pelado o pasto seco.
 */

/** Clases de la capa de clasificación de escena (SCL) que trae cada imagen Sentinel-2 L2A. */
export const SCL = {
  sinDato: 0, defectuoso: 1, sombraTerreno: 2, sombraNube: 3, vegetacion: 4, sinVegetacion: 5,
  agua: 6, sinClasificar: 7, nubeMedia: 8, nubeAlta: 9, cirros: 10, nieve: 11,
} as const;

/**
 * Lo que se cuenta: vegetación y suelo sin vegetación (un potrero pelado también es dato: es pasto malo de verdad).
 * Lo demás se enmascara: nubes, cirros, sombras de nube o de cerro, agua, píxeles defectuosos o sin clasificar.
 */
const SE_CUENTA = new Set<number>([SCL.vegetacion, SCL.sinVegetacion]);

/** Con menos de la mitad del potrero a la vista, la lectura es "sin dato" (nube), no "pasto malo". */
export const PCT_VALIDO_MINIMO = 50;
/** Y con menos de 3 cuadros de 10 m vistos, tampoco alcanza para decir nada. */
export const VALIDOS_MINIMOS = 3;

/** Una ventana de una banda: valores por filas, y dónde queda en la proyección de la imagen (metros UTM). */
export interface Banda {
  valores: ArrayLike<number>;
  ancho: number;
  alto: number;
  /** Esquina de arriba a la izquierda. */
  x0: number;
  y0: number;
  /** Tamaño del cuadro: resY es negativo (las filas bajan). */
  resX: number;
  resY: number;
}

/** Cómo pasar el número guardado a reflectancia: valor × escala + desplazamiento (lo dice el catálogo). */
export interface Reflectancia {
  escala: number;
  desplazamiento: number;
  /** El número que quiere decir "aquí no hay imagen". */
  nodata: number;
}

export interface Conteo {
  /** Cuadros de 10 m cuyo centro cae dentro del dibujo. */
  pixeles: number;
  /** De esos, cuántos no tienen imagen (el potrero queda en la orilla de la foto del satélite). */
  sinCobertura: number;
  /** Cuántos se vieron limpios (vegetación o suelo). */
  validos: number;
  /** Promedio del NDVI de los cuadros limpios, con 3 decimales; null si no hubo ninguno. */
  ndvi: number | null;
  /** Qué parte de lo cubierto por la imagen se vio limpia (0 a 100, un decimal). */
  pctValido: number;
}

const redondear = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

function valorEn(b: Banda, x: number, y: number): number | null {
  const col = Math.floor((x - b.x0) / b.resX);
  const fila = Math.floor((y - b.y0) / b.resY);
  if (col < 0 || fila < 0 || col >= b.ancho || fila >= b.alto) return null;
  return b.valores[fila * b.ancho + col];
}

/**
 * Promedio del NDVI dentro de un dibujo ya pasado a la proyección de la imagen, enmascarando con la capa SCL.
 * El rojo y el infrarrojo vienen en cuadros de 10 m y la SCL en cuadros de 20 m: a cada cuadro de 10 m le toca
 * la clase del cuadro de 20 m donde cae su centro.
 */
export function ndviDentro(anillo: Punto[], rojo: Banda, nir: Banda, scl: Banda, r: Reflectancia): Conteo {
  if (rojo.ancho !== nir.ancho || rojo.alto !== nir.alto || rojo.x0 !== nir.x0 || rojo.y0 !== nir.y0) {
    throw new Error('El rojo y el infrarrojo no vienen en la misma cuadrícula.');
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of anillo) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  // Solo se recorren las filas y columnas de la caja del dibujo.
  const c0 = Math.max(0, Math.floor((minX - rojo.x0) / rojo.resX));
  const c1 = Math.min(rojo.ancho - 1, Math.floor((maxX - rojo.x0) / rojo.resX));
  const f0 = Math.max(0, Math.floor((maxY - rojo.y0) / rojo.resY));
  const f1 = Math.min(rojo.alto - 1, Math.floor((minY - rojo.y0) / rojo.resY));
  let pixeles = 0, sinCobertura = 0, validos = 0, suma = 0;
  for (let f = f0; f <= f1; f++) {
    const y = rojo.y0 + (f + 0.5) * rojo.resY;
    for (let c = c0; c <= c1; c++) {
      const x = rojo.x0 + (c + 0.5) * rojo.resX;
      if (!puntoDentro(x, y, anillo)) continue;
      pixeles++;
      const i = f * rojo.ancho + c;
      const dnRojo = rojo.valores[i];
      const dnNir = nir.valores[i];
      const clase = valorEn(scl, x, y);
      if (clase === null || clase === SCL.sinDato || dnRojo === r.nodata || dnNir === r.nodata) {
        sinCobertura++;
        continue;
      }
      if (!SE_CUENTA.has(clase)) continue;
      const rr = dnRojo * r.escala + r.desplazamiento;
      const rn = dnNir * r.escala + r.desplazamiento;
      if (rr <= 0 || rn <= 0) continue; // reflectancia imposible para pasto o suelo: se enmascara
      suma += (rn - rr) / (rn + rr);
      validos++;
    }
  }
  const cubiertos = pixeles - sinCobertura;
  return {
    pixeles,
    sinCobertura,
    validos,
    ndvi: validos ? redondear(Math.max(-1, Math.min(1, suma / validos)), 3) : null,
    pctValido: cubiertos ? redondear((validos / cubiertos) * 100, 1) : 0,
  };
}

/**
 * Qué se guarda de un conteo:
 * - 'fuera': la imagen no cubre el potrero (o el dibujo es más chico que un cuadro): no se guarda nada;
 * - 'sin_dato': la nube o la sombra taparon el potrero: se guarda como sin dato, nunca como pasto malo;
 * - 'ok': se vio suficiente y el promedio vale.
 */
export function clasificarLectura(c: Conteo): 'ok' | 'sin_dato' | 'fuera' {
  if (c.pixeles === 0 || c.sinCobertura * 2 > c.pixeles) return 'fuera';
  return c.pctValido >= PCT_VALIDO_MINIMO && c.validos >= VALIDOS_MINIMOS ? 'ok' : 'sin_dato';
}

/** Una lectura guardada de un potrero. */
export interface Lectura {
  fecha: string;
  ndvi: number | null;
  pctValido: number;
  estado: 'ok' | 'sin_dato';
}

/** Días de historia con que se calcula el promedio propio de cada potrero. */
export const DIAS_PROMEDIO = 90;
/** Lecturas buenas que hacen falta (aparte de la última) para tener promedio propio. */
export const LECTURAS_PARA_PROMEDIO = 4;

const dia = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000;

export interface VerdeDeZona {
  /** La última lectura con dato. */
  ultima: { fecha: string; ndvi: number; pctValido: number } | null;
  /** La imagen más reciente, aunque haya salido nublada. */
  ultimaImagen: { fecha: string; estado: 'ok' | 'sin_dato' } | null;
  /** Promedio de las lecturas buenas de los 90 días antes de la última (sin contarla); null si hay menos de 4. */
  promedio: number | null;
  /** Última menos promedio. */
  cambio: number | null;
  /** En palabras: cómo está el verde comparado con lo de costumbre en ese potrero. */
  comparado: 'como_siempre' | 'mas_verde' | 'menos_verde' | 'mucho_menos_verde' | 'sin_historia';
  /** Lecturas buenas en los 90 días. */
  lecturas: number;
}

/** Cómo está el verde de un potrero, con sus lecturas (en cualquier orden). */
export function verdeDeZona(lecturas: Lectura[]): VerdeDeZona {
  const orden = [...lecturas].sort((a, b) => b.fecha.localeCompare(a.fecha));
  const imagen = orden[0] ? { fecha: orden[0].fecha, estado: orden[0].estado } : null;
  const buenas = orden.filter((l): l is Lectura & { ndvi: number } => l.estado === 'ok' && l.ndvi !== null);
  const u = buenas[0];
  if (!u) return { ultima: null, ultimaImagen: imagen, promedio: null, cambio: null, comparado: 'sin_historia', lecturas: 0 };
  const antes = buenas.slice(1).filter((l) => dia(u.fecha) - dia(l.fecha) <= DIAS_PROMEDIO);
  const promedio = antes.length >= LECTURAS_PARA_PROMEDIO ? redondear(antes.reduce((s, l) => s + l.ndvi, 0) / antes.length, 3) : null;
  const cambio = promedio === null ? null : redondear(u.ndvi - promedio, 3);
  const comparado = cambio === null ? 'sin_historia'
    : cambio <= -BAJADA_FUERTE ? 'mucho_menos_verde' : cambio <= -0.07 ? 'menos_verde' : cambio >= 0.07 ? 'mas_verde' : 'como_siempre';
  return {
    ultima: { fecha: u.fecha, ndvi: u.ndvi, pctValido: u.pctValido },
    ultimaImagen: imagen,
    promedio,
    cambio,
    comparado,
    lecturas: buenas.filter((l) => dia(u.fecha) - dia(l.fecha) <= DIAS_PROMEDIO).length,
  };
}

/** Cuánto tiene que bajar el NDVI de un potrero contra su propio promedio para avisar. */
export const BAJADA_FUERTE = 0.15;
/** Si la mitad o más de los potreros bajaron al menos esto a la vez, es la época (o una sequía), no un potrero. */
export const BAJADA_DE_FINCA = 0.1;
/** Una lectura más vieja que esto ya no avisa nada. */
export const DIAS_VIGENCIA_AVISO = 12;

export interface BajadaVerde {
  zonaId: string;
  nombre: string;
  fecha: string;
  ndvi: number;
  promedio: number;
  cambio: number;
}

/**
 * Potreros cuyo NDVI bajó mucho respecto a su propio promedio, y si bajó toda la finca a la vez.
 * Cuando baja toda la finca (la seca, un veranillo), un potrero solo avisa si bajó bastante más que los demás:
 * así no llegan veinte avisos el mismo día por la época.
 */
export function bajadasDeVerde(zonas: { zonaId: string; nombre: string; verde: VerdeDeZona }[], hoy: string): { potreros: BajadaVerde[]; finca: { potreros: number; mediana: number; fecha: string } | null } {
  const vigentes = zonas.filter((z) => z.verde.ultima && z.verde.cambio !== null && dia(hoy) - dia(z.verde.ultima.fecha) <= DIAS_VIGENCIA_AVISO)
    .map((z) => ({ zonaId: z.zonaId, nombre: z.nombre, fecha: z.verde.ultima!.fecha, ndvi: z.verde.ultima!.ndvi, promedio: z.verde.promedio!, cambio: z.verde.cambio! }));
  if (!vigentes.length) return { potreros: [], finca: null };
  const cambios = vigentes.map((z) => z.cambio).sort((a, b) => a - b);
  const mitad = Math.floor(cambios.length / 2);
  const mediana = cambios.length % 2 ? cambios[mitad] : (cambios[mitad - 1] + cambios[mitad]) / 2;
  const bajoLaFinca = vigentes.length >= 3 && mediana <= -BAJADA_DE_FINCA;
  const potreros = vigentes
    .filter((z) => (bajoLaFinca ? z.cambio - mediana <= -BAJADA_FUERTE : z.cambio <= -BAJADA_FUERTE))
    .sort((a, b) => a.cambio - b.cambio || a.nombre.localeCompare(b.nombre));
  const fecha = vigentes.map((z) => z.fecha).sort().at(-1)!;
  return { potreros, finca: bajoLaFinca ? { potreros: vigentes.length, mediana: redondear(mediana, 3), fecha } : null };
}

/** El NDVI como se lee en la finca: con dos decimales y coma. */
/** 0,145 × 100 da 14,4999… en la computadora: se corre la coma con texto ("0.145e2" = 14,5) para redondear como en papel. */
export function textoNdvi(n: number): string {
  const a = Number(Math.abs(n).toFixed(4));
  return ((Math.sign(n) * Math.round(Number(`${a}e2`))) / 100).toFixed(2).replace('.', ',');
}

/** Cómo se ve el verde de un número, para quien no sabe qué es el NDVI (guía, no regla: cada pasto es distinto). */
export function nivelVerde(n: number): string {
  if (n >= 0.7) return 'muy verde';
  if (n >= 0.55) return 'verde';
  if (n >= 0.4) return 'regular';
  if (n >= 0.25) return 'seco o ralo';
  return 'casi pelado';
}

/**
 * Los avisos de verde de la finca: uno por potrero que bajó mucho contra su propio promedio y, si bajó toda la finca a la
 * vez, uno solo de la finca. El episodio es el día de la imagen: la misma imagen no avisa dos veces.
 */
export function avisosVerde(empresaId: string, b: ReturnType<typeof bajadasDeVerde>): { avisos: Aviso[]; episodios: Map<string, string> } {
  const avisos: Aviso[] = [];
  const episodios = new Map<string, string>();
  if (b.finca) {
    avisos.push({
      tipo: 'ndvi_finca', refId: empresaId, dinero: false,
      texto: `Toda la finca perdió verde a la vez: ${b.finca.potreros} potreros bajaron ${textoNdvi(-b.finca.mediana)} en promedio en la imagen `
        + `del satélite del ${fechaCR(b.finca.fecha)}. Eso es la época (o falta de lluvia), no un potrero en particular: conviene alargar los descansos.`,
    });
    episodios.set(`ndvi_finca:${empresaId}`, b.finca.fecha);
  }
  for (const p of b.potreros) {
    avisos.push({
      tipo: 'ndvi_bajo', refId: p.zonaId, dinero: false,
      texto: `${p.nombre} perdió verde: el satélite lo vio en ${textoNdvi(p.ndvi)} (${nivelVerde(p.ndvi)}) el ${fechaCR(p.fecha)}, cuando lo normal ahí es `
        + `${textoNdvi(p.promedio)}${b.finca ? ', y bajó más que el resto de la finca' : ''}. Revise si está sobrepastoreado o le falta agua.`,
    });
    episodios.set(`ndvi_bajo:${p.zonaId}`, p.fecha);
  }
  return { avisos, episodios };
}

export interface Listo {
  /** true listo, false todavía no, null no se puede decir (ocupado o sin historia de uso). */
  listo: boolean | null;
  motivo: string;
}

/**
 * Si un potrero está listo para entrar, juntando los días de descanso con el verde del satélite:
 * - cumplió el descanso y su verde está como de costumbre (o mejor): listo;
 * - cumplió el descanso pero el verde está bajo contra su promedio: todavía no, le falta recuperarse;
 * - no cumplió el descanso: todavía no, aunque se vea verde (la raíz se recupera después de la hoja);
 * - sin lecturas del satélite (o sin promedio propio): decide solo el descanso.
 */
export function listoParaEntrar(z: { cabezas: number; diasDescanso: number | null; objetivoDescanso: number }, verde: VerdeDeZona | null): Listo {
  if (z.cabezas > 0) return { listo: null, motivo: 'ocupado' };
  if (z.diasDescanso === null) return { listo: null, motivo: 'sin uso registrado' };
  const faltan = z.objetivoDescanso - z.diasDescanso;
  const conVerde = verde?.ultima && verde.comparado !== 'sin_historia' ? verde : null;
  if (faltan > 0) {
    return { listo: false, motivo: `${faltan === 1 ? 'le falta 1 día' : `le faltan ${faltan} días`} de descanso${conVerde && conVerde.comparado !== 'menos_verde' && conVerde.comparado !== 'mucho_menos_verde' ? ', aunque ya se ve verde' : ''}` };
  }
  if (conVerde && (conVerde.comparado === 'menos_verde' || conVerde.comparado === 'mucho_menos_verde')) {
    return { listo: false, motivo: `cumplió el descanso pero el verde (${textoNdvi(conVerde.ultima!.ndvi)}) sigue bajo su promedio (${textoNdvi(conVerde.promedio!)})` };
  }
  return { listo: true, motivo: conVerde ? 'cumplió el descanso y el verde está como de costumbre' : 'cumplió el descanso (sin lectura del satélite para confirmar el verde)' };
}
