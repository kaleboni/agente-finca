import { colones, numero } from '../herramientas/formato.js';
import { diasEntre } from './ganado.js';
import { fechaCR, redondear2 } from './numeros.js';
import { sumarDias, type RetiroAnimal } from './retiro.js';
import { DIAS_VIGENCIA_SUBASTA, referenciaSubasta, textoRango, type CategoriaSubasta, type PrecioSubasta } from './precios-subasta.js';

/**
 * Vender o seguir engordando: compara lo que deja un animal si se vende hoy contra lo que dejaría si se queda unos días
 * más. Sin IA y sin adivinar precios: el ₡/kg de hoy se da por fijo en todo el plazo.
 *
 * Para cada plazo de d días:
 *   peso = peso de hoy (estimado) + kg/día × d
 *   valor neto = kilos × ₡/kg del rango de ese peso × (1 − comisión) − flete
 *   diferencia = valor neto a d días − costo por día × d − valor neto hoy
 * El ₡/kg sale, en este orden: el que se pregunta («¿y si me pagan ₡1 500?»), el fijado a mano si es de las últimas
 * 3 semanas, el de subasta de su categoría y del rango de peso donde caería ese día (y, sin subasta, el fijado aunque
 * sea viejo, con aviso). Con subasta, al pasar de rango el kilo puede pagarse distinto (casi siempre menos en el rango
 * más pesado).
 *
 * Dos frenos antes de recomendar:
 * - Retiro: si el animal está en tiempo de retiro, los plazos antes del día en que queda libre no se pueden vender y no
 *   cuentan como mejor plazo; ese día se suma como plazo y es contra él que se compara esperar más. Nunca sale
 *   «Conviene vender ya» para un animal en retiro. Con un producto sin dato de retiro no se sabe cuándo queda libre.
 * - Costo por día: si no se sabe lo que cuesta tenerlo (en potrero no se anotan el pasto, la planilla ni el alquiler;
 *   en el estabulado sin mezclas del mixer falta el alimento), no se recomienda esperar: se dice cuánto sube el valor y
 *   hasta qué costo por día pagaría esperar. Se puede preguntar con un costo por día («¿y si me cuesta ₡1 000 al día?»).
 */

/** Plazos que se comparan si no se piden otros. */
export const PLAZOS = [15, 30, 45, 60];
/** Si seguir deja menos que esto (parte del valor del día en que se puede vender), da casi lo mismo: no vale el riesgo de esperar. */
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
  /** ₡/kg fijado a mano (del animal, su tipo o todos); null si no hay. */
  precioFijadoKg: number | null;
  /** Desde cuándo rige el precio fijado a mano; con más de DIAS_VIGENCIA_SUBASTA días manda la subasta, si la hay. */
  precioFijadoDesde: string | null;
  /** ₡/kg para preguntar «¿y si…?»; gana sobre todo. */
  precioConsultaKg: number | null;
  /** Lo que se sabe que cuesta tenerlo un día (puede ser solo una parte); null si no hay nada anotado. */
  costoDia: number | null;
  /** Qué falta para saber el costo por día completo; null si está completo. Sin el costo no se recomienda esperar. */
  costoFalta: string | null;
  /** Costo por día para preguntar «¿y si me cuesta ₡X al día?»; gana sobre lo anotado y se da por completo. */
  costoConsultaDia: number | null;
  /** Estado de retiro hoy; null o libre si nada lo detiene. */
  retiro: RetiroAnimal | null;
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
  /** Por qué está este plazo, si no es uno de los fijos: «sale de retiro», «llega al peso de venta», «último día en 301–400 kg». */
  nota: string | null;
  /** Ese día sigue en tiempo de retiro: no se puede vender y no cuenta como mejor plazo. */
  enRetiro: boolean;
  pesoKg: number;
  precioKg: number | null;
  rango: { pesoMinKg: number; pesoMaxKg: number } | null;
  /** Kilos × ₡/kg − comisión − flete; null si no hay precio para ese peso. */
  valorNeto: number | null;
  costo: number;
  /** Contra vender hoy: valor neto − costo − valor neto de hoy. null sin precio. */
  diferencia: number | null;
  /**
   * Hasta cuánto puede costar tenerlo al día para que esperar hasta aquí pague, contado desde el día en que se puede
   * vender (hoy, o el día en que sale de retiro). null antes de ese día, ese mismo día o sin precio.
   */
  costoMaxDia: number | null;
}

export interface Salto {
  /** En cuántos días pasa al rango siguiente. */
  dias: number;
  /** El día en que pasa al rango siguiente. */
  fecha: string;
  desde: string;
  hacia: string;
  /** ₡/kg del rango siguiente menos el de hoy (negativo: se paga menos). */
  cambioKg: number;
}

export type EstadoDecision =
  | 'vender_ya' | 'seguir' | 'da_igual' | 'sin_costo' | 'en_retiro' | 'retiro_sin_dato' | 'sin_precio' | 'sin_ritmo';

export interface Decision {
  estado: EstadoDecision;
  fuentePrecio: FuentePrecio | null;
  /** Lo que hay que decir del ₡/kg: que el fijado es viejo y se usó la subasta, o que con el fijado no se ve el salto de rango. */
  notaPrecio: string | null;
  /** Costo por día con que se hizo la cuenta (₡0 si no hay nada anotado). */
  costoDia: number;
  /** consulta: el que se preguntó; anotado: alimento del estabulado y gastos anotados. */
  fuenteCosto: 'consulta' | 'anotado';
  /** Si el costo por día está completo: sin él no se recomienda esperar. */
  costoCompleto: boolean;
  /** Si algo lo detiene: desde qué día se puede vender (null si un producto no tiene dato) y qué productos no tienen dato. */
  retiro: { libreDesde: string | null; producto: string | null; faltanDias: number | null; sinDato: string[] } | null;
  hoy: Escenario;
  escenarios: Escenario[];
  /** El plazo que más deja entre los que se pueden vender; con «seguir» o «da casi lo mismo», hasta cuándo tenerlo. */
  mejor: Escenario | null;
  /** Cuánto más deja el mejor plazo que vender el primer día que se puede (hoy o al salir de retiro). */
  ganaEsperar: number | null;
  /** Sin el costo por día: el plazo que aguanta el costo por día más alto, para decir «paga si cuesta menos de ₡X al día». */
  equilibrio: Escenario | null;
  salto: Salto | null;
  /** «Conviene vender ya», «Le conviene seguir 30 días más», «No se puede vender hasta el …», … */
  recomendacion: string;
  /** La razón principal, en una frase. */
  motivo: string;
  /** Lo que baja la confianza: pocas pesas, pesa vieja, sin costo por día, precio fijado viejo, un plazo sin precio. */
  avisos: string[];
  confianza: 'alta' | 'baja';
}

const diasTexto = (d: number) => `${d} ${d === 1 ? 'día' : 'días'}`;
const minuscula = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Qué precio manda para este animal: se decide una vez, con el peso de hoy, y vale para todos los plazos. */
function fuenteDePrecio(e: EntradaDecision): { fuente: FuentePrecio; nota: string | null; aviso: string | null } {
  if (e.precioConsultaKg !== null) return { fuente: 'consulta', nota: null, aviso: null };
  if (e.precioFijadoKg === null) return { fuente: 'subasta', nota: null, aviso: null };
  const desde = e.precioFijadoDesde;
  const viejo = desde !== null && diasEntre(desde, e.hoy) > DIAS_VIGENCIA_SUBASTA;
  if (!viejo) {
    return { fuente: 'fijado', aviso: null,
      nota: `el precio fijado a mano${desde ? ` (del ${fechaCR(desde)})` : ''}, igual para todos los pesos: con él no se ve si el kilo cambia al pasar de rango de peso` };
  }
  if (referenciaSubasta(e.categoria, e.pesoHoyKg, e.subastas, e.hoy)) {
    return { fuente: 'subasta', aviso: null,
      nota: `el precio fijado a mano es del ${fechaCR(desde)}, de hace más de ${DIAS_VIGENCIA_SUBASTA} días: se usan los rangos de subasta de su categoría` };
  }
  return { fuente: 'fijado', nota: `el precio fijado a mano (del ${fechaCR(desde)}), igual para todos los pesos`,
    aviso: `el precio fijado a mano es del ${fechaCR(desde)}, de hace más de ${DIAS_VIGENCIA_SUBASTA} días, y no hay subasta reciente para compararlo` };
}

/** El ₡/kg y el rango para un peso, con la fuente que manda. */
function precioPara(e: EntradaDecision, f: FuentePrecio, pesoKg: number): { precioKg: number; rango: Escenario['rango'] } | null {
  if (f === 'consulta') return { precioKg: e.precioConsultaKg!, rango: null };
  if (f === 'fijado') return { precioKg: e.precioFijadoKg!, rango: null };
  const ref = referenciaSubasta(e.categoria, pesoKg, e.subastas, e.hoy);
  return ref ? { precioKg: ref.precioKg, rango: { pesoMinKg: ref.pesoMinKg, pesoMaxKg: ref.pesoMaxKg } } : null;
}

/** Lo que queda de vender: kilos × ₡/kg, menos la comisión y el flete. */
export function valorNeto(pesoKg: number, precioKg: number, comisionPct: number, flete: number): number {
  return redondear2(Math.round(pesoKg * precioKg) * (1 - comisionPct / 100) - flete);
}

/** Cuándo pasa del rango de subasta de hoy al siguiente y cuánto cambia el kilo (solo con precio de subasta y si engorda). */
function saltoDeRango(e: EntradaDecision, hoy: Escenario): Salto | null {
  if (!hoy.rango || e.kgDia === null || e.kgDia <= 0) return null;
  const siguiente = referenciaSubasta(e.categoria, hoy.rango.pesoMaxKg + 1, e.subastas, e.hoy);
  if (!siguiente) return null;
  // enRango redondea al kilo: pasa de rango cuando el peso llega a máximo + 0,5.
  const dias = Math.max(1, Math.ceil((hoy.rango.pesoMaxKg + 0.5 - e.pesoHoyKg) / e.kgDia));
  return {
    dias, fecha: sumarDias(e.hoy, dias), desde: textoRango(hoy.rango), hacia: textoRango(siguiente),
    cambioKg: redondear2(siguiente.precioKg - hoy.precioKg!),
  };
}

/** «el 10/01/2027 (en 21 días) pasa a 401–600 kg, donde el kilo se paga ₡150 menos». */
export const textoSalto = (s: Salto): string =>
  `el ${fechaCR(s.fecha)} (en ${diasTexto(s.dias)}) pasa a ${s.hacia}, donde el kilo se paga ${colones(Math.abs(s.cambioKg))} ${s.cambioKg < 0 ? 'menos' : 'más'}`;

/** La decisión de un animal: vender hoy o seguir, con cada plazo, el mejor y la razón. */
export function decidirVenta(e: EntradaDecision): Decision {
  const avisos: string[] = e.motivoPeso && e.kgDia !== null ? [e.motivoPeso] : [];
  const costoDia = e.costoConsultaDia ?? e.costoDia ?? 0;
  const costoCompleto = e.costoConsultaDia !== null || e.costoFalta === null;
  const fuenteCosto: Decision['fuenteCosto'] = e.costoConsultaDia !== null ? 'consulta' : 'anotado';
  if (!costoCompleto) avisos.push(e.costoFalta!);

  // Retiro: con un producto sin dato no se sabe cuándo queda libre; con dato, el día en que queda libre ya se puede vender.
  const r = e.retiro && e.retiro.estado !== 'libre' ? e.retiro : null;
  const retiro: Decision['retiro'] = r ? {
    libreDesde: r.libreDesde, producto: r.producto, faltanDias: r.libreDesde ? diasEntre(e.hoy, r.libreDesde) : null,
    sinDato: [...new Set(r.sinDato.map((s) => s.producto))],
  } : null;
  const sinDatoRetiro = retiro !== null && retiro.sinDato.length > 0;
  const enRetiroEl = (fecha: string) => sinDatoRetiro || (retiro?.libreDesde != null && fecha < retiro.libreDesde);
  const fraseRetiro = !retiro ? ''
    : sinDatoRetiro ? `No se puede vender hasta saber los días de retiro de ${retiro.sinDato.join(', ')}`
      : `No se puede vender hasta el ${fechaCR(retiro.libreDesde!)} (en retiro por ${retiro.producto})`;

  const f = fuenteDePrecio(e);
  if (f.aviso) avisos.push(f.aviso);
  const precioHoy = precioPara(e, f.fuente, e.pesoHoyKg);
  const valorHoy = precioHoy ? valorNeto(e.pesoHoyKg, precioHoy.precioKg, e.comisionPct, e.flete) : null;
  const hoy: Escenario = {
    dias: 0, fecha: e.hoy, nota: null, enRetiro: retiro !== null, pesoKg: e.pesoHoyKg, precioKg: precioHoy?.precioKg ?? null,
    rango: precioHoy?.rango ?? null, valorNeto: valorHoy, costo: 0, diferencia: valorHoy === null ? null : 0, costoMaxDia: null,
  };
  const comun = { costoDia, fuenteCosto, costoCompleto, retiro, hoy, salto: null, equilibrio: null, mejor: null, ganaEsperar: null };
  const conRetiro = (motivo: string) => (retiro ? `${motivo}. Además, ${minuscula(fraseRetiro)}` : motivo);

  if (!precioHoy) {
    const motivo = !e.categoria
      ? 'no se sabe si es macho o hembra, así que no tiene precio de subasta'
      : 'no hay precios de subasta recientes de su categoría y peso';
    return {
      ...comun, estado: 'sin_precio', fuentePrecio: null, notaPrecio: null, escenarios: [], avisos, confianza: 'baja',
      recomendacion: 'No se puede comparar', motivo: conRetiro(`${motivo}: fije un precio de mercado o pregunte con un ₡/kg`),
    };
  }
  if (e.kgDia === null) {
    return {
      ...comun, estado: 'sin_ritmo', fuentePrecio: f.fuente, notaPrecio: f.nota, escenarios: [], avisos, confianza: 'baja',
      recomendacion: 'No se puede comparar', motivo: conRetiro('solo tiene el peso de entrada: hay que pesarlo para saber cuánto engorda'),
    };
  }
  const kgDia = e.kgDia;

  // Plazos: los fijos, el día en que llega al peso de venta, el último día en su rango si el siguiente se paga menos, y
  // el día en que sale de retiro (esa nota manda si coincide con otra).
  const salto = saltoDeRango(e, hoy);
  const plazos = new Map<number, string | null>((e.plazos ?? PLAZOS).map((d) => [d, null]));
  const maximo = Math.max(...plazos.keys());
  if (e.pesoVentaKg !== null && kgDia > 0 && e.pesoHoyKg < e.pesoVentaKg) {
    const d = Math.ceil((e.pesoVentaKg - e.pesoHoyKg) / kgDia);
    if (d <= TOPE_PESO_VENTA) plazos.set(d, 'llega al peso de venta');
  }
  if (salto && salto.cambioKg < 0 && salto.dias > 1 && salto.dias - 1 <= maximo) plazos.set(salto.dias - 1, `último día en ${salto.desde}`);
  if (retiro?.faltanDias && !sinDatoRetiro) plazos.set(retiro.faltanDias, 'sale de retiro');

  const escenarios = [...plazos].sort(([a], [b]) => a - b).map(([dias, nota]): Escenario => {
    const pesoKg = redondear2(e.pesoHoyKg + kgDia * dias);
    const precio = pesoKg > 0 ? precioPara(e, f.fuente, pesoKg) : null;
    const costo = redondear2(costoDia * dias);
    const valor = precio ? valorNeto(pesoKg, precio.precioKg, e.comisionPct, e.flete) : null;
    const fecha = sumarDias(e.hoy, dias);
    return {
      dias, fecha, nota, enRetiro: enRetiroEl(fecha), pesoKg, precioKg: precio?.precioKg ?? null, rango: precio?.rango ?? null,
      valorNeto: valor, costo, diferencia: valor !== null ? redondear2(valor - costo - valorHoy!) : null, costoMaxDia: null,
    };
  });
  const sinPrecio = escenarios.filter((s) => s.diferencia === null);
  if (sinPrecio.length) {
    avisos.push(`no hay precio de subasta para ${sinPrecio.length === 1 ? 'el peso' : 'los pesos'} a ${sinPrecio.map((s) => s.dias).join(', ')} días`);
  }
  const confianza: Decision['confianza'] = avisos.length ? 'baja' : 'alta';
  const base = { ...comun, fuentePrecio: f.fuente, notaPrecio: f.nota, escenarios, salto, avisos, confianza };

  if (sinDatoRetiro) {
    return {
      ...base, estado: 'retiro_sin_dato', recomendacion: fraseRetiro,
      motivo: 'hasta que se anoten los días de retiro que dice la etiqueta (configurar_medicamento) no se sabe desde cuándo se puede vender',
    };
  }

  // Contra qué se compara esperar: vender hoy, o el primer día en que se puede vender si está en retiro.
  const vendibles = escenarios.filter((s) => !s.enRetiro && s.diferencia !== null);
  const desde = retiro ? vendibles[0] ?? null : hoy;
  if (!desde) {
    return {
      ...base, estado: 'en_retiro', recomendacion: fraseRetiro,
      motivo: 'no hay precio de subasta para el peso que tendría al salir de retiro: fije un precio de mercado o pregunte con un ₡/kg',
    };
  }
  for (const s of vendibles) {
    if (s.dias > desde.dias) s.costoMaxDia = Math.round((s.valorNeto! - desde.valorNeto!) / (s.dias - desde.dias));
  }
  const mejor = vendibles.filter((s) => s.dias > desde.dias).reduce<Escenario>((m, s) => (s.diferencia! > m.diferencia! ? s : m), desde);
  const ganaEsperar = redondear2(mejor.diferencia! - desde.diferencia!);
  const estadoVender: EstadoDecision = retiro ? 'en_retiro' : 'vender_ya';
  const venderEse = retiro ? `${fraseRetiro}: conviene venderlo ese día` : 'Conviene vender ya';
  const vender = (motivo: string): Decision => ({ ...base, estado: estadoVender, mejor: desde, ganaEsperar: 0, recomendacion: venderEse, motivo });

  if (kgDia <= 0) {
    return vender(kgDia < 0 ? `está bajando de peso (${numero(kgDia)} kg/día): conviene revisarlo` : 'no está engordando: conviene revisarlo');
  }
  if (ganaEsperar <= 0) {
    // La razón verdadera: si lo que engorda en un día, al ₡/kg de hoy, no paga el costo de ese día, es el costo, haya salto o no.
    const ganaDia = redondear2(kgDia * precioHoy.precioKg * (1 - e.comisionPct / 100));
    const saltoAbajo = salto && salto.cambioKg < 0 && salto.dias <= maximo ? salto : null;
    if (costoDia > 0 && costoDia >= ganaDia) {
      return vender(`lo que engorda al día (unos ${colones(ganaDia)}) no paga lo que cuesta tenerlo (${colones(costoDia)} al día)`
        + (saltoAbajo ? `; además, ${textoSalto(saltoAbajo)}` : ''));
    }
    if (saltoAbajo) return vender(`${textoSalto(saltoAbajo)}, y lo que engorda antes no alcanza a pagar ese cambio`);
    const siguiente = vendibles.find((s) => s.dias > desde.dias);
    return vender(siguiente
      ? `lo que engorda no paga lo que cuesta tenerlo: en ${diasTexto(siguiente.dias - desde.dias)} sube ${colones(redondear2(siguiente.valorNeto! - desde.valorNeto!))} `
        + `y cuesta ${colones(redondear2(siguiente.costo - desde.costo))}`
      : 'seguir no deja más que venderlo ese día');
  }

  // Con lo que se sabe del costo, esperar deja más. Si el costo no está completo, eso no basta para recomendarlo.
  const despues = retiro ? ' después de salir de retiro' : '';
  if (!costoCompleto) {
    const equilibrio = vendibles.filter((s) => s.costoMaxDia !== null)
      .reduce<Escenario>((m, s) => (m.costoMaxDia === null || s.costoMaxDia! > m.costoMaxDia ? s : m), mejor);
    const sube = redondear2(equilibrio.valorNeto! - desde.valorNeto!);
    return {
      ...base, estado: 'sin_costo', equilibrio,
      recomendacion: `${retiro ? `${fraseRetiro}. Después, sin` : 'Sin'} el costo por día no se puede recomendar esperar`,
      motivo: `si espera ${diasTexto(equilibrio.dias - desde.dias)}${despues} (hasta el ${fechaCR(equilibrio.fecha)}) vale unos ${colones(sube)} más; `
        + `esperar paga solo si tenerlo cuesta menos de ${colones(equilibrio.costoMaxDia!)} al día`
        + (costoDia > 0 ? ` (anotados hay ${colones(costoDia)} al día)` : ''),
    };
  }

  const dias = mejor.dias - desde.dias;
  let motivo = `en ${diasTexto(dias)}${despues} engorda unos ${Math.round(mejor.pesoKg - desde.pesoKg)} kg: vale ${colones(redondear2(mejor.valorNeto! - desde.valorNeto!))} más `
    + `y tenerlo cuesta ${colones(redondear2(mejor.costo - desde.costo))}${mejor.nota ? ` (${mejor.nota})` : ''}`;
  if (e.pesoVentaKg !== null && e.pesoHoyKg >= e.pesoVentaKg) motivo += '; ya pasó el peso de venta de la finca';
  if (ganaEsperar < MARGEN_DA_IGUAL * desde.valorNeto!) {
    return {
      ...base, estado: 'da_igual', mejor, ganaEsperar, motivo,
      recomendacion: `${retiro ? `${fraseRetiro}. Después da` : 'Da'} casi lo mismo: seguir ${diasTexto(dias)} ${retiro ? 'más ' : ''}deja solo ${colones(ganaEsperar)} más`,
    };
  }
  return {
    ...base, estado: 'seguir', mejor, ganaEsperar, motivo,
    recomendacion: retiro
      ? `${fraseRetiro}. Le conviene tenerlo hasta el ${fechaCR(mejor.fecha)} (${diasTexto(mejor.dias)} desde hoy): deja ${colones(ganaEsperar)} más que venderlo apenas salga`
      : `Le conviene seguir ${diasTexto(mejor.dias)} más (hasta el ${fechaCR(mejor.fecha)}): deja ${colones(ganaEsperar)} más`,
  };
}
