import { createHash } from 'node:crypto';
import { avisosPara, calcularAvisos, type Aviso, type EntradaAvisos } from '../calculos/avisos.js';
import { precioActualizado, rentabilidad } from '../calculos/dinero.js';
import { epoca, estadoZonas } from '../calculos/ganado.js';
import { avisosVerde, bajadasDeVerde, DIAS_PROMEDIO } from '../calculos/ndvi.js';
import { redondear2 } from '../calculos/numeros.js';
import { sumarDias } from '../calculos/retiro.js';
import { sugerencias } from '../calculos/recordatorios.js';
import { avisosLoteEnRetiro, avisosSaleDeRetiro, retiroDe, type RetiroAnimal } from '../calculos/retiro.js';
import { avisosCampo, DIAS_SIN_PESAR } from '../calculos/salud.js';
import { regionDe } from '../herramientas/ganado.js';
import { estadoInsumos } from '../herramientas/insumos.js';
import type { Tx } from '../tipos.js';
import { cargarAnimales, cargarMovimientos, type AnimalCargado } from './cargar.js';
import { costoCabezaDiaEstabulado } from './estabulado.js';
import { verdeDeEmpresa } from './ndvi.js';
import { avisosVentaDeEmpresa } from './pronosticos.js';
import { retirosDeEmpresa } from './retiro.js';
import { estadoPlanesDeEmpresa, hallazgosAbiertos, sinPesar } from './salud.js';

/** Precio actualizado como la app vieja: precio de mercado propio o ya pesado. */
export const actualizado = (a: AnimalCargado) => precioActualizado(a.precioMercado?.fuente ?? 'compra', a.ganancia.gananciaUltimaKg !== null);

/** Valor de mercado y ganancia de un animal hoy. */
export const gananciaDe = (a: AnimalCargado, hoy: string) => rentabilidad({
  totalCompra: a.totalCompra ?? 0, costos: a.costos ?? 0, pesoKg: a.pesoActualKg, precioMercadoKg: a.precioMercado?.precioKg ?? 0, fechaIngreso: a.fechaIngreso,
}, hoy);

const promedio = (xs: number[]) => (xs.length ? redondear2(xs.reduce((s, x) => s + x, 0) / xs.length) : null);

/**
 * Los avisos de la finca hoy (los mismos de la herramienta `avisos`), más las sugerencias del estabulado y la época.
 * `episodios`: para avisos de zona, desde cuándo dura la situación (`zona_lista:<zonaId>` → libreDesde,
 * `rotar_zona:<zonaId>` → ocupadaDesde; `ndvi_bajo:<zonaId>` → el día de la imagen); los recordatorios usan eso para no repetir el mismo aviso.
 */
export async function avisosDeEmpresa(tx: Tx, empresaId: string, hoy: string, conDinero: boolean): Promise<{ avisos: Aviso[]; episodios: Map<string, string> }> {
  const enFinca = (await cargarAnimales(tx, empresaId, conDinero, hoy)).filter((a) => a.estado === 'en_finca');
  const region = await regionDe(tx, empresaId);
  const potreros = (await tx.query<{ id: string; nombre: string; descanso_lluviosa_dias: number; descanso_seca_dias: number; ocupacion_max_dias: number | null }>(
    `select id, nombre, descanso_lluviosa_dias, descanso_seca_dias, ocupacion_max_dias from zonas
      where empresa_id = $1 and activa and tipo = 'potrero' order by nombre`, [empresaId])).rows;
  const estados = estadoZonas(await cargarMovimientos(tx, empresaId), potreros.map((z) => z.id), hoy);
  const entrada: EntradaAvisos = {
    region,
    animales: enFinca.map((a) => ({
      id: a.id, arete: a.arete, diasEnFinca: a.diasEnFinca, zonaId: a.zonaId,
      ganancia: conDinero && actualizado(a) ? gananciaDe(a, hoy).ganancia : null,
      precioActualizado: conDinero ? actualizado(a) : true,
    })),
    zonas: potreros.map((z, i) => ({ estado: estados[i], nombre: z.nombre, descansoLluviosaDias: z.descanso_lluviosa_dias, descansoSecaDias: z.descanso_seca_dias, ocupacionMaxDias: z.ocupacion_max_dias })),
    insumos: (await estadoInsumos(tx, empresaId, hoy, false)).map((i) => ({ id: i.id, nombre: i.insumo, diasQueAlcanza: i.diasQueAlcanza, avisoDias: i.avisoDias })),
    // Todas las que sigan sin costo, sin importar la fecha: el aviso dura hasta que se anote el costo.
    mezclasIncompletas: conDinero ? (await tx.query<{ fecha: string; sin_costo: string[] }>(
      `select fecha, sin_costo from mezclas where empresa_id = $1 and not anulada and cardinality(sin_costo) > 0 and fecha <= $2 order by fecha`,
      [empresaId, hoy])).rows.map((m) => ({ fecha: m.fecha, sinCosto: m.sin_costo })) : [],
  };

  // Sugerencias: el estabulado contra lo que engordan sus animales, y potreros listos en época lluviosa.
  const estabulado = new Set((await tx.query<{ id: string }>(
    `select id from zonas where empresa_id = $1 and tipo = 'estabulado'`, [empresaId])).rows.map((z) => z.id));
  const adentro = enFinca.filter((a) => a.zonaId !== null && estabulado.has(a.zonaId));
  const costoCabezaDia = conDinero && adentro.length ? await costoCabezaDiaEstabulado(tx, empresaId, hoy) : null;
  const objetivo = (i: number) => (epoca(region, hoy) === 'seca' ? potreros[i].descanso_seca_dias : potreros[i].descanso_lluviosa_dias);
  const potrerosListos = potreros.filter((_, i) => estados[i].diasDescanso !== null && estados[i].diasDescanso! >= objetivo(i)).map((z) => z.nombre);
  const extra = sugerencias({
    region, hoy, potrerosListos,
    estabulado: adentro.length ? {
      cabezas: adentro.length,
      costoCabezaDia,
      gananciaKgDia: promedio(adentro.map((a) => a.ganancia.kgDiaTotal).filter((x): x is number => x !== null)),
      precioKg: conDinero ? promedio(adentro.map((a) => a.precioMercado?.precioKg).filter((x): x is number => typeof x === 'number')) : null,
    } : null,
  });

  const episodios = new Map<string, string>();
  potreros.forEach((z, i) => {
    if (estados[i].libreDesde) episodios.set(`zona_lista:${z.id}`, estados[i].libreDesde!);
    if (estados[i].ocupadaDesde) episodios.set(`rotar_zona:${z.id}`, estados[i].ocupadaDesde!);
  });
  // Tiempo de retiro: quiénes quedan libres esta semana y, para quien ve plata, lotes que el dueño mandó con animales en retiro.
  const retiro = await retirosDeEmpresa(tx, empresaId, hoy);
  const saleDeRetiro = avisosSaleDeRetiro(enFinca.map((a) => ({ id: a.id, arete: a.arete, retiro: retiroDe(retiro, a.id) })), hoy);
  // Un aviso por fecha, pero el episodio lleva la finca y quiénes salen ese día: si después se suma otro animal a una fecha ya
  // avisada, sale un aviso nuevo con todos (antes el nuevo nunca se avisaba), y quien está en dos fincas recibe el de cada una.
  for (const a of saleDeRetiro) {
    const ids = enFinca.filter((x) => retiroDe(retiro, x.id).estado === 'en_retiro' && retiroDe(retiro, x.id).libreDesde === a.refId)
      .map((x) => x.id).sort();
    const huella = createHash('sha256').update([empresaId, ...ids].join(',')).digest('hex').slice(0, 12);
    episodios.set(`sale_de_retiro:${a.refId}`, `${a.refId}:${huella}`);
  }
  const loteEnRetiro = conDinero ? avisosLoteEnRetiro(await lotesForzados(tx, empresaId, retiro)) : [];
  // Animales que llegan al peso de venta (si la finca lo configuró): uno por zona, una vez por semana.
  const venta = await avisosVentaDeEmpresa(tx, empresaId, hoy);
  const campo = avisosCampo({
    animales: enFinca.map((a) => ({ id: a.id, arete: a.arete, diasEnFinca: a.diasEnFinca, kgDiaTotal: a.ganancia.kgDiaTotal, gananciaUltimaKg: a.ganancia.gananciaUltimaKg, pesoActualKg: a.pesoActualKg })),
    sinPesar: await sinPesar(tx, empresaId, hoy, DIAS_SIN_PESAR),
    planes: await estadoPlanesDeEmpresa(tx, empresaId, hoy),
    hallazgos: await hallazgosAbiertos(tx, empresaId),
  });
  // Índice verde del satélite: potreros que perdieron verde contra su propio promedio (o toda la finca a la vez).
  const verde = await verdeDeEmpresa(tx, empresaId, hoy, sumarDias(hoy, -(DIAS_PROMEDIO + 20)));
  const deVerde = avisosVerde(empresaId, bajadasDeVerde(potreros.filter((z) => verde.has(z.id)).map((z) => ({ zonaId: z.id, nombre: z.nombre, verde: verde.get(z.id)! })), hoy));
  for (const [k, v] of deVerde.episodios) episodios.set(k, v);
  return { avisos: avisosPara([...calcularAvisos(entrada, hoy), ...campo, ...saleDeRetiro, ...loteEnRetiro, ...venta, ...deVerde.avisos, ...extra], conDinero), episodios };
}

/** Lotes que siguen en subasta y que el dueño mandó con animales en retiro, con el estado de retiro de hoy de esos animales. */
async function lotesForzados(tx: Tx, empresaId: string, retiro: Map<string, RetiroAnimal>) {
  const filas = (await tx.query<{ id: string; fecha: string; subasta: string; motivo: string; animal_id: string; arete: string }>(
    `select l.id, l.fecha, l.subasta, l.retiro_forzado as motivo, v.animal_id, a.arete
       from ventas_lotes l join ventas v on v.lote_id = l.id join animales a on a.id = v.animal_id
      where l.empresa_id = $1 and l.retiro_forzado is not null and l.estado = 'en_subasta' order by l.fecha, a.arete`, [empresaId])).rows;
  const lotes = new Map<string, { id: string; fecha: string; subasta: string; motivo: string; animales: { arete: string; retiro: RetiroAnimal }[] }>();
  for (const f of filas) {
    const l = lotes.get(f.id) ?? { id: f.id, fecha: f.fecha, subasta: f.subasta, motivo: f.motivo, animales: [] };
    l.animales.push({ arete: f.arete, retiro: retiroDe(retiro, f.animal_id) });
    lotes.set(f.id, l);
  }
  return [...lotes.values()];
}
