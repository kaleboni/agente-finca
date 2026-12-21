/**
 * XML de Hacienda de prueba, armados como los de verdad (estructura de los anexos 4.4 y 4.3) pero con datos inventados:
 * ningún nombre ni cédula es de una persona o empresa real. La clave se arma con la misma regla que Hacienda.
 */
export interface LineaPrueba {
  detalle: string;
  cabys?: string | null;
  cantidad: number;
  unidad?: string;
  precio: number;
  descuento?: number;
  /** Tarifa de IVA en % (13, 1...). 0 = exento (sin impuesto). */
  iva?: number;
}

export interface FacturaPrueba {
  version?: '4.4' | '4.3';
  tipo?: 'factura' | 'tiquete' | 'nota_credito' | 'nota_debito';
  numero?: number;
  fecha?: string;
  emisor?: string;
  cedula?: string;
  moneda?: string;
  tipoCambio?: number;
  lineas?: LineaPrueba[];
  otrosCargos?: { detalle: string; monto: number }[];
  /** Clave de la factura que corrige (notas). */
  referencia?: string;
  /** Para alterar el XML en las pruebas. */
  clave?: string;
  bom?: boolean;
}

const RAIZ = { factura: 'FacturaElectronica', tiquete: 'TiqueteElectronico', nota_credito: 'NotaCreditoElectronica', nota_debito: 'NotaDebitoElectronica' };
const NS = { factura: 'facturaElectronica', tiquete: 'tiqueteElectronico', nota_credito: 'notaCreditoElectronica', nota_debito: 'notaDebitoElectronica' };
const COD = { factura: '01', nota_debito: '02', nota_credito: '03', tiquete: '04' };

export const EMISOR_PRUEBA = { nombre: 'Agroveterinaria La Prueba S.A.', cedula: '3101999999' };
const r5 = (n: number) => (Math.round(n * 100000) / 100000).toFixed(5);

export function consecutivoDe(tipo: keyof typeof COD, numero: number): string {
  return `00100001${COD[tipo]}${String(numero).padStart(10, '0')}`;
}

export function claveDe(f: { tipo?: keyof typeof COD; numero?: number; fecha?: string; cedula?: string }): string {
  const fecha = f.fecha ?? '2026-12-10T09:15:00-06:00';
  const ddmmaa = `${fecha.slice(8, 10)}${fecha.slice(5, 7)}${fecha.slice(2, 4)}`;
  return `506${ddmmaa}${(f.cedula ?? EMISOR_PRUEBA.cedula).padStart(12, '0')}${consecutivoDe(f.tipo ?? 'factura', f.numero ?? 123)}112345678`;
}

/** Una factura (o tiquete o nota) de Hacienda en texto XML. */
export function xmlFactura(f: FacturaPrueba = {}): string {
  const version = f.version ?? '4.4';
  const tipo = f.tipo ?? 'factura';
  const numero = f.numero ?? 123;
  const fecha = f.fecha ?? '2026-12-10T09:15:00-06:00';
  const cedula = f.cedula ?? EMISOR_PRUEBA.cedula;
  const lineas = f.lineas ?? [
    { detalle: 'Concentrado para ganado 46 kg', cabys: '2399100000100', cantidad: 10, unidad: 'Unid', precio: 15000, iva: 1 },
    { detalle: 'Desparasitante inyectable 500 ml', cabys: '3004909900200', cantidad: 1, unidad: 'Unid', precio: 22000, iva: 13 },
  ];
  const cabysTag = version === '4.4' ? 'CodigoCABYS' : 'Codigo';
  let totalVenta = 0;
  let totalDesc = 0;
  let totalImp = 0;
  const detalle = lineas.map((l, i) => {
    const montoTotal = l.cantidad * l.precio;
    const desc = l.descuento ?? 0;
    const sub = montoTotal - desc;
    const imp = l.iva ? sub * (l.iva / 100) : 0;
    totalVenta += montoTotal;
    totalDesc += desc;
    totalImp += imp;
    const codigoTarifa = version === '4.4' ? 'CodigoTarifaIVA' : 'CodigoTarifa';
    return `<LineaDetalle><NumeroLinea>${i + 1}</NumeroLinea>${l.cabys === null ? '' : `<${cabysTag}>${l.cabys ?? '2399100000100'}</${cabysTag}>`}`
      + `<CodigoComercial><Tipo>04</Tipo><Codigo>ART-${i + 1}</Codigo></CodigoComercial>`
      + `<Cantidad>${r5(l.cantidad)}</Cantidad><UnidadMedida>${l.unidad ?? 'Unid'}</UnidadMedida><Detalle>${l.detalle.replace(/&/g, '&amp;')}</Detalle>`
      + `<PrecioUnitario>${r5(l.precio)}</PrecioUnitario><MontoTotal>${r5(montoTotal)}</MontoTotal>`
      + (desc ? `<Descuento><MontoDescuento>${r5(desc)}</MontoDescuento><NaturalezaDescuento>Pronto pago</NaturalezaDescuento></Descuento>` : '')
      + `<SubTotal>${r5(sub)}</SubTotal><BaseImponible>${r5(sub)}</BaseImponible>`
      + (l.iva ? `<Impuesto><Codigo>01</Codigo><${codigoTarifa}>08</${codigoTarifa}><Tarifa>${r5(l.iva)}</Tarifa><Monto>${r5(imp)}</Monto></Impuesto><ImpuestoNeto>${r5(imp)}</ImpuestoNeto>` : '')
      + `<MontoTotalLinea>${r5(sub + imp)}</MontoTotalLinea></LineaDetalle>`;
  }).join('');
  const cargos = f.otrosCargos ?? [];
  const totalCargos = cargos.reduce((s, c) => s + c.monto, 0);
  const otros = cargos.map((c) => `<OtrosCargos><${version === '4.4' ? 'TipoDocumentoOC' : 'TipoDocumento'}>99</${version === '4.4' ? 'TipoDocumentoOC' : 'TipoDocumento'}>`
    + `<Detalle>${c.detalle}</Detalle><MontoCargo>${r5(c.monto)}</MontoCargo></OtrosCargos>`).join('');
  const moneda = f.moneda ?? 'CRC';
  const ref = f.referencia
    ? `<InformacionReferencia><${version === '4.4' ? 'TipoDocIR' : 'TipoDoc'}>01</${version === '4.4' ? 'TipoDocIR' : 'TipoDoc'}><Numero>${f.referencia}</Numero>`
      + `<${version === '4.4' ? 'FechaEmisionIR' : 'FechaEmision'}>2026-12-10T09:15:00-06:00</${version === '4.4' ? 'FechaEmisionIR' : 'FechaEmision'}>`
      + `<Codigo>${tipo === 'nota_credito' ? '01' : '04'}</Codigo><Razon>Devolución de producto</Razon></InformacionReferencia>`
    : '';
  const raiz = RAIZ[tipo];
  const clave = f.clave ?? claveDe({ tipo, numero, fecha, cedula });
  return `${f.bom ? '\uFEFF' : ''}<?xml version="1.0" encoding="utf-8"?>
<${raiz} xmlns="https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v${version}/${NS[tipo]}" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Clave>${clave}</Clave>
  ${version === '4.4' ? '<ProveedorSistemas>3101000000</ProveedorSistemas><CodigoActividadEmisor>477301</CodigoActividadEmisor>' : '<CodigoActividad>477301</CodigoActividad>'}
  <NumeroConsecutivo>${consecutivoDe(tipo, numero)}</NumeroConsecutivo>
  <FechaEmision>${fecha}</FechaEmision>
  <Emisor><Nombre>${f.emisor ?? EMISOR_PRUEBA.nombre}</Nombre><Identificacion><Tipo>02</Tipo><Numero>${cedula}</Numero></Identificacion>
    <NombreComercial>La Prueba</NombreComercial><CorreoElectronico>facturas@ejemplo.test</CorreoElectronico></Emisor>
  ${tipo === 'tiquete' ? '' : '<Receptor><Nombre>Finca de Prueba</Nombre><Identificacion><Tipo>02</Tipo><Numero>3102888888</Numero></Identificacion></Receptor>'}
  <CondicionVenta>01</CondicionVenta>
  ${version === '4.3' ? '<MedioPago>01</MedioPago>' : ''}
  <DetalleServicio>${detalle}</DetalleServicio>
  ${otros}
  <ResumenFactura>
    <CodigoTipoMoneda><CodigoMoneda>${moneda}</CodigoMoneda><TipoCambio>${r5(f.tipoCambio ?? 1)}</TipoCambio></CodigoTipoMoneda>
    <TotalVenta>${r5(totalVenta)}</TotalVenta><TotalDescuentos>${r5(totalDesc)}</TotalDescuentos><TotalVentaNeta>${r5(totalVenta - totalDesc)}</TotalVentaNeta>
    <TotalImpuesto>${r5(totalImp)}</TotalImpuesto><TotalOtrosCargos>${r5(totalCargos)}</TotalOtrosCargos>
    ${version === '4.4' ? '<MedioPago><TipoMedioPago>01</TipoMedioPago></MedioPago>' : ''}
    <TotalComprobante>${r5(totalVenta - totalDesc + totalImp + totalCargos)}</TotalComprobante>
  </ResumenFactura>
  ${ref}
  <ds:Signature Id="firma"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/></ds:SignedInfo><ds:SignatureValue>QUJD</ds:SignatureValue></ds:Signature>
</${raiz}>`;
}

/** La respuesta de Hacienda (MensajeHacienda) para una clave. */
export function xmlRespuesta(clave: string, estado: 'aceptado' | 'rechazado' = 'aceptado', version: '4.4' | '4.3' = '4.4'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<MensajeHacienda xmlns="https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v${version}/mensajeHacienda">
  <Clave>${clave}</Clave>
  <NombreEmisor>${EMISOR_PRUEBA.nombre}</NombreEmisor><TipoIdentificacionEmisor>02</TipoIdentificacionEmisor><NumeroCedulaEmisor>${EMISOR_PRUEBA.cedula}</NumeroCedulaEmisor>
  <NombreReceptor>Finca de Prueba</NombreReceptor><TipoIdentificacionReceptor>02</TipoIdentificacionReceptor><NumeroCedulaReceptor>3102888888</NumeroCedulaReceptor>
  <Mensaje>${estado === 'aceptado' ? 1 : 3}</Mensaje>
  ${version === '4.4' ? `<EstadoMensaje>${estado === 'aceptado' ? 'Aceptado' : 'Rechazado'}</EstadoMensaje>` : ''}
  <DetalleMensaje>${estado === 'aceptado' ? 'Este comprobante fue aceptado en el ambiente de pruebas.' : 'El comprobante tiene errores en el total del impuesto.'}</DetalleMensaje>
  <MontoTotalImpuesto>4360.00000</MontoTotalImpuesto><TotalFactura>176360.00000</TotalFactura>
</MensajeHacienda>`;
}
