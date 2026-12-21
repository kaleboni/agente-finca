import { precioMercadoVigente, type PrecioMercado } from '../calculos/dinero.js';
import { categoriaDeAnimal, DIAS_VIGENCIA_SUBASTA, referenciaSubasta, type CategoriaSubasta, type PrecioSubasta } from '../calculos/precios-subasta.js';
import { sumarDias } from '../calculos/retiro.js';
import { diasEntre, gananciaPeso, ubicacionActual, type Ganancia, type Mov } from '../calculos/ganado.js';
import type { Tx } from '../tipos.js';
import { cargarPreciosSubasta } from './precios-subasta.js';

export async function cargarMovimientos(tx: Tx, empresaId: string): Promise<Mov[]> {
  const filas = (await tx.query<{ animal_id: string; fecha: string; creado_en: string; zona_origen_id: string | null; zona_destino_id: string | null; motivo: Mov['motivo'] }>(
    `select animal_id, fecha, creado_en, zona_origen_id, zona_destino_id, motivo from movimientos where empresa_id = $1`, [empresaId])).rows;
  return filas.map((f) => ({
    animalId: f.animal_id, fecha: f.fecha, orden: f.creado_en, zonaOrigenId: f.zona_origen_id, zonaDestinoId: f.zona_destino_id, motivo: f.motivo,
  }));
}

export async function cargarPreciosMercado(tx: Tx, empresaId: string): Promise<PrecioMercado[]> {
  const filas = (await tx.query<{ fecha: string; creado_en: string; alcance: PrecioMercado['alcance']; animal_id: string | null; tipo: string | null; precio_kg: number }>(
    `select fecha, creado_en, alcance, animal_id, tipo, precio_kg from precios_mercado where empresa_id = $1`, [empresaId])).rows;
  return filas.map((f) => ({ fecha: f.fecha, orden: f.creado_en, alcance: f.alcance, animalId: f.animal_id, tipo: f.tipo, precioKg: f.precio_kg }));
}

export interface AnimalCargado {
  id: string;
  arete: string;
  tipo: string;
  sexo: string | null;
  raza: string | null;
  /** Sexo y tipo racial como los publica la subasta (null si no se sabe el sexo). */
  categoriaSubasta: CategoriaSubasta | null;
  estado: 'en_finca' | 'vendido' | 'muerto';
  fechaIngreso: string;
  pesoIngresoKg: number;
  pesoActualKg: number;
  zonaId: string | null;
  zona: string | null;
  diasEnFinca: number;
  ganancia: Ganancia;
  cd: boolean | null;
  iv: boolean | null;
  totalCompra?: number;
  precioKgCompra?: number;
  costos?: number;
  /** fuente: animal, tipo o global (fijado a mano), subasta (sin precio fijado, el de subasta de su categoría y peso) o compra. */
  precioMercado?: { precioKg: number; desde: string | null; fuente: string };
}

/**
 * El precio fijado a mano (del animal, de su tipo o de todos) manda. Sin ninguno, el de subasta de su categoría y peso
 * de las últimas semanas; sin eso, el de compra (como antes).
 */
function precioDeMercado(
  fijado: ReturnType<typeof precioMercadoVigente>, a: { categoriaSubasta: CategoriaSubasta | null; pesoActualKg: number }, subastas: PrecioSubasta[], hoy: string,
): NonNullable<AnimalCargado['precioMercado']> {
  if (fijado.fuente !== 'compra') return fijado;
  const ref = referenciaSubasta(a.categoriaSubasta, a.pesoActualKg, subastas, hoy);
  return ref ? { precioKg: ref.precioKg, desde: ref.desde, fuente: 'subasta' } : fijado;
}

/** Todos los animales de la finca con su zona, días y peso actual; con dinero solo si `conDinero`. */
export async function cargarAnimales(tx: Tx, empresaId: string, conDinero: boolean, hoy: string): Promise<AnimalCargado[]> {
  const animales = (await tx.query<{ id: string; arete: string; tipo: string; sexo: string | null; raza: string | null; estado: AnimalCargado['estado']; fecha_ingreso: string; peso_ingreso_kg: number; cd: boolean | null; iv: boolean | null }>(
    `select id, arete, tipo, sexo, raza, estado, fecha_ingreso, peso_ingreso_kg, cd, iv from animales where empresa_id = $1`, [empresaId])).rows;
  const zonas = new Map((await tx.query<{ id: string; nombre: string }>(`select id, nombre from zonas where empresa_id = $1`, [empresaId])).rows
    .map((z) => [z.id, z.nombre]));
  const movs = await cargarMovimientos(tx, empresaId);
  const donde = ubicacionActual(movs, hoy);
  const salida = new Map<string, string>();
  for (const m of movs) {
    if ((m.motivo === 'venta' || m.motivo === 'muerte') && m.fecha <= hoy && (salida.get(m.animalId) ?? '') < m.fecha) salida.set(m.animalId, m.fecha);
  }
  const pesas = new Map<string, { fecha: string; pesoKg: number }[]>();
  for (const p of (await tx.query<{ animal_id: string; fecha: string; peso_kg: number }>(
    `select pl.animal_id, p.fecha, pl.peso_kg from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
      where pl.empresa_id = $1 and p.fecha <= $2`, [empresaId, hoy])).rows) {
    pesas.set(p.animal_id, [...(pesas.get(p.animal_id) ?? []), { fecha: p.fecha, pesoKg: p.peso_kg }]);
  }

  let compras = new Map<string, { total: number; precioKg: number }>();
  let costos = new Map<string, number>();
  let precios: PrecioMercado[] = [];
  let subastas: PrecioSubasta[] = [];
  if (conDinero) {
    compras = new Map((await tx.query<{ animal_id: string; total_compra: number; precio_kg: number }>(
      `select animal_id, total_compra, precio_kg from compra_lineas where empresa_id = $1`, [empresaId])).rows
      .map((c) => [c.animal_id, { total: c.total_compra, precioKg: c.precio_kg }]));
    costos = new Map((await tx.query<{ animal_id: string; total: number }>(
      `select animal_id, sum(monto) as total from costos_animal where empresa_id = $1 group by animal_id`, [empresaId])).rows
      .map((c) => [c.animal_id, c.total]));
    precios = await cargarPreciosMercado(tx, empresaId);
    subastas = await cargarPreciosSubasta(tx, empresaId, sumarDias(hoy, -DIAS_VIGENCIA_SUBASTA), hoy);
  }

  return animales
    .map((a): AnimalCargado => {
      const ganancia = gananciaPeso({ fecha: a.fecha_ingreso, pesoKg: a.peso_ingreso_kg }, pesas.get(a.id) ?? []);
      const zonaId = a.estado === 'en_finca' ? donde.get(a.id) ?? null : null;
      const fin = a.estado === 'en_finca' ? hoy : salida.get(a.id) ?? hoy;
      const base: AnimalCargado = {
        id: a.id, arete: a.arete, tipo: a.tipo, sexo: a.sexo, raza: a.raza, categoriaSubasta: categoriaDeAnimal(a), estado: a.estado, fechaIngreso: a.fecha_ingreso, pesoIngresoKg: a.peso_ingreso_kg,
        pesoActualKg: ganancia.pesoActualKg, zonaId, zona: zonaId ? zonas.get(zonaId) ?? null : null,
        diasEnFinca: diasEntre(a.fecha_ingreso, fin), ganancia, cd: a.cd, iv: a.iv,
      };
      if (!conDinero) return base;
      const compra = compras.get(a.id) ?? { total: 0, precioKg: 0 };
      return {
        ...base,
        totalCompra: compra.total,
        precioKgCompra: compra.precioKg,
        costos: costos.get(a.id) ?? 0,
        precioMercado: precioDeMercado(precioMercadoVigente({ id: a.id, tipo: a.tipo, precioKgCompra: compra.precioKg }, precios), base, subastas, hoy),
      };
    })
    .sort((x, y) => x.arete.localeCompare(y.arete, 'es', { numeric: true }));
}
