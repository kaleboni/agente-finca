import { diasEntre } from '../calculos/ganado.js';
import { redondear2 } from '../calculos/numeros.js';
import { cargarLotes } from '../dominio/ventas.js';
import { fecha } from '../herramientas/formato.js';
import type { Tx } from '../tipos.js';
import type { Hoja } from './xlsx.js';

/**
 * Las exportaciones a Excel de la app vieja (ganadera-biv/public/js/exportar.js), armadas desde la base nueva.
 * Mismas hojas y columnas; cambios por el modelo nuevo: los gastos van por categoría (Paca, Alimento, Empleado, Otros)
 * y el "Gasto Finca" de cada animal es su libro de costos (gastos repartidos + alimento del estabulado).
 * Fechas como dd/mm/aaaa. Corre como el usuario: la RLS ya decide qué puede ver.
 */
export type Exportacion = 'ingreso' | 'gastos' | 'ventas' | 'salidas' | 'defunciones' | 'todo';

const siNo = (v: boolean | null) => (v === null ? '' : v ? 'Sí' : 'No');
const f = (iso: string | null) => (iso ? fecha(iso) : '');
const suma = (filas: (string | number)[][], col: number) => redondear2(filas.reduce((s, r) => s + (typeof r[col] === 'number' ? (r[col] as number) : 0), 0));

interface AnimalCompra {
  id: string; arete: string; tipo: string; color: string | null; obs: string | null; estado: string; cd: boolean | null; iv: boolean | null;
  fechaIngreso: string; pesoKg: number; subasta: string | null; precioKg: number; monto: number; flete: number; totalCompra: number; costos: number;
}

async function animalesConCompra(tx: Tx, empresaId: string): Promise<AnimalCompra[]> {
  return (await tx.query<AnimalCompra>(
    `select a.id, a.arete, a.tipo, a.color, a.obs, a.estado, a.cd, a.iv, to_char(a.fecha_ingreso, 'YYYY-MM-DD') as "fechaIngreso",
            a.peso_ingreso_kg::float8 as "pesoKg", coalesce(c.subasta, a.subasta_origen) as subasta,
            coalesce(cl.precio_kg, 0)::float8 as "precioKg", coalesce(cl.monto, 0)::float8 as monto,
            coalesce(cl.flete, 0)::float8 as flete, coalesce(cl.total_compra, 0)::float8 as "totalCompra",
            coalesce((select sum(x.monto) from costos_animal x where x.empresa_id = a.empresa_id and x.animal_id = a.id), 0)::float8 as costos
       from animales a
       left join compra_lineas cl on cl.empresa_id = a.empresa_id and cl.animal_id = a.id
       left join compras c on c.empresa_id = a.empresa_id and c.id = a.compra_id
      where a.empresa_id = $1 order by a.fecha_ingreso, a.arete`, [empresaId])).rows;
}

function hojaIngreso(animales: AnimalCompra[]): Hoja {
  const filas = animales.filter((a) => a.estado === 'en_finca').map((a) => [
    f(a.fechaIngreso), a.subasta ?? '', a.arete, a.tipo, a.color ?? '', a.pesoKg, a.precioKg, a.monto, a.flete, a.totalCompra,
    siNo(a.cd), siNo(a.iv), a.obs ?? '', 'En Finca',
  ]);
  return {
    nombre: 'Registro Ingreso', titulo: 'Registro de Ingreso de Animales',
    encabezados: ['Fecha Compra', 'Subasta', 'ID', 'Tipo', 'Color', 'Peso (kg)', '₡/Kg', 'Monto Animal', 'Flete', 'Total Compra', 'CD', 'IV', 'Observaciones', 'Estado'],
    anchos: [13, 18, 8, 12, 12, 11, 11, 14, 11, 14, 6, 6, 20, 11],
    filas, totales: ['', '', '', '', '', 'TOTALES:', '', suma(filas, 7), '', suma(filas, 9), '', '', '', ''],
  };
}

const CATEGORIA: Record<string, string> = {
  paca: 'Paca', alimento: 'Alimento', empleado: 'Empleado', veterinario: 'Veterinario', combustible: 'Combustible', mantenimiento: 'Mantenimiento', otro: 'Otro',
};

async function hojaGastos(tx: Tx, empresaId: string): Promise<Hoja> {
  const gastos = (await tx.query<{ fecha: string; categoria: string; monto: number; asignacion: string; zona: string | null; aretes: string | null }>(
    `select to_char(g.fecha, 'YYYY-MM-DD') as fecha, g.categoria, g.monto::float8 as monto, g.asignacion, z.nombre as zona,
            (select string_agg(a.arete, ', ' order by a.arete) from costos_animal c join animales a on a.id = c.animal_id
              where c.empresa_id = g.empresa_id and c.gasto_id = g.id) as aretes
       from gastos g left join zonas z on z.empresa_id = g.empresa_id and z.id = g.zona_id
      where g.empresa_id = $1 order by g.fecha, g.creado_en`, [empresaId])).rows;
  const filas: (string | number)[][] = gastos.map((g) => {
    const asignado = g.asignacion === 'general' ? 'General' : g.asignacion === 'zona' ? (g.zona ?? 'Zona') : (g.aretes ?? 'Animales');
    const col = (c: string) => (g.categoria === c ? g.monto : 0);
    const otros = ['paca', 'alimento', 'empleado'].includes(g.categoria) ? 0 : g.monto;
    return [f(g.fecha), asignado, CATEGORIA[g.categoria] ?? g.categoria, col('paca'), col('alimento'), col('empleado'), otros, g.monto];
  });
  const totales = ['', '', 'TOTAL GENERAL:', suma(filas, 3), suma(filas, 4), suma(filas, 5), suma(filas, 6), suma(filas, 7)];
  const porAnimal = (await tx.query<{ arete: string; tipo: string; gastos: number; alimento: number }>(
    `select a.arete, a.tipo,
            coalesce(sum(c.monto) filter (where c.concepto = 'gasto'), 0)::float8 as gastos,
            coalesce(sum(c.monto) filter (where c.concepto = 'alimento_estabulado'), 0)::float8 as alimento
       from costos_animal c join animales a on a.id = c.animal_id
      where c.empresa_id = $1 group by a.arete, a.tipo order by a.arete`, [empresaId])).rows;
  if (porAnimal.length) {
    filas.push(['', '', '', '', '', '', '', '']);
    filas.push(['RESUMEN POR ANIMAL', 'Arete', 'Tipo', 'Gastos (₡)', 'Alimento estabulado (₡)', '', '', 'Total (₡)']);
    for (const p of porAnimal) filas.push(['', p.arete, p.tipo, p.gastos, p.alimento, '', '', redondear2(p.gastos + p.alimento)]);
  }
  return {
    nombre: 'Gastos Finca', titulo: 'Gastos de Finca',
    encabezados: ['Fecha', 'Asignado a', 'Categoría', 'Paca (₡)', 'Alimento (₡)', 'Empleado (₡)', 'Otros (₡)', 'Total (₡)'],
    anchos: [13, 20, 14, 13, 13, 13, 13, 13], filas: gastos.length || porAnimal.length ? filas : [], totales,
  };
}

interface FilaVenta {
  fechaVenta: string; subasta: string; arete: string; tipo: string; color: string; fechaCompra: string; origen: string; dias: number;
  pesoCompra: number; pesoVenta: number; precioKgCompra: number; precioKgVenta: number; monto: number; totalCompra: number;
  comision: number; adelanto: number; flete: number; costos: number; ganancia: number; obs: string;
}

async function ventas(tx: Tx, empresaId: string, animales: AnimalCompra[]): Promise<FilaVenta[]> {
  const porId = new Map(animales.map((a) => [a.id, a]));
  return (await cargarLotes(tx, empresaId)).flatMap((l) => l.ventas.map((v, i) => {
    const q = l.liquidacion.porAnimal[i];
    const a = porId.get(v.animalId);
    return {
      fechaVenta: l.fecha, subasta: l.subasta ?? '', arete: v.arete, tipo: v.tipo, color: a?.color ?? '', fechaCompra: v.fechaIngreso,
      origen: a?.subasta ?? '', dias: diasEntre(v.fechaIngreso, l.fecha), pesoCompra: v.pesoCompraKg, pesoVenta: v.pesoVentaKg,
      precioKgCompra: v.precioKgCompra, precioKgVenta: v.precioKg, monto: q.monto, totalCompra: v.totalCompra, comision: q.comision,
      adelanto: q.adelanto, flete: v.flete, costos: v.costos, ganancia: q.neto, obs: v.obs ?? '',
    };
  }));
}

function hojaVentas(vs: FilaVenta[]): Hoja {
  const filas = vs.map((v) => [f(v.fechaVenta), v.subasta, v.arete, v.tipo, v.color, f(v.fechaCompra), v.origen, v.dias, v.pesoCompra, v.pesoVenta,
    v.precioKgCompra, v.precioKgVenta, v.monto, v.totalCompra, v.comision, v.adelanto, v.flete, v.costos, v.ganancia, v.obs]);
  return {
    nombre: 'Registro Ventas', titulo: 'Registro de Ventas',
    encabezados: ['Fecha Venta', 'Subasta Venta', 'ID', 'Tipo', 'Color', 'Fecha Compra', 'Origen', 'Días Finca', 'Peso Compra', 'Peso Venta',
      '₡/Kg Compra', '₡/Kg Venta', 'Monto Venta', 'Total Compra', 'Comisión', 'Adelanto', 'Flete Venta', 'Gasto Finca', 'Ganancia Neta', 'Obs'],
    anchos: [13, 16, 8, 11, 11, 13, 16, 10, 12, 12, 11, 11, 11, 11, 14, 14, 12, 12, 12, 16],
    filas,
    totales: ['', '', '', '', '', '', '', 'TOTALES:', '', suma(filas, 9), '', '', suma(filas, 12), suma(filas, 13), suma(filas, 14), suma(filas, 15),
      suma(filas, 16), suma(filas, 17), suma(filas, 18), ''],
  };
}

function hojaSalidas(vs: FilaVenta[]): Hoja {
  const filas = [...vs].sort((a, b) => b.fechaVenta.localeCompare(a.fechaVenta)).map((v) => [f(v.fechaCompra), v.origen, f(v.fechaVenta), v.subasta,
    v.arete, v.tipo, v.color, v.pesoCompra, v.pesoVenta, v.precioKgCompra, v.precioKgVenta, v.totalCompra, v.monto, v.ganancia, v.obs]);
  return {
    nombre: 'Registro Salidas', titulo: 'Registro de Salidas (Animales Vendidos)',
    encabezados: ['Fecha Compra', 'Subasta Compra', 'Fecha Venta', 'Subasta Venta', 'ID', 'Tipo', 'Color', 'Peso Compra', 'Peso Venta',
      '₡/Kg Compra', '₡/Kg Venta', 'Total Compra', 'Monto Venta', 'Ganancia Neta', 'Obs'],
    anchos: [13, 16, 13, 16, 8, 11, 11, 12, 12, 11, 11, 11, 11, 14, 14],
    filas,
    totales: ['', '', '', '', '', '', 'TOTALES:', '', suma(filas, 8), '', '', suma(filas, 11), suma(filas, 12), suma(filas, 13), ''],
  };
}

async function hojaDefunciones(tx: Tx, empresaId: string, animales: AnimalCompra[]): Promise<Hoja> {
  const porId = new Map(animales.map((a) => [a.id, a]));
  const muertes = (await tx.query<{ animalId: string; fecha: string; lugar: string | null; motivo: string | null; obs: string | null }>(
    `select animal_id as "animalId", to_char(fecha, 'YYYY-MM-DD') as fecha, lugar, motivo, obs from defunciones
      where empresa_id = $1 order by fecha desc`, [empresaId])).rows;
  const filas = muertes.flatMap((d) => {
    const a = porId.get(d.animalId);
    if (!a) return [];
    return [[f(d.fecha), a.arete, a.tipo, a.color ?? '', a.subasta ?? '', f(a.fechaIngreso), a.pesoKg, a.totalCompra, d.lugar ?? '', d.motivo ?? '',
      diasEntre(a.fechaIngreso, d.fecha), a.costos, redondear2(a.totalCompra + a.costos), d.obs ?? a.obs ?? '']];
  });
  return {
    nombre: 'Defunciones', titulo: 'Registro de Defunciones',
    encabezados: ['Fecha Muerte', 'ID', 'Tipo', 'Color', 'Subasta Compra', 'Fecha Compra', 'Peso', 'Total Compra', 'Lugar', 'Motivo', 'Días Finca',
      'Gasto Finca', 'Pérdida Total', 'Obs'],
    anchos: [13, 8, 11, 11, 16, 13, 10, 14, 12, 20, 10, 12, 14, 18],
    filas, totales: ['', '', '', '', '', '', '', 'TOTALES:', '', '', '', '', suma(filas, 12), ''],
  };
}

/** Las hojas de una exportación. `hoy` queda para exportaciones con fecha de corte (por ahora todas son al día). */
export async function hojasDe(tx: Tx, empresaId: string, tipo: Exportacion, _hoy: string): Promise<Hoja[]> {
  const animales = await animalesConCompra(tx, empresaId);
  const necesitaVentas = tipo === 'ventas' || tipo === 'salidas' || tipo === 'todo';
  const vs = necesitaVentas ? await ventas(tx, empresaId, animales) : [];
  switch (tipo) {
    case 'ingreso': return [hojaIngreso(animales)];
    case 'gastos': return [await hojaGastos(tx, empresaId)];
    case 'ventas': return [hojaVentas(vs)];
    case 'salidas': return [hojaSalidas(vs)];
    case 'defunciones': return [await hojaDefunciones(tx, empresaId, animales)];
    default: return [hojaIngreso(animales), await hojaGastos(tx, empresaId), hojaVentas(vs), hojaSalidas(vs), await hojaDefunciones(tx, empresaId, animales)];
  }
}

/** Lo que dice el agente cuando no hay filas (como el "Sin datos para exportar" de la app vieja). */
export const SIN_DATOS: Record<Exclude<Exportacion, 'todo'>, string> = {
  ingreso: 'No hay animales en finca para exportar.', gastos: 'No hay gastos para exportar.', ventas: 'No hay ventas para exportar.',
  salidas: 'No hay salidas para exportar.', defunciones: 'No hay defunciones para exportar.',
};
