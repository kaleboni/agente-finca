import { retiroDe, textoRetiro } from '../calculos/retiro.js';
import { faltaFinca, faltaParaGuia, saleEnEstaVenta, sexoParaGuia } from '../calculos/trazabilidad.js';
import type { Tx } from '../tipos.js';
import { cargarAnimales, cargarMovimientos } from './cargar.js';
import { retirosDeEmpresa } from './retiro.js';

/** Las columnas de `empresas` que agrega la migración 20261224000000_trazabilidad.sql. */
const COLUMNAS_SENASA = ['cue', 'cvo', 'marca_ganado'] as const;

export interface DatosSenasa {
  cue: string | null;
  cvo: string | null;
  marcaGanado: string | null;
  /** false: la base todavía no tiene las columnas (el código llegó antes que la migración); los tres datos salen null. */
  guardados: boolean;
}

/** Si la base ya tiene las columnas de SENASA en `empresas`. pg_attribute lo puede leer cualquier rol. */
export async function hayColumnasSenasa(tx: Tx): Promise<boolean> {
  const r = await tx.query<{ n: number }>(
    `select count(*)::int as n from pg_attribute where attrelid = 'empresas'::regclass and attname = any($1::text[]) and attnum > 0 and not attisdropped`,
    [[...COLUMNAS_SENASA]]);
  return r.rows[0].n === COLUMNAS_SENASA.length;
}

/**
 * CUE, CVO y marca de la finca. No falla si la migración de trazabilidad todavía no se aplicó: así `ver_perfil_empresa`
 * (que el agente llama al empezar cada conversación) y la guía siguen funcionando, con los tres datos en null.
 */
export async function datosSenasaFinca(tx: Tx, empresaId: string): Promise<DatosSenasa> {
  if (!await hayColumnasSenasa(tx)) return { cue: null, cvo: null, marcaGanado: null, guardados: false };
  const e = (await tx.query<{ cue: string | null; cvo: string | null; marca_ganado: string | null }>(
    `select cue, cvo, marca_ganado from empresas where id = $1`, [empresaId])).rows[0];
  return { cue: e?.cue ?? null, cvo: e?.cvo ?? null, marcaGanado: e?.marca_ganado ?? null, guardados: true };
}

export interface FincaGuia {
  nombre: string;
  canton: string | null;
  cue: string | null;
  cvo: string | null;
  marcaGanado: string | null;
  /** false: la app todavía no puede guardar el CUE, el CVO ni la marca (falta la migración). */
  guardados: boolean;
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
  /** El día de la venta en que sale, si salió en una venta que va con esta guía. */
  vendidoEl: string | null;
  /** Lo que le falta para ir en la guía; vacío si está listo. */
  falta: string[];
}

/** Los datos de la finca que pide la guía (origen). */
export async function fincaParaGuia(tx: Tx, empresaId: string): Promise<FincaGuia> {
  const e = (await tx.query<{ nombre: string; canton: string | null }>(`select nombre, canton from empresas where id = $1`, [empresaId])).rows[0];
  const senasa = await datosSenasaFinca(tx, empresaId);
  const finca = { nombre: e.nombre, canton: e.canton, ...senasa };
  return { ...finca, falta: faltaFinca(finca) };
}

/**
 * El día de la última venta de cada animal vendido, por su movimiento con motivo «venta». Los movimientos los ven todos los
 * puestos (el peón también); los lotes y sus montos no. Así el peón reconoce a los animales que salen en un lote sin ver plata.
 */
export async function ventasPorAnimal(tx: Tx, empresaId: string): Promise<Map<string, string>> {
  const ventas = new Map<string, string>();
  for (const m of await cargarMovimientos(tx, empresaId)) {
    if (m.motivo === 'venta' && (ventas.get(m.animalId) ?? '') < m.fecha) ventas.set(m.animalId, m.fecha);
  }
  return ventas;
}

/**
 * Cada animal como va en la guía, con lo que le falta. El retiro se revisa en `fechaSalida`.
 * Un animal que salió en una venta cercana a `fechaSalida` (o en el lote pedido, `dentroDeLote`) va en esta salida: figura
 * vendido, pero eso no es un faltante. Uno vendido en otra fecha o muerto sí: ya no está en finca.
 * Sin montos: la guía no los lleva, y así sirve igual para el peón.
 */
export async function animalesParaGuia(tx: Tx, empresaId: string, ids: string[], fechaSalida: string, hoy: string, dentroDeLote: boolean): Promise<AnimalGuia[]> {
  const todos = new Map((await cargarAnimales(tx, empresaId, false, hoy)).map((a) => [a.id, a]));
  const ventas = await ventasPorAnimal(tx, empresaId);
  const retiro = await retirosDeEmpresa(tx, empresaId, fechaSalida, ids);
  return ids.flatMap((id) => {
    const a = todos.get(id);
    if (!a) return [];
    const r = retiroDe(retiro, id);
    const venta = a.estado === 'vendido' ? ventas.get(id) ?? null : null;
    const enEstaSalida = a.estado === 'en_finca' || (venta !== null && (dentroDeLote || saleEnEstaVenta(venta, fechaSalida)));
    return [{
      arete: a.arete, sexo: sexoParaGuia(a), tipo: a.tipo, raza: a.raza, ingreso: a.fechaIngreso, pesoKg: a.pesoActualKg, zona: a.zona,
      retiro: textoRetiro(r),
      vendidoEl: enEstaSalida ? venta : null,
      falta: faltaParaGuia({ arete: a.arete, sexo: a.sexo, tipo: a.tipo, estado: a.estado, retiro: r }, !enEstaSalida, venta),
    }];
  });
}
