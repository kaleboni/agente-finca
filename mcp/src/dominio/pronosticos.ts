import { avisosLleganAlPeso, pesoVentaDe, pronosticoAnimal, type AnimalPronostico, type PesoVenta } from '../calculos/pronosticos.js';
import type { Tx } from '../tipos.js';
import { cargarAnimales } from './cargar.js';

export interface AnimalConZona extends AnimalPronostico {
  zonaId: string | null;
}

/** Los pesos de venta de la finca: el de toda la finca (tipo null) y los que tenga por tipo de animal. */
export async function pesosVentaDe(tx: Tx, empresaId: string): Promise<PesoVenta[]> {
  return (await tx.query<{ tipo: string | null; clave: string; peso_kg: number; aviso_dias: number }>(
    `select tipo, clave, peso_kg, aviso_dias from pesos_venta where empresa_id = $1 order by clave`, [empresaId])).rows
    .map((p) => ({ tipo: p.tipo, clave: p.clave, pesoKg: Number(p.peso_kg), avisoDias: p.aviso_dias }));
}

/**
 * El pronóstico de cada animal en finca que tenga peso de venta (el de su tipo o el de la finca), con su zona de hoy.
 * Sin plata: la usan el peón, los avisos y el resumen. `sinPeso`: tipos de animales en finca que no tienen peso de venta.
 */
export async function pronosticosDeEmpresa(tx: Tx, empresaId: string, hoy: string): Promise<{ pesos: PesoVenta[]; animales: AnimalConZona[]; sinPeso: string[] }> {
  const pesos = await pesosVentaDe(tx, empresaId);
  const enFinca = (await cargarAnimales(tx, empresaId, false, hoy)).filter((a) => a.estado === 'en_finca');
  const pesas = new Map<string, { fecha: string; pesoKg: number }[]>();
  for (const p of (await tx.query<{ animal_id: string; fecha: string; peso_kg: number }>(
    `select pl.animal_id, p.fecha, pl.peso_kg from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
      where pl.empresa_id = $1 and p.fecha <= $2 order by p.fecha, p.creado_en`, [empresaId, hoy])).rows) {
    pesas.set(p.animal_id, [...(pesas.get(p.animal_id) ?? []), { fecha: p.fecha, pesoKg: Number(p.peso_kg) }]);
  }
  const animales: AnimalConZona[] = [];
  const sinPeso = new Set<string>();
  for (const a of enFinca) {
    const peso = pesoVentaDe(a.tipo, pesos);
    if (!peso) {
      sinPeso.add(a.tipo);
      continue;
    }
    const serie = [{ fecha: a.fechaIngreso, pesoKg: Number(a.pesoIngresoKg) }, ...(pesas.get(a.id) ?? [])];
    animales.push({
      id: a.id, arete: a.arete, tipo: a.tipo, zona: a.zona, zonaId: a.zonaId, avisoDias: peso.avisoDias,
      pronostico: pronosticoAnimal(serie, peso.pesoKg, hoy),
    });
  }
  return { pesos, animales, sinPeso: [...sinPeso].sort() };
}

/** Los avisos de las 6 a. m. de los animales que llegan al peso, uno por zona (los que no tienen zona, juntos). */
export async function avisosVentaDeEmpresa(tx: Tx, empresaId: string, hoy: string) {
  const { animales } = await pronosticosDeEmpresa(tx, empresaId, hoy);
  const zonas = new Map<string, { zonaId: string; zona: string; animales: AnimalConZona[] }>();
  for (const a of animales) {
    const id = a.zonaId ?? 'sin-zona';
    const z = zonas.get(id) ?? { zonaId: id, zona: a.zona ?? 'Sin zona', animales: [] };
    z.animales.push(a);
    zonas.set(id, z);
  }
  return avisosLleganAlPeso([...zonas.values()].sort((x, y) => x.zona.localeCompare(y.zona)));
}
