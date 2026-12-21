import { retiroDe, textoRetiro } from '../calculos/retiro.js';
import { faltaFinca, faltaParaGuia, sexoParaGuia } from '../calculos/trazabilidad.js';
import type { Tx } from '../tipos.js';
import { cargarAnimales } from './cargar.js';
import { retirosDeEmpresa } from './retiro.js';

export interface FincaGuia {
  nombre: string;
  canton: string | null;
  cue: string | null;
  cvo: string | null;
  marcaGanado: string | null;
  /** Lo que la guía pide de la finca y no está anotado en el perfil. */
  falta: string[];
}

export interface AnimalGuia {
  arete: string;
  sexo: 'Macho' | 'Hembra' | null;
  tipo: string;
  raza: string | null;
  ingreso: string;
  pesoKg: number;
  zona: string | null;
  retiro: string;
  /** Lo que le falta para ir en la guía; vacío si está listo. */
  falta: string[];
}

/** Los datos de la finca que pide la guía (origen). */
export async function fincaParaGuia(tx: Tx, empresaId: string): Promise<FincaGuia> {
  const e = (await tx.query<{ nombre: string; canton: string | null; cue: string | null; cvo: string | null; marca_ganado: string | null }>(
    `select nombre, canton, cue, cvo, marca_ganado from empresas where id = $1`, [empresaId])).rows[0];
  const finca = { nombre: e.nombre, canton: e.canton, cue: e.cue, cvo: e.cvo, marcaGanado: e.marca_ganado };
  return { ...finca, falta: faltaFinca(finca) };
}

/**
 * Cada animal como va en la guía, con lo que le falta. El retiro se revisa en `fechaSalida`.
 * `dentroDeLote`: los animales salen de un lote de venta ya creado (ya figuran vendidos, y eso no es un faltante).
 * Sin montos: la guía no los lleva, y así sirve igual para el peón.
 */
export async function animalesParaGuia(tx: Tx, empresaId: string, ids: string[], fechaSalida: string, hoy: string, dentroDeLote: boolean): Promise<AnimalGuia[]> {
  const todos = new Map((await cargarAnimales(tx, empresaId, false, hoy)).map((a) => [a.id, a]));
  const retiro = await retirosDeEmpresa(tx, empresaId, fechaSalida, ids);
  return ids.flatMap((id) => {
    const a = todos.get(id);
    if (!a) return [];
    const r = retiroDe(retiro, id);
    return [{
      arete: a.arete, sexo: sexoParaGuia(a), tipo: a.tipo, raza: a.raza, ingreso: a.fechaIngreso, pesoKg: a.pesoActualKg, zona: a.zona,
      retiro: textoRetiro(r),
      falta: faltaParaGuia({ arete: a.arete, sexo: a.sexo, tipo: a.tipo, estado: a.estado, retiro: r }, !dentroDeLote && a.estado !== 'en_finca'),
    }];
  });
}
