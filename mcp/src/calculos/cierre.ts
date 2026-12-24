import { diasEntre, type Mov } from './ganado.js';
import { redondear2 } from './numeros.js';

// Cierre de un lote vendido: cuánto ganó cada animal en kilos, cuánto costó cada kilo ganado, cuánto alimento del mixer
// se comió por kilo ganado (conversión) y cuánto dejó la venta. La ganancia es la misma de la liquidación (liquidarLote):
// aquí solo se reparte y se explica, nunca se calcula otra distinta.

const DIA_MS = 86_400_000;
const siguiente = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + DIA_MS).toISOString().slice(0, 10);

/**
 * Los días entre `desde` (incluido) y `hasta` (sin incluir) en que el animal estaba en alguna de esas zonas, con la misma
 * regla de la mezcla del mixer: cuenta lo movido ese mismo día y, después de la venta o la muerte, ya no está en ninguna.
 */
export function diasEnZonas(movs: Mov[], zonas: Set<string>, desde: string, hasta: string): string[] {
  const orden = [...movs].sort((a, b) => (a.fecha === b.fecha ? a.orden.localeCompare(b.orden) : a.fecha.localeCompare(b.fecha)));
  const dias: string[] = [];
  let zona: string | null = null;
  let salio = false;
  let i = 0;
  for (let dia = desde; dia < hasta; dia = siguiente(dia)) {
    for (; i < orden.length && orden[i].fecha <= dia; i++) {
      const m = orden[i];
      if (salio) continue;
      if (m.motivo === 'venta' || m.motivo === 'muerte') { zona = null; salio = true; } else zona = m.zonaDestinoId;
    }
    if (zona !== null && zonas.has(zona)) dias.push(dia);
  }
  return dias;
}

/** Lo que salió en una mezcla del mixer: cabezas de ese día y cada insumo con su unidad y la cantidad de todo el estabulado. */
export interface MezclaDelDia {
  cabezas: number;
  lineas: { insumo: string; unidad: string; cantidad: number }[];
}

export interface ComidaAnimal {
  /** Kilos de lo que va en kilos en la receta (lo demás no tiene peso anotado). */
  kg: number;
  /** Lo que no va en kilos (pacas, sacos, litros): se dice aparte, nunca se suma como kilos. */
  otras: { insumo: string; unidad: string; cantidad: number }[];
  /** Días que estuvo en el estabulado. */
  diasEstabulado: number;
  /** De esos, los que tienen mezcla del mixer aplicada (no anulada). */
  diasConMixer: number;
}

/** Lo que comió del mixer un animal: su parte (cantidad ÷ cabezas) de la mezcla de cada día que estuvo en el estabulado. */
export function comidaDelMixer(diasEstabulado: string[], mezclas: Map<string, MezclaDelDia>): ComidaAnimal {
  let kg = 0;
  let conMixer = 0;
  const otras = new Map<string, { insumo: string; unidad: string; cantidad: number }>();
  for (const dia of diasEstabulado) {
    const m = mezclas.get(dia);
    if (!m || m.cabezas <= 0) continue;
    conMixer++;
    for (const l of m.lineas) {
      const parte = l.cantidad / m.cabezas;
      if (l.unidad === 'kg') kg += parte;
      else {
        const o = otras.get(l.insumo) ?? { insumo: l.insumo, unidad: l.unidad, cantidad: 0 };
        o.cantidad += parte;
        otras.set(l.insumo, o);
      }
    }
  }
  return {
    kg: redondear2(kg),
    otras: [...otras.values()].map((o) => ({ ...o, cantidad: redondear2(o.cantidad) })).sort((a, b) => a.insumo.localeCompare(b.insumo)),
    diasEstabulado: diasEstabulado.length,
    diasConMixer: conMixer,
  };
}

/** Peso de entrada más bajo que se cree: menos que eso suele ser un precio por cabeza anotado como 1 kg. */
export const PESO_MINIMO_KG = 20;

/**
 * De dónde sale el peso con que se empieza a medir lo que ganó el animal:
 * - ingreso: el peso y la fecha con que entró (compra o carga el mismo día que entró);
 * - carga: se cargó con cargar_inventario después de entrar a la finca: el peso anotado ese día y desde ese día;
 * - app_vieja: migrado de la app vieja, con el peso de su compra (monto ÷ ₡/kg) porque la ficha traía otro;
 * - pesa: migrado de la app vieja con el peso de entrada igual a su última pesa: desde esa pesa.
 */
export type OrigenPeso = 'ingreso' | 'carga' | 'app_vieja' | 'pesa';

export interface PuntoDePartida {
  fecha: string;
  pesoKg: number;
  origen: OrigenPeso;
}

export interface DatosPartida {
  fechaIngreso: string;
  pesoIngresoKg: number;
  fechaVenta: string;
  /** Cargado con cargar_inventario: sin compra ni línea de compra. */
  cargado: boolean;
  /** El día (en Costa Rica) en que se guardó el animal. */
  fechaCarga: string;
  /** Migrado de la app vieja (su compra dice «Migrada de la app vieja»). */
  migrado: boolean;
  lineaCompra: { monto: number; precioKg: number } | null;
  /** Sus pesas, de cualquier fecha. */
  pesas: { fecha: string; pesoKg: number }[];
}

/**
 * Desde cuándo y con qué peso se mide lo que ganó el animal (kilos, kg por día, costo por kilo y conversión).
 * `cargar_inventario` guarda la fecha en que el animal entró a la finca, pero el peso del día en que se carga; la app
 * vieja guardaba en la ficha su último peso. Con eso se cuenta desde donde de verdad se conoce el peso, o no se cuenta.
 */
export function puntoDePartida(d: DatosPartida): { partida: PuntoDePartida | null; sinPartida: string | null } {
  const ingreso: PuntoDePartida = { fecha: d.fechaIngreso, pesoKg: d.pesoIngresoKg, origen: 'ingreso' };
  if (d.cargado) {
    if (d.fechaCarga <= d.fechaIngreso) return { partida: ingreso, sinPartida: null };
    if (d.fechaCarga >= d.fechaVenta) {
      return { partida: null, sinPartida: 'se cargó con cargar_inventario el día de la venta o después: no hay un peso de antes' };
    }
    return { partida: { fecha: d.fechaCarga, pesoKg: d.pesoIngresoKg, origen: 'carga' }, sinPartida: null };
  }
  if (d.migrado) {
    const l = d.lineaCompra;
    const deCompra = l && l.precioKg > 0 ? redondear2(l.monto / l.precioKg) : null;
    if (deCompra !== null && Math.abs(deCompra - d.pesoIngresoKg) >= 0.5) return { partida: { ...ingreso, pesoKg: deCompra, origen: 'app_vieja' }, sinPartida: null };
    const ultima = d.pesas.filter((p) => p.fecha > d.fechaIngreso && p.fecha < d.fechaVenta).sort((a, b) => a.fecha.localeCompare(b.fecha)).pop();
    if (ultima && Math.abs(ultima.pesoKg - d.pesoIngresoKg) < 0.5) return { partida: { fecha: ultima.fecha, pesoKg: ultima.pesoKg, origen: 'pesa' }, sinPartida: null };
  }
  return { partida: ingreso, sinPartida: null };
}

export interface DatosCierreAnimal {
  arete: string;
  tipo: string;
  fechaIngreso: string;
  fechaVenta: string;
  /** El peso de partida (ver puntoDePartida). */
  pesoIngresoKg: number;
  /** Desde cuándo se mide lo que ganó; por defecto, la fecha de ingreso. */
  desde?: string;
  origenPeso?: OrigenPeso;
  /** Por qué no hay peso de partida (entonces no se mide lo que ganó). */
  sinPartida?: string | null;
  /** Costos en finca desde `desde` (para el costo por kilo ganado); por defecto, todos. */
  costosDesde?: number;
  pesoVentaKg: number;
  totalCompra: number;
  /** Todos los costos que se le cargaron en la finca (los mismos de la liquidación). */
  costos: number;
  /** De esos costos, lo que fue alimento del mixer. */
  alimento: number;
  comida: ComidaAnimal;
  /** Su parte de la liquidación del lote (liquidarLote). */
  liquidacion: { monto: number; comision: number; adelanto: number; flete: number; neto: number };
}

export interface CierreAnimal {
  arete: string;
  tipo: string;
  /** Días en finca (del ingreso a la venta): para la ganancia por día. */
  dias: number;
  /** Desde cuándo se miden los kilos, el costo por kilo y la conversión, y cuántos días son. */
  desde: string;
  diasMedidos: number;
  origenPeso: OrigenPeso;
  sinPartida: string | null;
  pesoIngresoKg: number | null;
  pesoVentaKg: number | null;
  kgGanados: number | null;
  kgPorDia: number | null;
  compra: number;
  alimento: number;
  otrosCostos: number;
  costosFinca: number;
  /** Los costos en finca desde `desde` (los que cuentan para el costo por kilo ganado). */
  costosDesde: number;
  /** Costos en finca desde `desde` (sin la compra) ÷ kilos ganados. */
  costoKgGanado: number | null;
  /** Kilos de alimento del mixer (solo lo que va en kilos); null si nunca estuvo en el estabulado. */
  alimentoKg: number | null;
  alimentoOtras: ComidaAnimal['otras'];
  /** Kilos de alimento ÷ kilos ganados; null si no se puede calcular de forma honesta (ver sinConversion). */
  conversion: number | null;
  sinConversion: string | null;
  diasEstabulado: number;
  ingreso: number;
  comision: number;
  adelanto: number;
  flete: number;
  ganancia: number;
  gananciaPorDia: number | null;
  sinCompra: boolean;
}

/** Por qué no se puede dar la conversión de un animal (null si sí se puede). */
export function motivoSinConversion(
  a: { dias: number; kgGanados: number | null; diasEstabulado: number; diasConMixer: number; alimentoKg: number },
): string | null {
  if (a.kgGanados === null) return 'faltan los pesos';
  if (a.kgGanados <= 0) return 'no ganó peso';
  if (a.diasEstabulado === 0) return 'no estuvo en el estabulado (el pasto no se pesa)';
  if (a.diasEstabulado < a.dias) return `pasó ${a.dias - a.diasEstabulado} ${a.dias - a.diasEstabulado === 1 ? 'día' : 'días'} fuera del estabulado (el pasto no se pesa)`;
  if (a.diasConMixer < a.diasEstabulado) {
    const faltan = a.diasEstabulado - a.diasConMixer;
    return `${faltan} ${faltan === 1 ? 'día' : 'días'} en el estabulado sin mezcla del mixer aplicada`;
  }
  if (a.alimentoKg <= 0) return 'la receta no lleva nada en kilos';
  return null;
}

export function cierreAnimal(d: DatosCierreAnimal): CierreAnimal {
  const dias = diasEntre(d.fechaIngreso, d.fechaVenta);
  const desde = d.desde ?? d.fechaIngreso;
  const diasMedidos = diasEntre(desde, d.fechaVenta);
  const sinPartida = d.sinPartida
    ?? (d.pesoIngresoKg > 0 && d.pesoIngresoKg < PESO_MINIMO_KG ? `el peso de entrada (${String(d.pesoIngresoKg).replace('.', ',')} kg) no parece real` : null);
  const pesoIngresoKg = sinPartida === null && d.pesoIngresoKg > 0 ? d.pesoIngresoKg : null;
  const pesoVentaKg = d.pesoVentaKg > 0 ? d.pesoVentaKg : null;
  const kgGanados = pesoIngresoKg !== null && pesoVentaKg !== null ? redondear2(pesoVentaKg - pesoIngresoKg) : null;
  const alimento = redondear2(d.alimento);
  const costosFinca = redondear2(d.costos);
  const costosDesde = redondear2(d.costosDesde ?? d.costos);
  const alimentoKg = d.comida.diasEstabulado > 0 ? d.comida.kg : null;
  const sinConversion = motivoSinConversion({ dias: diasMedidos, kgGanados, diasEstabulado: d.comida.diasEstabulado, diasConMixer: d.comida.diasConMixer, alimentoKg: d.comida.kg });
  return {
    arete: d.arete,
    tipo: d.tipo,
    dias,
    desde,
    diasMedidos,
    origenPeso: d.origenPeso ?? 'ingreso',
    sinPartida,
    pesoIngresoKg,
    pesoVentaKg,
    kgGanados,
    kgPorDia: kgGanados !== null && diasMedidos > 0 ? redondear2(kgGanados / diasMedidos) : null,
    compra: redondear2(d.totalCompra),
    alimento,
    otrosCostos: redondear2(costosFinca - alimento),
    costosFinca,
    costosDesde,
    costoKgGanado: kgGanados !== null && kgGanados > 0 ? redondear2(costosDesde / kgGanados) : null,
    alimentoKg,
    alimentoOtras: d.comida.otras,
    conversion: sinConversion === null ? redondear2(d.comida.kg / kgGanados!) : null,
    sinConversion,
    diasEstabulado: d.comida.diasEstabulado,
    ingreso: d.liquidacion.monto,
    comision: d.liquidacion.comision,
    adelanto: d.liquidacion.adelanto,
    flete: d.liquidacion.flete,
    ganancia: d.liquidacion.neto,
    gananciaPorDia: dias > 0 ? redondear2(d.liquidacion.neto / dias) : null,
    sinCompra: d.totalCompra <= 0,
  };
}

export interface TotalesCierre {
  cabezas: number;
  diasPromedio: number | null;
  /** Animales con peso de entrada y de venta (los únicos que cuentan para los kilos ganados). */
  conPesos: number;
  pesoIngresoKg: number;
  pesoVentaKg: number;
  kgGanados: number | null;
  kgPorDia: number | null;
  compra: number;
  alimento: number;
  otrosCostos: number;
  costosFinca: number;
  /** Los costos que entran en el costo por kilo: de los que tienen los dos pesos, desde su punto de partida. */
  costosMedidos: number;
  costoKgGanado: number | null;
  alimentoKg: number;
  /** Animales a los que se les pudo sacar la conversión. */
  conConversion: number;
  conversion: number | null;
  ingreso: number;
  comision: number;
  adelanto: number;
  flete: number;
  ganancia: number;
  gananciaPorCabeza: number | null;
  /** Ganancia ÷ días-animal: lo que dejó cada cabeza por cada día en finca. */
  gananciaPorDia: number | null;
}

/**
 * Totales del lote. Los kilos y el costo por kilo ganado se sacan solo con los animales que tienen los dos pesos (cada uno
 * desde su punto de partida); la conversión, solo con los que la tienen. La venta y la ganancia son las de la liquidación del lote (iguales a historial_ventas).
 */
export function totalesCierre(
  animales: CierreAnimal[],
  liquidacion: { monto: number; comision: number; adelanto: number; flete: number; neto: number },
): TotalesCierre {
  const suma = (xs: CierreAnimal[], f: (a: CierreAnimal) => number) => redondear2(xs.reduce((s, a) => s + f(a), 0));
  const n = animales.length;
  const conPesos = animales.filter((a) => a.kgGanados !== null);
  const kgGanados = conPesos.length ? suma(conPesos, (a) => a.kgGanados!) : null;
  const diasConPesos = conPesos.reduce((s, a) => s + a.diasMedidos, 0);
  const costosConPesos = suma(conPesos, (a) => a.costosDesde);
  const conConversion = animales.filter((a) => a.conversion !== null);
  const kgConversion = suma(conConversion, (a) => a.kgGanados!);
  const diasTotal = animales.reduce((s, a) => s + a.dias, 0);
  return {
    cabezas: n,
    diasPromedio: n ? redondear2(diasTotal / n) : null,
    conPesos: conPesos.length,
    pesoIngresoKg: suma(conPesos, (a) => a.pesoIngresoKg!),
    pesoVentaKg: suma(conPesos, (a) => a.pesoVentaKg!),
    kgGanados,
    kgPorDia: kgGanados !== null && diasConPesos > 0 ? redondear2(kgGanados / diasConPesos) : null,
    compra: suma(animales, (a) => a.compra),
    alimento: suma(animales, (a) => a.alimento),
    otrosCostos: suma(animales, (a) => a.otrosCostos),
    costosFinca: suma(animales, (a) => a.costosFinca),
    costosMedidos: costosConPesos,
    costoKgGanado: kgGanados !== null && kgGanados > 0 ? redondear2(costosConPesos / kgGanados) : null,
    alimentoKg: suma(animales, (a) => a.alimentoKg ?? 0),
    conConversion: conConversion.length,
    conversion: kgConversion > 0 ? redondear2(suma(conConversion, (a) => a.alimentoKg!) / kgConversion) : null,
    ingreso: liquidacion.monto,
    comision: liquidacion.comision,
    adelanto: liquidacion.adelanto,
    flete: liquidacion.flete,
    ganancia: liquidacion.neto,
    gananciaPorCabeza: n ? redondear2(liquidacion.neto / n) : null,
    gananciaPorDia: diasTotal > 0 ? redondear2(liquidacion.neto / diasTotal) : null,
  };
}

export interface PromedioLotes {
  lotes: number;
  kgPorDia: number | null;
  costoKgGanado: number | null;
  conversion: number | null;
  gananciaPorCabeza: number | null;
  gananciaPorDia: number | null;
}

/** Promedio simple de los lotes (cada lote pesa igual); un dato que un lote no tiene no cuenta para ese promedio. */
export function promedioLotes(lotes: TotalesCierre[]): PromedioLotes {
  const prom = (f: (t: TotalesCierre) => number | null) => {
    const xs = lotes.map(f).filter((x): x is number => x !== null);
    return xs.length ? redondear2(xs.reduce((s, x) => s + x, 0) / xs.length) : null;
  };
  return {
    lotes: lotes.length,
    kgPorDia: prom((t) => t.kgPorDia),
    costoKgGanado: prom((t) => t.costoKgGanado),
    conversion: prom((t) => t.conversion),
    gananciaPorCabeza: prom((t) => t.gananciaPorCabeza),
    gananciaPorDia: prom((t) => t.gananciaPorDia),
  };
}
