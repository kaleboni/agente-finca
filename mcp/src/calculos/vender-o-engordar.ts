import { colones, numero } from '../herramientas/formato.js';
import { fechaCR, redondear2 } from './numeros.js';
import { sumarDias } from './retiro.js';
import { referenciaSubasta, textoRango, type CategoriaSubasta, type PrecioSubasta } from './precios-subasta.js';

/**
 * Vender o seguir engordando: compara lo que deja un animal si se vende hoy contra lo que dejaría si se queda unos días
 * más. Sin IA y sin adivinar precios: el ₡/kg de hoy se da por fijo en todo el plazo.
 *
 * Para cada plazo de d días:
 *   peso = peso de hoy (estimado) + kg/día × d
 *   valor neto = kilos × ₡/kg del rango de ese peso × (1 − comisión) − flete
 *   diferencia = valor neto a d días − costo por día × d − valor neto hoy
 * El ₡/kg sale, en este orden: el que se pregunta («¿y si me pagan ₡1 500?»), el fijado a mano, el de subasta de su
 * categoría y del rango de peso donde caería ese día. Con subasta, al pasar de rango el kilo puede pagarse distinto
 * (casi siempre menos en el rango más pesado): ese salto es lo que más mueve la cuenta.
 */

/** Plazos que se comparan si no se piden otros. */
export const PLAZOS = [15, 30, 45, 60];
/** Si seguir deja menos que esto (parte del valor de hoy), da casi lo mismo: no vale el riesgo de esperar. */
export const MARGEN_DA_IGUAL = 0.01;
/** Hasta cuántos días se busca el día en que llega al peso de venta, para sumarlo como plazo. */
const TOPE_PESO_VENTA = 90;

export type FuentePrecio = 'consulta' | 'fijado' | 'subasta';

export interface EntradaDecision {
  /** Peso estimado hoy (la última pesa más lo que engordó desde entonces). */
  pesoHoyKg: number;
  /** Kilos por día de sus últimas pesas; null si solo tiene el peso de entrada. */
  kgDia: number | null;
  /** Por qué el ritmo de engorde es poco confiable (pocas pesas, pesa vieja); null si es confiable. */
  motivoPeso: string | null;
  /** Peso de venta que le toca (el de su tipo o el de la finca); null si la finca no lo tiene. */
  pesoVentaKg: number | null;
  categoria: CategoriaSubasta | null;
  /** Precios de subasta recientes de la finca (de todas las categorías: se filtra aquí). */
  subastas: PrecioSubasta[];
  /** ₡/kg fijado a mano (del animal, su tipo o todos); gana sobre la subasta, como en rentabilidad. */
  precioFijadoKg: number | null;
  /** ₡/kg para preguntar «¿y si…?»; gana sobre todo. */
  precioConsultaKg: number | null;
  /** Lo que cuesta tenerlo un día; null si no hay costos anotados (se cuenta en ₡0 y se avisa). */
  costoDia: number | null;
  comisionPct: number;
  flete: number;
  hoy: string;
  /** Plazos a comparar; por defecto PLAZOS. */
  plazos?: number[];
}

export interface Escenario {
  dias: number;
  /** El día al que llega ese plazo (hoy + días). */
  fecha: string;
  /** Por qué está este plazo, si no es uno de los fijos: «llega al peso de venta», «último día en 301–400 kg». */
  nota: string | null;
  pesoKg: number;
  precioKg: number | null;
  rango: { pesoMinKg: number; pesoMaxKg: number } | null;
  /** Kilos × ₡/kg − comisión − flete; null si no hay precio para ese peso. */
  valorNeto: number | null;
  costo: number;
  /** Contra vender hoy: valor neto − costo − valor neto de hoy. null sin precio. */
  diferencia: number | null;
}

export interface Salto {
  /** En cuántos días pasa al rango siguiente. */
  dias: number;
  desde: string;
  hacia: string;
  /** ₡/kg del rango siguiente menos el de hoy (negativo: se paga menos). */
  cambioKg: number;
}

export type EstadoDecision = 'vender_ya' | 'seguir' | 'da_igual' | 'sin_precio' | 'sin_ritmo';

export interface Decision {
  estado: EstadoDecision;
  fuentePrecio: FuentePrecio | null;
  hoy: Escenario;
  escenarios: Escenario[];
  /** El plazo que más deja (null si no hay con qué comparar). */
  mejor: Escenario | null;
  salto: Salto | null;
  /** «Conviene vender ya», «Le conviene seguir 30 días más», … */
  recomendacion: string;
  /** La razón principal, en una frase. */
  motivo: string;
  /** Lo que baja la confianza: pocas pesas, pesa vieja, sin sexo, sin subasta, sin costos. */
  avisos: string[];
  confianza: 'alta' | 'baja';
}

const diasTexto = (d: number) => `${d} ${d === 1 ? 'día' : 'días'}`;

/** El ₡/kg y el rango para un peso, según la fuente que manda. */
function precioPara(e: EntradaDecision, pesoKg: number): { precioKg: number; rango: Escenario['rango']; fuente: FuentePrecio } | null {
  if (e.precioConsultaKg !== null) return { precioKg: e.precioConsultaKg, rango: null, fuente: 'consulta' };
  if (e.precioFijadoKg !== null) return { precioKg: e.precioFijadoKg, rango: null, fuente: 'fijado' };
  const ref = referenciaSubasta(e.categoria, pesoKg, e.subastas, e.hoy);
  return ref ? { precioKg: ref.precioKg, rango: { pesoMinKg: ref.pesoMinKg, pesoMaxKg: ref.pesoMaxKg }, fuente: 'subasta' } : null;
}

/** Lo que queda de vender: kilos × ₡/kg, menos la comisión y el flete. */
export function valorNeto(pesoKg: number, precioKg: number, comisionPct: number, flete: number): number {
  return redondear2(Math.round(pesoKg * precioKg) * (1 - comisionPct / 100) - flete);
}

function escenario(e: EntradaDecision, dias: number, nota: string | null, valorHoy: number | null): Escenario {
  const pesoKg = redondear2(e.pesoHoyKg + (e.kgDia ?? 0) * dias);
  const precio = pesoKg > 0 ? precioPara(e, pesoKg) : null;
  const costo = redondear2((e.costoDia ?? 0) * dias);
  const valor = precio ? valorNeto(pesoKg, precio.precioKg, e.comisionPct, e.flete) : null;
  return {
    dias, fecha: sumarDias(e.hoy, dias), nota, pesoKg, precioKg: precio?.precioKg ?? null, rango: precio?.rango ?? null, valorNeto: valor, costo,
    diferencia: valor !== null && valorHoy !== null ? redondear2(valor - costo - valorHoy) : null,
  };
}

/** Cuándo pasa del rango de subasta de hoy al siguiente y cuánto cambia el kilo (solo con precio de subasta y si engorda). */
function saltoDeRango(e: EntradaDecision, hoy: Escenario): Salto | null {
  if (!hoy.rango || e.kgDia === null || e.kgDia <= 0) return null;
  const siguiente = referenciaSubasta(e.categoria, hoy.rango.pesoMaxKg + 1, e.subastas, e.hoy);
  if (!siguiente) return null;
  // enRango redondea al kilo: pasa de rango cuando el peso llega a máximo + 0,5.
  const dias = Math.max(1, Math.ceil((hoy.rango.pesoMaxKg + 0.5 - e.pesoHoyKg) / e.kgDia));
  return { dias, desde: textoRango(hoy.rango), hacia: textoRango(siguiente), cambioKg: redondear2(siguiente.precioKg - hoy.precioKg!) };
}

/** La decisión de un animal: vender hoy o seguir, con cada plazo, el mejor y la razón. */
export function decidirVenta(e: EntradaDecision): Decision {
  const avisos: string[] = e.motivoPeso && e.kgDia !== null ? [e.motivoPeso] : [];
  const precioHoy = precioPara(e, e.pesoHoyKg);
  const valorHoy = precioHoy ? valorNeto(e.pesoHoyKg, precioHoy.precioKg, e.comisionPct, e.flete) : null;
  const hoy: Escenario = {
    dias: 0, fecha: e.hoy, nota: null, pesoKg: e.pesoHoyKg, precioKg: precioHoy?.precioKg ?? null, rango: precioHoy?.rango ?? null,
    valorNeto: valorHoy, costo: 0, diferencia: valorHoy === null ? null : 0,
  };
  if (e.costoDia === null) avisos.push('no tiene costos anotados: se cuenta en ₡0 por día');

  if (!precioHoy) {
    const motivo = !e.categoria
      ? 'no se sabe si es macho o hembra, así que no tiene precio de subasta'
      : 'no hay precios de subasta recientes de su categoría y peso';
    return {
      estado: 'sin_precio', fuentePrecio: null, hoy, escenarios: [], mejor: null, salto: null, avisos, confianza: 'baja',
      recomendacion: 'No se puede comparar', motivo: `${motivo}: fije un precio de mercado o pregunte con un ₡/kg`,
    };
  }
  if (e.kgDia === null) {
    return {
      estado: 'sin_ritmo', fuentePrecio: precioHoy.fuente, hoy, escenarios: [], mejor: null, salto: null, avisos, confianza: 'baja',
      recomendacion: 'No se puede comparar', motivo: 'solo tiene el peso de entrada: hay que pesarlo para saber cuánto engorda',
    };
  }

  // Plazos: los fijos, el día en que llega al peso de venta y, si el rango siguiente se paga menos, el último día en su rango.
  const salto = saltoDeRango(e, hoy);
  const plazos = new Map<number, string | null>((e.plazos ?? PLAZOS).map((d) => [d, null]));
  const maximo = Math.max(...plazos.keys());
  if (e.pesoVentaKg !== null && e.kgDia > 0 && e.pesoHoyKg < e.pesoVentaKg) {
    const d = Math.ceil((e.pesoVentaKg - e.pesoHoyKg) / e.kgDia);
    if (d <= TOPE_PESO_VENTA) plazos.set(d, 'llega al peso de venta');
  }
  if (salto && salto.cambioKg < 0 && salto.dias > 1 && salto.dias - 1 <= maximo) plazos.set(salto.dias - 1, `último día en ${salto.desde}`);
  const escenarios = [...plazos].sort(([a], [b]) => a - b).map(([d, nota]) => escenario(e, d, nota, valorHoy));

  const conValor = escenarios.filter((s) => s.diferencia !== null);
  const mejor = conValor.reduce<Escenario | null>((m, s) => (!m || s.diferencia! > m.diferencia! ? s : m), null);
  const sinPrecio = escenarios.filter((s) => s.diferencia === null);
  if (sinPrecio.length) {
    avisos.push(`no hay precio de subasta para ${sinPrecio.length === 1 ? 'el peso' : 'los pesos'} a ${sinPrecio.map((s) => s.dias).join(', ')} días`);
  }

  let estado: EstadoDecision;
  let recomendacion: string;
  let motivo: string;
  const primero = escenarios[0];
  if (e.kgDia <= 0) {
    estado = 'vender_ya';
    recomendacion = 'Conviene vender ya';
    motivo = e.kgDia < 0 ? `está bajando de peso (${numero(e.kgDia)} kg/día): conviene revisarlo` : 'no está engordando: conviene revisarlo';
  } else if (!mejor || mejor.diferencia! <= 0) {
    estado = 'vender_ya';
    recomendacion = 'Conviene vender ya';
    if (salto && salto.cambioKg < 0 && salto.dias <= maximo) {
      motivo = `en ${diasTexto(salto.dias)} pasa a ${salto.hacia}, donde el kilo se paga ${colones(-salto.cambioKg)} menos`;
    } else if (primero.valorNeto !== null) {
      motivo = `lo que engorda no paga lo que cuesta tenerlo: en ${diasTexto(primero.dias)} sube ${colones(redondear2(primero.valorNeto - valorHoy!))} `
        + `y cuesta ${colones(primero.costo)}`;
    } else {
      motivo = 'seguir no deja más que vender hoy';
    }
  } else {
    const subeValor = redondear2(mejor.valorNeto! - valorHoy!);
    const kilos = Math.round(mejor.pesoKg - e.pesoHoyKg);
    motivo = `en ${diasTexto(mejor.dias)} engorda unos ${kilos} kg: vale ${colones(subeValor)} más y tenerlo cuesta ${colones(mejor.costo)}`
      + (mejor.nota ? ` (${mejor.nota})` : '');
    if (mejor.diferencia! < MARGEN_DA_IGUAL * valorHoy!) {
      estado = 'da_igual';
      recomendacion = `Da casi lo mismo: seguir ${diasTexto(mejor.dias)} deja solo ${colones(mejor.diferencia!)} más`;
    } else {
      estado = 'seguir';
      recomendacion = `Le conviene seguir ${diasTexto(mejor.dias)} más (hasta el ${fechaCR(mejor.fecha)}): deja ${colones(mejor.diferencia!)} más`;
    }
  }
  if (e.pesoVentaKg !== null && e.pesoHoyKg >= e.pesoVentaKg && (estado === 'seguir' || estado === 'da_igual')) motivo += '; ya pasó el peso de venta de la finca';
  return {
    estado, fuentePrecio: precioHoy.fuente, hoy, escenarios, mejor, salto, recomendacion, motivo, avisos,
    confianza: avisos.length ? 'baja' : 'alta',
  };
}
