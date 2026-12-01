import { buscarAnimalPorArete, normalizarArete } from '../herramientas/comun.js';
import { diasEntre } from '../calculos/ganado.js';
import { redondear2 } from '../calculos/numeros.js';
import { ErrorFinca } from '../errores.js';
import { fecha } from '../herramientas/formato.js';
import type { Tx } from '../tipos.js';

export interface PesoAnimal {
  arete: string;
  pesoKg: number;
  anteriorKg: number;
  diferenciaKg: number;
  kgDia: number | null;
}

export interface PesaRegistrada {
  pesajeId: string;
  fecha: string;
  pesos: PesoAnimal[];
  promedioKg: number;
}

interface Linea { id: string; arete: string; pesoKg: number }

/** Diferencia de cada animal con su pesa anterior a `fechaPesa` (o con su ingreso). */
async function compararConAnterior(tx: Tx, empresaId: string, fechaPesa: string, lineas: Linea[]): Promise<PesoAnimal[]> {
  const ingresos = new Map((await tx.query<{ id: string; fecha_ingreso: string; peso_ingreso_kg: number }>(
    `select id, fecha_ingreso, peso_ingreso_kg from animales where empresa_id = $1 and id = any($2)`,
    [empresaId, lineas.map((l) => l.id)])).rows.map((a) => [a.id, { fecha: a.fecha_ingreso, pesoKg: Number(a.peso_ingreso_kg) }]));
  const previas = new Map((await tx.query<{ animal_id: string; fecha: string; peso_kg: number }>(
    `select distinct on (pl.animal_id) pl.animal_id, p.fecha, pl.peso_kg from pesaje_lineas pl join pesajes p on p.id = pl.pesaje_id
      where pl.empresa_id = $1 and pl.animal_id = any($2) and p.fecha < $3
      order by pl.animal_id, p.fecha desc, p.creado_en desc`,
    [empresaId, lineas.map((l) => l.id), fechaPesa])).rows.map((p) => [p.animal_id, { fecha: p.fecha, pesoKg: Number(p.peso_kg) }]));
  return lineas.map((l) => {
    const anterior = previas.get(l.id) ?? ingresos.get(l.id)!;
    const diferenciaKg = redondear2(l.pesoKg - anterior.pesoKg);
    const dias = diasEntre(anterior.fecha, fechaPesa);
    return { arete: l.arete, pesoKg: l.pesoKg, anteriorKg: anterior.pesoKg, diferenciaKg, kgDia: dias > 0 ? redondear2(diferenciaKg / dias) : null };
  });
}

const resumen = (pesajeId: string, fechaPesa: string, pesos: PesoAnimal[]): PesaRegistrada =>
  ({ pesajeId, fecha: fechaPesa, pesos, promedioKg: redondear2(pesos.reduce((s, p) => s + p.pesoKg, 0) / pesos.length) });

/**
 * Registra una sesión de pesa (todo o nada): cada arete tiene que ser un animal en finca con ingreso no posterior
 * a la fecha, sin repetirse. Con `clave` (la manga del teléfono), la misma clave otra vez devuelve la pesa ya
 * guardada en vez de duplicarla.
 */
export async function registrarPesa(tx: Tx, empresaId: string, args: {
  fecha: string; zonaId?: string | null; nota?: string | null; clave?: string; pesos: { arete: string; pesoKg: number }[];
}): Promise<PesaRegistrada & { repetida: boolean }> {
  if (args.clave) {
    const previa = await pesaPorClave(tx, empresaId, args.clave);
    if (previa) return { ...previa, repetida: true };
  }
  // Pocas consultas aunque se pesen cientos de animales: los animales se leen de una vez.
  const candidatos = (await tx.query<{ id: string; arete: string; estado: string; fecha_ingreso: string }>(
    `select id, arete, estado, fecha_ingreso from animales
      where empresa_id = $1 and arete <> '' and upper(arete) = any($2)
      order by (estado = 'en_finca') desc, fecha_ingreso desc, creado_en desc`,
    [empresaId, args.pesos.map((p) => normalizarArete(p.arete))])).rows;
  const porArete = new Map<string, (typeof candidatos)[number]>();
  for (const c of candidatos) if (!porArete.has(c.arete.toUpperCase())) porArete.set(c.arete.toUpperCase(), c);
  const problemas: string[] = [];
  const lineas: Linea[] = [];
  const vistos = new Set<string>();
  for (const p of args.pesos) {
    const clave = normalizarArete(p.arete);
    if (vistos.has(clave)) {
      problemas.push(`${p.arete} viene repetido`);
      continue;
    }
    vistos.add(clave);
    // Sin el arete completo, se acepta el final ("el 9413") si solo un animal en finca termina así.
    const a = porArete.get(clave) ?? await buscarAnimalPorArete(tx, empresaId, p.arete).catch((e: Error) => {
      problemas.push(e.message.replace(/\.$/, ''));
      return undefined;
    });
    if (!a) continue;
    else if (a.estado !== 'en_finca') problemas.push(`${p.arete} no está en finca`);
    else if (args.fecha < a.fecha_ingreso) problemas.push(`la fecha es anterior al ingreso de ${p.arete} (${fecha(a.fecha_ingreso)})`);
    else lineas.push({ id: a.id, arete: a.arete, pesoKg: p.pesoKg });
  }
  if (problemas.length) throw new ErrorFinca(`No se guardó la pesa: ${problemas.join('; ')}.`);
  const pesos = await compararConAnterior(tx, empresaId, args.fecha, lineas);
  const pesajeId = (await tx.query<{ id: string }>(
    `insert into pesajes (empresa_id, fecha, zona_id, nota, clave_cliente) values ($1, $2, $3, $4, $5) returning id`,
    [empresaId, args.fecha, args.zonaId ?? null, args.nota ?? null, args.clave ?? null])).rows[0].id;
  await tx.query(
    `insert into pesaje_lineas (empresa_id, pesaje_id, animal_id, peso_kg)
     select $1, $2, animal, peso from unnest($3::uuid[], $4::numeric[]) as l(animal, peso)`,
    [empresaId, pesajeId, lineas.map((l) => l.id), lineas.map((l) => l.pesoKg)]);
  return { ...resumen(pesajeId, args.fecha, pesos), repetida: false };
}

/** La pesa ya guardada con esa clave del teléfono, con sus diferencias recalculadas; null si no hay. */
export async function pesaPorClave(tx: Tx, empresaId: string, clave: string): Promise<PesaRegistrada | null> {
  const p = (await tx.query<{ id: string; fecha: string }>(
    `select id, fecha from pesajes where empresa_id = $1 and clave_cliente = $2`, [empresaId, clave])).rows[0];
  if (!p) return null;
  const lineas = (await tx.query<{ id: string; arete: string; peso_kg: number }>(
    `select a.id, a.arete, pl.peso_kg from pesaje_lineas pl join animales a on a.id = pl.animal_id
      where pl.empresa_id = $1 and pl.pesaje_id = $2 order by pl.id`, [empresaId, p.id])).rows
    .map((l) => ({ id: l.id, arete: l.arete, pesoKg: Number(l.peso_kg) }));
  return resumen(p.id, p.fecha, await compararConAnterior(tx, empresaId, p.fecha, lineas));
}
