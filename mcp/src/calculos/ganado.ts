import { redondear2 } from './numeros.js';

/** Un movimiento de un animal. `zonaDestinoId` nulo = sin zona; con motivo venta o muerte, salió de la finca. */
export interface Mov {
  animalId: string;
  fecha: string;
  /** Desempata movimientos del mismo día (el `creado_en` en ISO). */
  orden: string;
  zonaOrigenId: string | null;
  zonaDestinoId: string | null;
  motivo?: 'ingreso' | 'traslado' | 'venta' | 'muerte';
}

/** Una venta o una muerte es definitiva: lo que se anote después para ese animal no lo devuelve a ninguna zona. */
const esSalida = (m: Mov) => m.motivo === 'venta' || m.motivo === 'muerte';

const DIA_MS = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

/** Días entre dos fechas como la app vieja: max(0, round((b - a) / 86400000)). */
export function diasEntre(desde: string, hasta: string): number {
  return Math.max(0, Math.round((ms(hasta) - ms(desde)) / DIA_MS));
}

function ordenados(movs: Mov[], hasta?: string): Mov[] {
  return movs
    .filter((m) => hasta === undefined || m.fecha <= hasta)
    .sort((a, b) => (a.fecha === b.fecha ? a.orden.localeCompare(b.orden) : a.fecha.localeCompare(b.fecha)));
}

/** Dónde está cada animal (hasta la fecha dada, incluida). `null` = fuera de la finca. */
export function ubicacionActual(movs: Mov[], hasta?: string): Map<string, string | null> {
  const donde = new Map<string, string | null>();
  const salidos = new Set<string>();
  for (const m of ordenados(movs, hasta)) {
    if (salidos.has(m.animalId)) continue;
    donde.set(m.animalId, esSalida(m) ? null : m.zonaDestinoId);
    if (esSalida(m)) salidos.add(m.animalId);
  }
  return donde;
}

export function animalesEnZona(movs: Mov[], zonaId: string, fecha: string): string[] {
  return [...ubicacionActual(movs, fecha)].filter(([, z]) => z === zonaId).map(([a]) => a);
}

export interface EstadoZona {
  zonaId: string;
  cabezas: number;
  ocupadaDesde: string | null;
  diasOcupada: number | null;
  libreDesde: string | null;
  diasDescanso: number | null;
}

/** Cabezas por zona y desde cuándo está ocupada o en descanso. */
export function estadoZonas(movs: Mov[], zonaIds: string[], hoy: string): EstadoZona[] {
  const donde = new Map<string, string | null>();
  const cabezas = new Map<string, number>();
  const ocupadaDesde = new Map<string, string>();
  const libreDesde = new Map<string, string>();
  const sumar = (zona: string | null, d: number, fecha: string) => {
    if (zona === null) return;
    const antes = cabezas.get(zona) ?? 0;
    const despues = antes + d;
    cabezas.set(zona, despues);
    if (antes === 0 && despues > 0) ocupadaDesde.set(zona, fecha);
    if (antes > 0 && despues === 0) libreDesde.set(zona, fecha);
  };
  const salidos = new Set<string>();
  for (const m of ordenados(movs, hoy)) {
    if (salidos.has(m.animalId)) continue;
    const destino = esSalida(m) ? null : m.zonaDestinoId;
    sumar(donde.get(m.animalId) ?? null, -1, m.fecha);
    sumar(destino, 1, m.fecha);
    donde.set(m.animalId, destino);
    if (esSalida(m)) salidos.add(m.animalId);
  }
  return zonaIds.map((zonaId) => {
    const n = cabezas.get(zonaId) ?? 0;
    const desde = n > 0 ? ocupadaDesde.get(zonaId) ?? null : null;
    const libre = n === 0 ? libreDesde.get(zonaId) ?? null : null;
    return {
      zonaId,
      cabezas: n,
      ocupadaDesde: desde,
      diasOcupada: desde === null ? null : diasEntre(desde, hoy),
      libreDesde: libre,
      diasDescanso: libre === null ? null : diasEntre(libre, hoy),
    };
  });
}

export type Region = 'pacifico_norte' | 'pacifico_central' | 'pacifico_sur' | 'valle_central' | 'zona_norte' | 'caribe';

/** Caribe y Zona Norte llueven todo el año; el resto: seca de diciembre a abril, lluviosa de mayo a noviembre. */
export function epoca(region: Region, fecha: string): 'seca' | 'lluviosa' {
  if (region === 'caribe' || region === 'zona_norte') return 'lluviosa';
  const mes = Number(fecha.slice(5, 7));
  return mes === 12 || mes <= 4 ? 'seca' : 'lluviosa';
}

const NOMBRE_REGION: Record<Region, string> = {
  pacifico_norte: 'Pacífico Norte', pacifico_central: 'Pacífico Central', pacifico_sur: 'Pacífico Sur',
  valle_central: 'Valle Central', zona_norte: 'Zona Norte', caribe: 'Caribe',
};

/**
 * La época de hoy explicada para la región de la finca: en qué parte del año va y qué esperar del pasto.
 * Usa la misma `epoca` que los avisos (seca de diciembre a abril en el Pacífico y el Valle Central; lluvia todo el año
 * en la Zona Norte y el Caribe), así el mapa, los avisos y el agente dicen lo mismo.
 */
export function explicarEpoca(region: Region, fecha: string): { epoca: 'seca' | 'lluviosa'; momento: string; texto: string } {
  const ep = epoca(region, fecha);
  const mes = Number(fecha.slice(5, 7));
  const donde = NOMBRE_REGION[region];
  if (region === 'caribe' || region === 'zona_norte') {
    return {
      epoca: ep,
      momento: 'lluvia todo el año',
      texto: `En ${donde} llueve casi todo el año: el pasto no tiene una seca larga. Si un potrero pierde verde, lo más probable `
        + 'es sobrepastoreo, encharcamiento o falta de abono, no la época.',
    };
  }
  const fuerte = region === 'pacifico_norte';
  const momento = mes === 12 ? 'entrada de la seca' : mes <= 2 ? 'seca' : mes <= 4 ? 'final de la seca'
    : mes === 5 ? 'entrada de las lluvias' : mes === 7 ? 'veranillo' : mes >= 9 && mes <= 10 ? 'lo más lluvioso' : 'lluvias';
  const textos: Record<string, string> = {
    'entrada de la seca': `En ${donde} está entrando la seca (diciembre a abril). El verde de todos los potreros va a ir bajando semana a semana; `
      + 'es normal. Conviene alargar los descansos y no meter más ganado del que el pasto aguanta.',
    seca: `En ${donde} es plena seca${fuerte ? ', la más fuerte del país' : ''}. El pasto crece poco y el verde baja en toda la finca: `
      + 'compare cada potrero con los demás, no con su verde de lluvias. Un potrero que baja mucho más que el resto está sobrepastoreado o sin agua.',
    'final de la seca': `En ${donde} va terminando la seca: es cuando el pasto está más bajo. El verde vuelve unas semanas después de las primeras lluvias de mayo.`,
    'entrada de las lluvias': `En ${donde} están entrando las lluvias: el verde sube rápido. Dele al potrero el descanso completo antes de volver a entrar, `
      + 'aunque se vea verde: la raíz todavía se está recuperando.',
    veranillo: `En ${donde} suele venir el veranillo (unas semanas con menos lluvia a mitad de año). El verde puede bajar un poco en toda la finca y vuelve con las lluvias.`,
    'lo más lluvioso': `En ${donde} son los meses más lluviosos: el pasto crece rápido. Las nubes tapan más seguido las fotos del satélite, `
      + 'así que habrá más potreros "sin dato".',
    lluvias: `En ${donde} es época de lluvias: el pasto crece bien y los potreros se recuperan con los días de descanso normales.`,
  };
  return { epoca: ep, momento, texto: textos[momento] };
}

export interface Pesada {
  fecha: string;
  pesoKg: number;
}

export interface Ganancia {
  pesoActualKg: number;
  gananciaTotalKg: number;
  kgDiaTotal: number | null;
  gananciaUltimaKg: number | null;
  kgDiaUltima: number | null;
}

const porDia = (kg: number, dias: number) => (dias > 0 ? redondear2(kg / dias) : null);

/** Ganancia desde el ingreso y desde la pesa anterior. */
export function gananciaPeso(ingreso: Pesada, pesadas: Pesada[]): Ganancia {
  const serie = [ingreso, ...[...pesadas].sort((a, b) => a.fecha.localeCompare(b.fecha))];
  const ultima = serie[serie.length - 1];
  const total = redondear2(ultima.pesoKg - ingreso.pesoKg);
  if (serie.length === 1) {
    return { pesoActualKg: ingreso.pesoKg, gananciaTotalKg: 0, kgDiaTotal: null, gananciaUltimaKg: null, kgDiaUltima: null };
  }
  const previa = serie[serie.length - 2];
  const ultimaKg = redondear2(ultima.pesoKg - previa.pesoKg);
  return {
    pesoActualKg: ultima.pesoKg,
    gananciaTotalKg: total,
    kgDiaTotal: porDia(total, diasEntre(ingreso.fecha, ultima.fecha)),
    gananciaUltimaKg: ultimaKg,
    kgDiaUltima: porDia(ultimaKg, diasEntre(previa.fecha, ultima.fecha)),
  };
}
