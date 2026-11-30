import { TOPE_IA_POR_DEFECTO } from '../dominio/alta-finca.js';
import { redondear2 } from '../calculos/numeros.js';
import { cargarLotes } from '../dominio/ventas.js';
import { ErrorFinca } from '../errores.js';
import type { Tx } from '../tipos.js';

/**
 * Migración de la app vieja de BIV (respaldo JSON de exportar.js) a la base nueva. Corre como el sistema, en una
 * sola transacción, y devuelve una tabla de paridad para comparar con la app vieja. No borra ni cambia el respaldo.
 */

type SiNo = string | boolean | null | undefined;
export interface AnimalViejo { id: string; estado?: string; fecha: string; subasta?: string; arete: string; tipo: string; color?: string; peso: number; precioKg: number; monto?: number; flete?: number; totalCompra: number; cd?: SiNo; iv?: SiNo; obs?: string }
export interface VentaVieja {
  id: string; loteId: string; animalId: string; fechaVenta: string; subastaVenta?: string; nLiquidacion?: string; camioneroSalida?: string; arete: string; idVenta?: string;
  tipo: string; color?: string; fechaCompra: string; origen?: string; pesoCompra: number; pesoVenta: number; precioKgCompra: number; precioKg: number; montoVenta: number;
  totalCompra: number; comision: number; adelanto: number; fleteVenta?: number; gastoFinca?: number; ganNeta: number; obs?: string;
}
export interface DefuncionVieja { id: string; animalId: string; arete: string; tipo: string; color?: string; subasta?: string; fechaCompra: string; peso: number; precioKg: number; totalCompra: number; fechaMuerte: string; lugar?: string; motivo?: string; obs?: string }
export interface GastoViejo { id: string; animalId: string; arete: string; fecha: string; paca?: number; alimento?: number; empleado?: number; total: number }
export interface PesajeViejo { id: string; animalId: string; fecha: string; peso: number; nota?: string }
export interface RespaldoGbiv {
  animales: AnimalViejo[]; gastos: GastoViejo[]; ventas: VentaVieja[]; defunciones: DefuncionVieja[]; pesajes?: PesajeViejo[];
  ubicaciones?: { zoneId: string; animals: string[] }[];
}
export interface Paridad { campo: string; appVieja: number; nueva: number; ok: boolean }

/** Las zonas de la app vieja (`ZONES` de nucleo.js), por su id viejo. */
export const ZONAS_VIEJAS: [string, string, string][] = [
  ['chiquero', 'Chiquero', 'corral'], ['centro', 'Centro', 'corral'], ['chilimate', 'Chilimate', 'corral'],
  ['corral_peq', 'Corral Pequeño', 'corral'], ['romana', 'Romana', 'corral'], ['corralon', 'Corralón', 'corral'], ['embudo', 'Embudo', 'corral'],
  ['panama_af', 'Panamá Afuera', 'potrero'], ['panama_ad', 'Panamá Adentro', 'potrero'], ['bajo1', 'Bajo 1', 'potrero'], ['bajo2', 'Bajo 2', 'potrero'],
];

/**
 * Lo que la migración no adivina: un animal de la lista que no está «En Finca» o un monto que viene como texto
 * («36.000» puede ser 36 o 36 000). Si hay algo así, no se migra nada y se dice qué revisar.
 */
function revisarRespaldo(r: RespaldoGbiv): void {
  const problemas: string[] = [];
  for (const a of r.animales) {
    if (a.estado !== undefined && a.estado.trim().toLowerCase() !== 'en finca') problemas.push(`${a.arete} tiene estado «${a.estado}» en la lista de animales`);
  }
  const revisar = (registro: object, campos: string[], que: string) => {
    for (const c of campos) {
      const v = (registro as Record<string, unknown>)[c];
      if (v === undefined || v === null || v === '' || typeof v === 'number') continue;
      problemas.push(`${c} del ${que} no es un número («${String(v)}»)`);
    }
  };
  for (const a of r.animales) revisar(a, ['peso', 'precioKg', 'monto', 'flete', 'totalCompra'], `animal ${a.arete}`);
  for (const v of r.ventas) revisar(v, ['pesoCompra', 'pesoVenta', 'precioKgCompra', 'precioKg', 'montoVenta', 'totalCompra', 'comision', 'adelanto', 'fleteVenta', 'gastoFinca', 'ganNeta'], `vendido ${v.arete}`);
  for (const d of r.defunciones) revisar(d, ['peso', 'precioKg', 'totalCompra'], `muerto ${d.arete}`);
  for (const g of r.gastos) revisar(g, ['paca', 'alimento', 'empleado', 'total'], `gasto del ${g.fecha} (arete ${g.arete})`);
  for (const p of r.pesajes ?? []) revisar(p, ['peso'], `pesaje del ${p.fecha}`);
  if (problemas.length) throw new ErrorFinca(`No se migró nada; revise el respaldo: ${problemas.join('; ')}.`);
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const siNo = (v: SiNo) => v === true || /^s[ií]/i.test(String(v ?? '').trim());
const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const suma = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + n(f(x)), 0);

interface Compra { fecha: string; subasta: string | null; peso: number; precioKg: number; totalCompra: number; flete?: number; tipo: string; arete: string; color?: string; cd?: SiNo; iv?: SiNo; obs?: string }

export async function migrarBiv(tx: Tx, empresaId: string, r: RespaldoGbiv): Promise<{ resumen: Record<string, number>; paridad: Paridad[] }> {
  revisarRespaldo(r);
  const hay = (await tx.query<{ n: number }>(`select count(*)::int as n from animales where empresa_id = $1`, [empresaId])).rows[0].n;
  if (hay > 0) throw new ErrorFinca(`La finca ya tiene datos (${hay} animales): no se migró nada.`);

  // Zonas: las de la app vieja que falten, por nombre.
  const zonas = new Map((await tx.query<{ id: string; nombre: string }>(`select id, nombre from zonas where empresa_id = $1`, [empresaId])).rows.map((z) => [z.nombre, z.id]));
  for (const [, nombre, tipo] of ZONAS_VIEJAS) {
    if (!zonas.has(nombre)) {
      zonas.set(nombre, (await tx.query<{ id: string }>(`insert into zonas (empresa_id, nombre, tipo) values ($1, $2, $3) returning id`, [empresaId, nombre, tipo])).rows[0].id);
    }
  }
  const zonaDeAnimal = new Map<string, string>();
  for (const u of r.ubicaciones ?? []) {
    const nombre = ZONAS_VIEJAS.find(([id]) => id === u.zoneId)?.[1];
    const zid = nombre ? zonas.get(nombre) : undefined;
    if (zid) for (const a of u.animals ?? []) zonaDeAnimal.set(String(a), zid);
  }

  const compras = new Map<string, string>();
  async function compraDe(fecha: string, subasta: string | null): Promise<string> {
    const k = `${fecha}|${subasta ?? ''}`;
    if (!compras.has(k)) {
      compras.set(k, (await tx.query<{ id: string }>(`insert into compras (empresa_id, fecha, subasta, obs) values ($1, $2, $3, 'Migrada de la app vieja') returning id`,
        [empresaId, fecha, subasta])).rows[0].id);
    }
    return compras.get(k)!;
  }

  /** Crea el animal con su compra, su línea de compra y su ingreso. */
  async function crearAnimal(c: Compra, estado: 'en_finca' | 'vendido' | 'muerto', zonaId: string | null): Promise<string> {
    const compraId = await compraDe(c.fecha, c.subasta);
    const id = (await tx.query<{ id: string }>(
      `insert into animales (empresa_id, arete, tipo, color, compra_id, fecha_ingreso, peso_ingreso_kg, subasta_origen, cd, iv, estado, obs)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
      [empresaId, String(c.arete ?? '').trim(), c.tipo, texto(c.color), compraId, c.fecha, n(c.peso), c.subasta, siNo(c.cd), siNo(c.iv), estado, texto(c.obs)])).rows[0].id;
    const total = n(c.totalCompra);
    // El flete de la compra: el que trae el respaldo, o lo que sobra del total sobre peso × precio.
    const flete = c.flete !== undefined ? n(c.flete) : Math.max(0, redondear2(total - Math.round(n(c.peso) * n(c.precioKg))));
    await tx.query(`insert into compra_lineas (empresa_id, animal_id, precio_kg, monto, flete, total_compra) values ($1, $2, $3, $4, $5, $6)`,
      [empresaId, id, n(c.precioKg), redondear2(total - flete), flete, total]);
    await tx.query(`insert into movimientos (empresa_id, animal_id, fecha, zona_destino_id, motivo) values ($1, $2, $3, $4, 'ingreso')`, [empresaId, id, c.fecha, zonaId]);
    return id;
  }

  const nuevo = new Map<string, string>(); // id viejo → id nuevo
  const salidas: { id: string; arete: string; desde: string; hasta: string }[] = [];

  // La app vieja permitía dos animales en finca con el mismo arete; la nueva no. El segundo pasa con -B (-C…) y una
  // nota para que el dueño revise el arete: no se pierde ninguno.
  const ingresoEnFinca = new Map(r.animales.map((a) => [a.id, a.fecha]));
  const usados = new Set<string>();
  let aretesRepetidos = 0;
  for (const a of r.animales) {
    const original = String(a.arete ?? '').trim();
    let arete = original;
    let obs = a.obs;
    if (original && usados.has(original.toUpperCase())) {
      aretesRepetidos++;
      for (let i = 1; usados.has(arete.toUpperCase()); i++) arete = `${original}-${String.fromCharCode(65 + i)}`;
      obs = `En la app vieja tenía el arete ${original}, igual que otro animal en finca: revise el arete.${texto(a.obs) ? ` · ${texto(a.obs)}` : ''}`;
    }
    if (arete) usados.add(arete.toUpperCase());
    nuevo.set(a.id, await crearAnimal({ ...a, arete, obs, subasta: texto(a.subasta) }, 'en_finca', zonaDeAnimal.get(a.id) ?? null));
  }

  // Ventas por lote (la app vieja saca de la lista a los vendidos: se crean desde la venta).
  const lotes = new Map<string, VentaVieja[]>();
  for (const v of r.ventas) lotes.set(v.loteId, [...(lotes.get(v.loteId) ?? []), v]);
  for (const vs of lotes.values()) {
    const monto = suma(vs, (v) => v.montoVenta);
    const comision = suma(vs, (v) => v.comision);
    const loteId = (await tx.query<{ id: string }>(
      `insert into ventas_lotes (empresa_id, fecha, subasta, comision_pct, adelanto, n_liquidacion, camionero, estado)
       values ($1, $2, $3, $4, $5, $6, $7, 'liquidado') returning id`,
      [empresaId, vs[0].fechaVenta, texto(vs[0].subastaVenta), monto > 0 ? redondear2((comision / monto) * 100) : 0, suma(vs, (v) => v.adelanto),
        texto(vs[0].nLiquidacion), texto(vs[0].camioneroSalida)])).rows[0].id;
    for (const v of vs) {
      const id = await crearAnimal({ fecha: v.fechaCompra, subasta: texto(v.origen), peso: v.pesoCompra, precioKg: v.precioKgCompra, totalCompra: v.totalCompra,
        tipo: v.tipo, arete: v.arete, color: v.color }, 'vendido', null);
      nuevo.set(v.animalId, id);
      await tx.query(`insert into ventas (empresa_id, lote_id, animal_id, id_venta, peso_venta_kg, precio_kg, flete, obs) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [empresaId, loteId, id, texto(v.idVenta), n(v.pesoVenta), n(v.precioKg), n(v.fleteVenta), texto(v.obs)]);
      await tx.query(`insert into movimientos (empresa_id, animal_id, fecha, zona_origen_id, zona_destino_id, motivo) values ($1, $2, $3, null, null, 'venta')`,
        [empresaId, id, v.fechaVenta]);
      salidas.push({ id, arete: String(v.arete).trim(), desde: v.fechaCompra, hasta: v.fechaVenta });
    }
  }

  for (const d of r.defunciones) {
    const id = await crearAnimal({ fecha: d.fechaCompra, subasta: texto(d.subasta), peso: d.peso, precioKg: d.precioKg, totalCompra: d.totalCompra,
      tipo: d.tipo, arete: d.arete, color: d.color }, 'muerto', null);
    nuevo.set(d.animalId, id);
    await tx.query(`insert into defunciones (empresa_id, animal_id, fecha, lugar, motivo, obs) values ($1, $2, $3, $4, $5, $6)`,
      [empresaId, id, d.fechaMuerte, texto(d.lugar), texto(d.motivo), texto(d.obs)]);
    await tx.query(`insert into movimientos (empresa_id, animal_id, fecha, zona_origen_id, zona_destino_id, motivo) values ($1, $2, $3, null, null, 'muerte')`,
      [empresaId, id, d.fechaMuerte]);
    salidas.push({ id, arete: String(d.arete).trim(), desde: d.fechaCompra, hasta: d.fechaMuerte });
  }

  // Gastos por animal: uno por categoría. Se cargan al animal por su id viejo, o (vendidos y muertos, que la app
  // vieja recrea con otro id) por arete dentro de su estadía. Si no aparece el animal, quedan como gasto general.
  let generales = 0;
  for (const g of r.gastos) {
    // La app vieja a veces deja el gasto pegado al animal en finca que heredó el arete de uno ya vendido: si el gasto es
    // anterior a su ingreso y otro con ese arete estaba en la finca esa fecha, el gasto es de ese otro.
    const porId = nuevo.get(g.animalId);
    const ingreso = ingresoEnFinca.get(g.animalId);
    const enEstadia = salidas.find((s) => s.arete === String(g.arete).trim() && g.fecha >= s.desde && g.fecha <= s.hasta)?.id;
    const dueno = (porId && (!ingreso || g.fecha >= ingreso) ? porId : enEstadia ?? porId) ?? null;
    if (!dueno) generales++;
    for (const categoria of ['paca', 'alimento', 'empleado'] as const) {
      const monto = n(g[categoria]);
      if (monto <= 0) continue;
      const gastoId = (await tx.query<{ id: string }>(
        `insert into gastos (empresa_id, fecha, categoria, descripcion, monto, asignacion) values ($1, $2, $3, $4, $5, $6) returning id`,
        [empresaId, g.fecha, categoria, `App vieja · arete ${g.arete}`, monto, dueno ? 'animales' : 'general'])).rows[0].id;
      if (dueno) {
        await tx.query(`insert into costos_animal (empresa_id, animal_id, fecha, concepto, monto, gasto_id) values ($1, $2, $3, 'gasto', $4, $5)`,
          [empresaId, dueno, g.fecha, monto, gastoId]);
      }
    }
  }

  // Pesas: una sesión por fecha.
  const porFecha = new Map<string, PesajeViejo[]>();
  for (const p of r.pesajes ?? []) if (nuevo.has(p.animalId) && n(p.peso) > 0) porFecha.set(p.fecha, [...(porFecha.get(p.fecha) ?? []), p]);
  for (const [fecha, ps] of porFecha) {
    const notas = [...new Set(ps.map((p) => texto(p.nota)).filter(Boolean))];
    const pid = (await tx.query<{ id: string }>(`insert into pesajes (empresa_id, fecha, nota) values ($1, $2, $3) returning id`,
      [empresaId, fecha, ['App vieja', ...notas].join(' · ')])).rows[0].id;
    for (const p of ps) {
      await tx.query(`insert into pesaje_lineas (empresa_id, pesaje_id, animal_id, peso_kg) values ($1, $2, $3, $4)`, [empresaId, pid, nuevo.get(p.animalId), n(p.peso)]);
    }
  }

  const paridad = await calcularParidad(tx, empresaId, r);
  return {
    resumen: { animales: nuevo.size, aretesRepetidos, compras: compras.size, lotes: lotes.size, gastos: r.gastos.length, gastosSinAnimal: generales, pesajes: porFecha.size },
    paridad,
  };
}

/** Cuánto puede diferir la ganancia neta solo por redondear el porcentaje de comisión. */
export const toleranciaGanancia = (r: RespaldoGbiv): number => 0.00005 * suma(r.ventas, (v) => v.montoVenta) + r.ventas.length;

async function calcularParidad(tx: Tx, empresaId: string, r: RespaldoGbiv): Promise<Paridad[]> {
  const q = async (sql: string) => Number((await tx.query<{ v: number }>(sql, [empresaId])).rows[0].v ?? 0);
  const cuenta = (estado: string) => q(`select count(*)::int as v from animales where empresa_id = $1 and estado = '${estado}'`);
  const exacto = (campo: string, appVieja: number, nueva: number): Paridad =>
    ({ campo, appVieja: redondear2(appVieja), nueva: redondear2(nueva), ok: Math.abs(appVieja - nueva) < 0.01 });
  const gananciaNueva = (await cargarLotes(tx, empresaId)).reduce((s, l) => s + l.liquidacion.neto, 0);
  const gananciaVieja = suma(r.ventas, (v) => v.ganNeta);
  return [
    exacto('Animales en finca', r.animales.length, await cuenta('en_finca')),
    exacto('Vendidos', r.ventas.length, await cuenta('vendido')),
    exacto('Muertos', r.defunciones.length, await cuenta('muerto')),
    exacto('Kilos de compra', suma(r.animales, (a) => a.peso) + suma(r.ventas, (v) => v.pesoCompra) + suma(r.defunciones, (d) => d.peso),
      await q(`select coalesce(sum(peso_ingreso_kg), 0)::float as v from animales where empresa_id = $1`)),
    exacto('Inversión en finca', suma(r.animales, (a) => a.totalCompra),
      await q(`select coalesce(sum(l.total_compra), 0)::float as v from compra_lineas l join animales a on a.id = l.animal_id where a.empresa_id = $1 and a.estado = 'en_finca'`)),
    // Una pesa de un animal que no aparece, o con peso 0, no se migra: que se note.
    exacto('Líneas de pesa', (r.pesajes ?? []).length,
      await q(`select count(*)::int as v from pesaje_lineas where empresa_id = $1`)),
    exacto('Total de gastos', suma(r.gastos, (g) => g.total), await q(`select coalesce(sum(monto), 0)::float as v from gastos where empresa_id = $1`)),
    exacto('Total de ventas', suma(r.ventas, (v) => v.montoVenta),
      await q(`select coalesce(sum(round(peso_venta_kg * precio_kg)), 0)::float as v from ventas where empresa_id = $1`)),
    // La comisión se guarda como porcentaje del lote con 2 decimales y se reparte igual: puede diferir hasta 0,005 % de lo
    // vendido (el redondeo del porcentaje) más un colón por venta. Más que eso es un error de la migración.
    { campo: 'Ganancia neta de las ventas', appVieja: redondear2(gananciaVieja), nueva: redondear2(gananciaNueva),
      ok: Math.abs(gananciaVieja - gananciaNueva) <= toleranciaGanancia(r) },
  ];
}

/**
 * La finca donde se migra: la de `empresa` (tiene que existir) o una nueva con el nombre `crear` (si ya hay una con ese
 * nombre, no crea otra: así correr la migración dos veces no deja dos BIV). Con `dueno` (correo), esa cuenta queda como
 * dueña de la finca para poder entrar.
 */
export async function empresaParaMigrar(tx: Tx, o: { empresa?: string; crear?: string; region?: string; dueno?: string }): Promise<string> {
  let id: string;
  if (o.empresa) {
    const f = (await tx.query<{ id: string }>(`select id from empresas where id::text = $1`, [o.empresa])).rows[0];
    if (!f) throw new ErrorFinca(`No existe la finca ${o.empresa}.`);
    id = f.id;
  } else if (o.crear) {
    const ya = (await tx.query<{ id: string }>(`select id from empresas where lower(trim(nombre)) = lower(trim($1))`, [o.crear])).rows[0];
    if (ya) throw new ErrorFinca(`Ya existe una finca llamada ${o.crear} (${ya.id}). Para migrar en esa, use --empresa ${ya.id}.`);
    id = (await tx.query<{ id: string }>(`insert into empresas (nombre, region, tope_ia_usd) values ($1, $2, $3) returning id`, [o.crear, o.region ?? 'zona_norte', TOPE_IA_POR_DEFECTO])).rows[0].id;
  } else throw new ErrorFinca('Diga en qué finca: --empresa <id> o --crear "Nombre".');
  if (o.dueno) {
    const u = (await tx.query<{ id: string }>(`select id from auth.users where lower(email) = lower(trim($1))`, [o.dueno])).rows[0];
    if (!u) throw new ErrorFinca(`No hay una cuenta con el correo ${o.dueno}. Créela primero en Supabase (Authentication → Users).`);
    await tx.query(`insert into miembros (empresa_id, usuario_id, rol) values ($1, $2, 'dueno')
                    on conflict (empresa_id, usuario_id) do update set rol = 'dueno'`, [id, u.id]);
  }
  return id;
}
