import { epoca, type EstadoZona, type Region } from './ganado.js';
import { fechaCR } from './numeros.js';

export type TipoAviso =
  | 'mas_90_dias' | 'en_perdida' | 'sin_precio' | 'sin_ubicacion'
  | 'zona_lista' | 'rotar_zona' | 'insumo_bajo' | 'mezcla_sin_costo'
  | 'estabulado_no_rinde' | 'sugerir_potrero'
  | 'perdio_peso' | 'engorda_poco' | 'sin_pesar' | 'tratamiento_pendiente' | 'hallazgo_abierto'
  | 'sale_de_retiro' | 'lote_en_retiro' | 'llega_al_peso'
  | 'ndvi_bajo' | 'ndvi_finca';

export interface Aviso {
  tipo: TipoAviso;
  refId: string;
  /** Solo en los avisos de un animal. */
  arete?: string;
  texto: string;
  /** Habla de plata: solo para quien ve dinero. */
  dinero: boolean;
}

export interface EntradaAvisos {
  region: Region;
  animales: { id: string; arete: string; diasEnFinca: number; zonaId: string | null; ganancia: number | null; precioActualizado: boolean }[];
  zonas: { estado: EstadoZona; nombre: string; descansoLluviosaDias: number; descansoSecaDias: number; ocupacionMaxDias: number | null }[];
  insumos: { id: string; nombre: string; diasQueAlcanza: number | null; avisoDias: number }[];
  mezclasIncompletas: { fecha: string; sinCosto: string[] }[];
}

const dias = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`;

export function calcularAvisos(e: EntradaAvisos, hoy: string): Aviso[] {
  const avisos: Aviso[] = [];
  const agregar = (tipo: TipoAviso, refId: string, texto: string, dinero = false) => avisos.push({ tipo, refId, texto, dinero });
  const deAnimal = (tipo: TipoAviso, a: { id: string; arete: string }, texto: string, dinero = false) =>
    avisos.push({ tipo, refId: a.id, arete: a.arete || 'sin arete', texto, dinero });

  for (const a of e.animales) {
    const nombre = a.arete || 'sin arete';
    if (a.diasEnFinca > 90) deAnimal('mas_90_dias', a, `El animal ${nombre} lleva ${dias(a.diasEnFinca)} en la finca.`);
    if (a.ganancia !== null && a.ganancia < 0) deAnimal('en_perdida', a, `El animal ${nombre} está en pérdida al precio de hoy.`, true);
    if (!a.precioActualizado) deAnimal('sin_precio', a, `El animal ${nombre} no tiene precio de mercado actualizado.`, true);
    if (a.zonaId === null) deAnimal('sin_ubicacion', a, `El animal ${nombre} no tiene ubicación: ¿en qué zona está?`);
  }

  const objetivo = (z: EntradaAvisos['zonas'][number]) =>
    epoca(e.region, hoy) === 'seca' ? z.descansoSecaDias : z.descansoLluviosaDias;
  for (const z of e.zonas) {
    const { diasDescanso, diasOcupada, zonaId } = z.estado;
    if (diasDescanso !== null && diasDescanso >= objetivo(z)) {
      agregar('zona_lista', zonaId, `${z.nombre} ya cumplió ${dias(diasDescanso)} de descanso: está lista para entrar.`);
    }
    if (z.ocupacionMaxDias !== null && diasOcupada !== null && diasOcupada > z.ocupacionMaxDias) {
      agregar('rotar_zona', zonaId, `${z.nombre} lleva ${dias(diasOcupada)} ocupada (máximo ${z.ocupacionMaxDias}): conviene rotar.`);
    }
  }

  for (const i of e.insumos) {
    if (i.diasQueAlcanza !== null && i.diasQueAlcanza < i.avisoDias) {
      agregar('insumo_bajo', i.id, `${i.nombre} alcanza para ${dias(i.diasQueAlcanza)}: toca comprar.`);
    }
  }

  if (e.mezclasIncompletas.length) {
    const ordenadas = [...e.mezclasIncompletas].sort((a, b) => a.fecha.localeCompare(b.fecha));
    const insumos = [...new Set(ordenadas.flatMap((m) => m.sinCosto))].sort();
    const n = ordenadas.length;
    const cuando = n === 1 ? `La mezcla del ${fechaCR(ordenadas[0].fecha)} quedó` : `${n} mezclas desde el ${fechaCR(ordenadas[0].fecha)} quedaron`;
    agregar('mezcla_sin_costo', ordenadas[0].fecha,
      `${cuando} sin costo de ${insumos.join(', ')}: anote lo que costó esa entrada y el costo por cabeza se completa solo.`, true);
  }
  return avisos;
}

/** Quita los avisos de plata a quien no ve dinero. */
export function avisosPara(avisos: Aviso[], veDinero: boolean): Aviso[] {
  return veDinero ? avisos : avisos.filter((a) => !a.dinero);
}
