/** Lo que manda el MCP de cada zona en GET /mapa. */
export interface Poligono {
  type: 'Polygon';
  coordinates: [number, number][][];
}

export interface VerdeZona {
  ultima: { fecha: string; ndvi: number; pctValido: number } | null;
  ultimaImagen: { fecha: string; estado: 'ok' | 'sin_dato' } | null;
  promedio: number | null;
  cambio: number | null;
  comparado: 'como_siempre' | 'mas_verde' | 'menos_verde' | 'mucho_menos_verde' | 'sin_historia';
  lecturas: number;
}

export interface ZonaMapa {
  id: string;
  nombre: string;
  tipo: string;
  geometria: Poligono | null;
  areaHa: number | null;
  verde: VerdeZona | null;
  /** El nivel del último verde, en palabras (lo calcula el MCP): muy verde, verde, regular, seco o ralo, casi pelado. */
  nivel: string | null;
}

/**
 * Los colores del verde: de rojo tierra (pelado) a verde potrero (muy verde), con la misma escala del agente.
 * El gris es "sin dato" (nubes), que no es pasto malo; sin lectura todavía, la zona va solo con su orilla.
 */
export const NIVELES: { nivel: string; color: string; desde: string }[] = [
  { nivel: 'muy verde', color: '#1F7A3F', desde: '0,70 o más' },
  { nivel: 'verde', color: '#7DB346', desde: '0,55' },
  { nivel: 'regular', color: '#E2C34A', desde: '0,40' },
  { nivel: 'seco o ralo', color: '#D9822B', desde: '0,25' },
  { nivel: 'casi pelado', color: '#B5452A', desde: 'menos de 0,25' },
];
export const GRIS_NUBES = '#8E8E93';

export function colorDe(z: Pick<ZonaMapa, 'nivel' | 'verde'>): string | null {
  if (z.nivel) return NIVELES.find((n) => n.nivel === z.nivel)?.color ?? null;
  return z.verde?.ultimaImagen?.estado === 'sin_dato' ? GRIS_NUBES : null;
}

/** Dónde cae un verde en la escala de cinco colores, de 0 (pelado) a 100 (muy verde): cada color ocupa lo mismo. */
export function enEscala(ndvi: number): number {
  const cortes = [0, 0.25, 0.4, 0.55, 0.7, 0.9];
  const n = Math.min(Math.max(ndvi, cortes[0]), cortes[5]);
  const i = Math.min(cortes.findIndex((c, k) => k < 5 && n <= cortes[k + 1]), 4);
  return Math.round((i + (n - cortes[i]) / (cortes[i + 1] - cortes[i])) * 200) / 10;
}

export const textoNdvi = (n: number) => n.toFixed(2).replace('.', ',');
const fecha = new Intl.DateTimeFormat('es-CR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
export const fechaDia = (iso: string) => fecha.format(new Date(`${iso.slice(0, 10)}T12:00:00Z`));

const COMPARADO: Record<VerdeZona['comparado'], string> = {
  como_siempre: 'Como siempre', mas_verde: 'Más verde que de costumbre', menos_verde: 'Menos verde que de costumbre',
  mucho_menos_verde: 'Mucho menos verde que de costumbre', sin_historia: 'Todavía sin promedio propio',
};

/** Las líneas de la tarjeta de una zona, en palabras de la finca. */
export function lineasVerde(z: ZonaMapa): string[] {
  if (!z.geometria) return ['Todavía no está dibujado en el mapa.'];
  const v = z.verde;
  if (!v?.ultimaImagen) return ['Todavía sin foto del satélite: se lee los lunes y jueves en la madrugada.'];
  const lineas: string[] = [];
  if (v.ultima) {
    lineas.push(`Verde ${textoNdvi(v.ultima.ndvi)}, ${z.nivel ?? ''} (foto del ${fechaDia(v.ultima.fecha)}).`);
    lineas.push(v.promedio === null ? `${COMPARADO.sin_historia}.` : `${COMPARADO[v.comparado]} (su promedio es ${textoNdvi(v.promedio)}).`);
  }
  if (v.ultimaImagen.estado === 'sin_dato') {
    lineas.push(v.ultima ? `La foto del ${fechaDia(v.ultimaImagen.fecha)} salió con nubes: se muestra la anterior.`
      : `La foto del ${fechaDia(v.ultimaImagen.fecha)} salió con nubes: todavía sin dato (no quiere decir pasto malo).`);
  }
  return lineas;
}
