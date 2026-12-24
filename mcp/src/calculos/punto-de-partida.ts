import type { Pesada } from './ganado.js';
import { redondear2 } from './numeros.js';
import { sumarDias } from './retiro.js';

// Desde cuándo y con qué peso se mide lo que engorda un animal. Lo usan el cierre del lote (kilos ganados, costo por kilo,
// conversión), el pronóstico de venta, los avisos de «llegan al peso» y vender o seguir engordando (el ritmo de engorde).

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

/** Lo que se sabe de cómo llegó el animal a la app (ver origenesDePeso en dominio/punto-de-partida). */
export interface OrigenAnimal {
  /** Cargado con cargar_inventario: sin compra ni línea de compra. */
  cargado: boolean;
  /** El día (en Costa Rica) en que se guardó el animal. */
  fechaCarga: string;
  /** Migrado de la app vieja (su compra dice «Migrada de la app vieja»). */
  migrado: boolean;
  lineaCompra: { monto: number; precioKg: number } | null;
}

export interface DatosPartida extends OrigenAnimal {
  fechaIngreso: string;
  pesoIngresoKg: number;
  /** Hasta cuándo se mide (sin incluir): el día de la venta en el cierre. */
  hasta: string;
  /** Sus pesas, de cualquier fecha. */
  pesas: Pesada[];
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
    if (d.fechaCarga >= d.hasta) {
      return { partida: null, sinPartida: 'se cargó con cargar_inventario el día de la venta o después: no hay un peso de antes' };
    }
    return { partida: { fecha: d.fechaCarga, pesoKg: d.pesoIngresoKg, origen: 'carga' }, sinPartida: null };
  }
  if (d.migrado) {
    const l = d.lineaCompra;
    const deCompra = l && l.precioKg > 0 ? redondear2(l.monto / l.precioKg) : null;
    if (deCompra !== null && Math.abs(deCompra - d.pesoIngresoKg) >= 0.5) return { partida: { ...ingreso, pesoKg: deCompra, origen: 'app_vieja' }, sinPartida: null };
    const ultima = d.pesas.filter((p) => p.fecha > d.fechaIngreso && p.fecha < d.hasta).sort((a, b) => a.fecha.localeCompare(b.fecha)).pop();
    if (ultima && Math.abs(ultima.pesoKg - d.pesoIngresoKg) < 0.5) return { partida: { fecha: ultima.fecha, pesoKg: ultima.pesoKg, origen: 'pesa' }, sinPartida: null };
  }
  return { partida: ingreso, sinPartida: null };
}

/**
 * La primera pesa de la serie de pesos de un animal en finca, visto el día `hoy` (cuenta sus pesas de hoy): la misma regla
 * del cierre, pero un animal cargado hoy sí tiene punto de partida (el peso de hoy). Si se guardó después de `hoy` (solo
 * pasa al mirar un día pasado) no hay nada mejor que la fecha y el peso de ingreso.
 */
export function primeraPesa(d: Omit<DatosPartida, 'hasta'> & { hoy: string }): PuntoDePartida {
  const ingreso: PuntoDePartida = { fecha: d.fechaIngreso, pesoKg: d.pesoIngresoKg, origen: 'ingreso' };
  if (d.cargado) {
    if (d.fechaCarga > d.hoy || d.fechaCarga <= d.fechaIngreso) return ingreso;
    return { fecha: d.fechaCarga, pesoKg: d.pesoIngresoKg, origen: 'carga' };
  }
  return puntoDePartida({ ...d, hasta: sumarDias(d.hoy, 1) }).partida ?? ingreso;
}
