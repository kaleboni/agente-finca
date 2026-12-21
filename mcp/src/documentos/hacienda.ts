import { ErrorFinca } from '../errores.js';
import { ErrorXml, hijo, hijos, leerXml, texto, type NodoXml } from './xml.js';

/**
 * Comprobantes electrónicos de Hacienda (Costa Rica) en XML: factura, tiquete, nota de crédito y nota de débito,
 * versiones 4.4 (la vigente desde setiembre de 2025) y 4.3 (todavía aparece en notas que corrigen facturas viejas);
 * y el mensaje de respuesta de Hacienda (aceptado o rechazado).
 * Diferencias de la 4.3: el CABYS va en `Codigo` (en la 4.4 `CodigoCABYS`) y la referencia usa `TipoDoc` y
 * `FechaEmision` (en la 4.4 `TipoDocIR` y `FechaEmisionIR`); los otros cargos traen `TipoDocumento` (4.4: `TipoDocumentoOC`).
 * No verifica la firma digital (eso lo hace Hacienda; su respuesta es la prueba): revisa que la clave cuadre.
 */

export type TipoComprobante = 'factura' | 'tiquete' | 'nota_credito' | 'nota_debito';
export type VersionHacienda = '4.3' | '4.4';

export interface LineaComprobante {
  numero: number;
  cabys: string | null;
  codigoComercial: string | null;
  descripcion: string;
  cantidad: number;
  unidad: string;
  precioUnitario: number;
  descuento: number;
  subtotal: number;
  impuesto: number;
  /** Tarifa de IVA en %, si la trae. */
  tarifaIva: number | null;
  /** Lo que se paga por la línea (con impuesto), en la moneda de la factura. */
  total: number;
  /** Viene de «otros cargos» (por ejemplo un flete o un servicio), no de una línea de detalle. */
  cargo: boolean;
}

export interface Referencia {
  tipoDoc: string | null;
  numero: string | null;
  fecha: string | null;
  codigo: string | null;
  razon: string | null;
}

export interface Comprobante {
  clase: 'comprobante';
  version: VersionHacienda;
  tipo: TipoComprobante;
  clave: string;
  consecutivo: string;
  /** Como viene en el XML (con su zona horaria). */
  fechaEmision: string;
  /** El día de emisión en Costa Rica (AAAA-MM-DD). */
  fecha: string;
  emisor: { nombre: string; cedula: string; tipoCedula: string | null; nombreComercial: string | null };
  receptor: { nombre: string | null; cedula: string | null } | null;
  moneda: string;
  tipoCambio: number;
  lineas: LineaComprobante[];
  totales: { venta: number; descuentos: number; impuesto: number; otrosCargos: number; comprobante: number };
  referencias: Referencia[];
  /** Cosas raras que no impiden leerla (se le dicen a la persona). */
  avisos: string[];
}

export interface RespuestaHacienda {
  clase: 'respuesta';
  version: VersionHacienda;
  clave: string;
  estado: 'aceptado' | 'rechazado';
  detalle: string;
  emisorNombre: string | null;
  emisorCedula: string | null;
  total: number | null;
}

export const NOMBRE_TIPO: Record<TipoComprobante, string> = {
  factura: 'Factura electrónica', tiquete: 'Tiquete electrónico', nota_credito: 'Nota de crédito', nota_debito: 'Nota de débito',
};

const RAICES: Record<string, TipoComprobante> = {
  FacturaElectronica: 'factura', TiqueteElectronico: 'tiquete', NotaCreditoElectronica: 'nota_credito', NotaDebitoElectronica: 'nota_debito',
};
/** El tipo de comprobante dentro del consecutivo (posiciones 9 y 10). */
const CODIGO_TIPO: Record<TipoComprobante, string> = { factura: '01', nota_debito: '02', nota_credito: '03', tiquete: '04' };
const OTROS_COMPROBANTES: Record<string, string> = {
  FacturaElectronicaCompra: 'una factura electrónica de compra', FacturaElectronicaExportacion: 'una factura de exportación',
  ReciboElectronicoPago: 'un recibo electrónico de pago', MensajeReceptor: 'un mensaje de receptor (la aceptación que manda el comprador)',
};
const NO_ES = 'Ese XML no es una factura electrónica de Hacienda.';

const fallo = (m: string) => new ErrorFinca(m);

function versionDe(raiz: NodoXml): VersionHacienda | string | null {
  for (const [atr, valor] of Object.entries(raiz.atributos)) {
    if (atr !== 'xmlns' && !atr.startsWith('xmlns:')) continue;
    const m = /comprobanteselectronicos\.go\.cr\/xml-schemas\/v(\d+\.\d+)\//i.exec(valor);
    if (m) return m[1];
  }
  return null;
}

function numero(n: NodoXml | undefined, ...ruta: string[]): number | null {
  const t = texto(n, ...ruta);
  if (t === null) return null;
  const v = Number(t);
  if (!Number.isFinite(v)) throw fallo(`El XML trae un número que no se entiende en ${ruta.join('/')}: ${t.slice(0, 30)}.`);
  return v;
}

function exigir<T>(v: T | null, que: string): T {
  if (v === null) throw fallo(`El XML no trae ${que}: no parece una factura completa de Hacienda.`);
  return v;
}

const suma = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const redondear5 = (n: number) => Math.round(n * 100000) / 100000;

/** El día en Costa Rica (UTC−6, sin horario de verano) de una fecha y hora con zona; si no trae zona, el día escrito. */
export function diaCostaRica(fechaHora: string): string {
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(fechaHora)) return fechaHora.slice(0, 10);
  const ms = Date.parse(fechaHora);
  if (Number.isNaN(ms)) return fechaHora.slice(0, 10);
  return new Date(ms - 6 * 3600_000).toISOString().slice(0, 10);
}

function leerLinea(l: NodoXml, version: VersionHacienda): LineaComprobante {
  const impuestos = hijos(l, 'Impuesto');
  const impuestoNeto = numero(l, 'ImpuestoNeto');
  const comercial = hijo(l, 'CodigoComercial');
  return {
    numero: exigir(numero(l, 'NumeroLinea'), 'el número de línea'),
    cabys: texto(l, version === '4.4' ? 'CodigoCABYS' : 'Codigo'),
    codigoComercial: comercial ? texto(comercial, 'Codigo') ?? (comercial.texto.trim() || null) : null,
    descripcion: exigir(texto(l, 'Detalle'), 'la descripción de una línea'),
    cantidad: exigir(numero(l, 'Cantidad'), 'la cantidad de una línea'),
    unidad: texto(l, 'UnidadMedida') ?? 'Unid',
    precioUnitario: exigir(numero(l, 'PrecioUnitario'), 'el precio de una línea'),
    descuento: suma(hijos(l, 'Descuento').map((d) => numero(d, 'MontoDescuento') ?? 0)),
    subtotal: numero(l, 'SubTotal') ?? 0,
    impuesto: impuestoNeto ?? suma(impuestos.map((i) => numero(i, 'Monto') ?? 0)),
    tarifaIva: impuestos.length ? numero(impuestos[0], 'Tarifa') : null,
    total: exigir(numero(l, 'MontoTotalLinea'), 'el total de una línea'),
    cargo: false,
  };
}

function leerComprobante(raiz: NodoXml, tipo: TipoComprobante, version: VersionHacienda): Comprobante {
  const clave = exigir(texto(raiz, 'Clave'), 'la clave');
  const consecutivo = exigir(texto(raiz, 'NumeroConsecutivo'), 'el consecutivo');
  const fechaEmision = exigir(texto(raiz, 'FechaEmision'), 'la fecha de emisión');
  const emisorNodo = exigir(hijo(raiz, 'Emisor') ?? null, 'el emisor');
  const cedula = exigir(texto(emisorNodo, 'Identificacion', 'Numero'), 'la cédula del emisor');
  const avisos: string[] = [];

  // La clave: 506 + día, mes y año (DDMMAA) + cédula del emisor en 12 posiciones + consecutivo (20) + situación + código de seguridad.
  if (!/^\d{50}$/.test(clave)) throw fallo('La clave de la factura no tiene 50 dígitos: el XML no es válido.');
  if (!/^\d{20}$/.test(consecutivo)) throw fallo('El consecutivo de la factura no tiene 20 dígitos: el XML no es válido.');
  if (!clave.startsWith('506')) throw fallo('La clave no es de Costa Rica (no empieza con 506): el XML no es válido.');
  if (clave.slice(21, 41) !== consecutivo) throw fallo('La clave no cuadra con el consecutivo: el XML parece alterado. No se leyó.');
  if (consecutivo.slice(8, 10) !== CODIGO_TIPO[tipo]) throw fallo('El consecutivo dice otro tipo de comprobante: el XML parece alterado. No se leyó.');
  if (/^\d{1,12}$/.test(cedula) && clave.slice(9, 21) !== cedula.padStart(12, '0')) {
    throw fallo('La clave no cuadra con la cédula del emisor: el XML parece alterado. No se leyó.');
  }
  const fecha = diaCostaRica(fechaEmision);
  const enClave = clave.slice(3, 9);
  const ddmmaa = (iso: string) => `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(2, 4)}`;
  if (!/^\d{4}-\d{2}-\d{2}/.test(fechaEmision) || Number.isNaN(Date.parse(fecha))) throw fallo('La fecha de emisión de la factura no se entiende.');
  if (enClave !== ddmmaa(fecha) && enClave !== ddmmaa(fechaEmision.slice(0, 10))) {
    avisos.push('La fecha de la clave no coincide con la fecha de emisión.');
  }

  const resumen = exigir(hijo(raiz, 'ResumenFactura') ?? null, 'el resumen de totales');
  const moneda = (texto(resumen, 'CodigoTipoMoneda', 'CodigoMoneda') ?? 'CRC').toUpperCase();
  if (!/^[A-Z]{3}$/.test(moneda)) throw fallo('La moneda de la factura no se entiende.');
  const tipoCambio = numero(resumen, 'CodigoTipoMoneda', 'TipoCambio') ?? 1;
  if (!(tipoCambio > 0)) throw fallo('El tipo de cambio de la factura no es válido.');
  if (moneda !== 'CRC' && tipoCambio === 1) avisos.push(`La factura es en ${moneda} y trae tipo de cambio 1.`);

  const lineas = hijos(hijo(raiz, 'DetalleServicio'), 'LineaDetalle').map((l) => leerLinea(l, version));
  let siguiente = Math.max(0, ...lineas.map((l) => l.numero)) + 1;
  for (const c of hijos(raiz, 'OtrosCargos')) {
    const monto = exigir(numero(c, 'MontoCargo'), 'el monto de otro cargo');
    lineas.push({
      numero: siguiente++, cabys: null, codigoComercial: null, descripcion: texto(c, 'Detalle') ?? 'Otro cargo', cantidad: 1, unidad: 'Unid',
      precioUnitario: monto, descuento: 0, subtotal: monto, impuesto: 0, tarifaIva: null, total: monto, cargo: true,
    });
  }
  if (!lineas.length) throw fallo('La factura no trae líneas de detalle.');
  if (new Set(lineas.map((l) => l.numero)).size !== lineas.length) throw fallo('La factura trae números de línea repetidos.');

  const totales = {
    venta: numero(resumen, 'TotalVenta') ?? 0,
    descuentos: numero(resumen, 'TotalDescuentos') ?? 0,
    impuesto: numero(resumen, 'TotalImpuesto') ?? 0,
    otrosCargos: numero(resumen, 'TotalOtrosCargos') ?? 0,
    comprobante: exigir(numero(resumen, 'TotalComprobante'), 'el total del comprobante'),
  };
  const sumaLineas = redondear5(suma(lineas.map((l) => l.total)));
  if (Math.abs(sumaLineas - totales.comprobante) > Math.max(1, totales.comprobante * 0.005)) {
    avisos.push(`Las líneas suman ${sumaLineas} y el total de la factura dice ${totales.comprobante}.`);
  }

  const referencias = hijos(raiz, 'InformacionReferencia').map((r) => ({
    tipoDoc: texto(r, version === '4.4' ? 'TipoDocIR' : 'TipoDoc'),
    numero: texto(r, 'Numero'),
    fecha: texto(r, version === '4.4' ? 'FechaEmisionIR' : 'FechaEmision'),
    codigo: texto(r, 'Codigo'),
    razon: texto(r, 'Razon'),
  }));
  if ((tipo === 'nota_credito' || tipo === 'nota_debito') && !referencias.length) {
    avisos.push('La nota no dice qué factura corrige.');
  }

  const receptorNodo = hijo(raiz, 'Receptor');
  return {
    clase: 'comprobante', version, tipo, clave, consecutivo, fechaEmision, fecha,
    emisor: {
      nombre: exigir(texto(emisorNodo, 'Nombre'), 'el nombre del emisor'), cedula,
      tipoCedula: texto(emisorNodo, 'Identificacion', 'Tipo'), nombreComercial: texto(emisorNodo, 'NombreComercial'),
    },
    receptor: receptorNodo ? { nombre: texto(receptorNodo, 'Nombre'), cedula: texto(receptorNodo, 'Identificacion', 'Numero') } : null,
    moneda, tipoCambio, lineas, totales, referencias, avisos,
  };
}

function leerRespuesta(raiz: NodoXml, version: VersionHacienda): RespuestaHacienda {
  const clave = exigir(texto(raiz, 'Clave'), 'la clave');
  if (!/^\d{50}$/.test(clave)) throw fallo('La clave de la respuesta de Hacienda no tiene 50 dígitos.');
  const codigo = texto(raiz, 'Mensaje');
  const estadoTexto = texto(raiz, 'EstadoMensaje') ?? '';
  const estado = codigo === '1' || codigo === '2' ? 'aceptado' : codigo === '3' ? 'rechazado'
    : /acept/i.test(estadoTexto) ? 'aceptado' : /rechaz/i.test(estadoTexto) ? 'rechazado' : null;
  if (!estado) throw fallo('La respuesta de Hacienda no dice si la factura fue aceptada o rechazada.');
  return {
    clase: 'respuesta', version, clave, estado,
    detalle: (texto(raiz, 'DetalleMensaje') ?? '').replace(/\s+/g, ' ').slice(0, 2000),
    emisorNombre: texto(raiz, 'NombreEmisor'), emisorCedula: texto(raiz, 'NumeroCedulaEmisor'), total: numero(raiz, 'TotalFactura'),
  };
}

/** Lee un XML de Hacienda. Si no es uno (o viene alterado), un ErrorFinca con palabras de la finca. */
export function leerXmlHacienda(entrada: Uint8Array | string): Comprobante | RespuestaHacienda {
  const textoXml = typeof entrada === 'string' ? entrada : new TextDecoder('utf-8', { fatal: false }).decode(entrada);
  let raiz: NodoXml;
  try {
    raiz = leerXml(textoXml);
  } catch (e) {
    if (e instanceof ErrorXml) throw fallo(`${NO_ES} ${e.message}`);
    throw e;
  }
  if (OTROS_COMPROBANTES[raiz.nombre]) {
    throw fallo(`Ese XML es ${OTROS_COMPROBANTES[raiz.nombre]}: por ahora el agente lee facturas, tiquetes y notas de crédito o débito.`);
  }
  const tipo = RAICES[raiz.nombre];
  if (!tipo && raiz.nombre !== 'MensajeHacienda') throw fallo(NO_ES);
  const version = versionDe(raiz);
  if (version === null) throw fallo(NO_ES);
  if (version !== '4.4' && version !== '4.3') {
    throw fallo(`Esa factura es de la versión ${version} de Hacienda, que ya no se usa: anótela con la foto o el PDF.`);
  }
  return tipo ? leerComprobante(raiz, tipo, version) : leerRespuesta(raiz, version);
}

/** ¿Es un XML (por los primeros bytes)? Después hay que leerlo para saber si es de Hacienda. */
export function pareceXml(b: Uint8Array): boolean {
  let i = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  while (i < b.length && i < 64 && (b[i] === 0x20 || b[i] === 0x0a || b[i] === 0x0d || b[i] === 0x09)) i++;
  if (b[i] !== 0x3c) return false; // '<'
  const siguiente = b[i + 1];
  // <?xml ...  o directamente <Elemento
  return siguiente === 0x3f || (siguiente !== undefined && ((siguiente >= 0x41 && siguiente <= 0x5a) || (siguiente >= 0x61 && siguiente <= 0x7a)));
}
