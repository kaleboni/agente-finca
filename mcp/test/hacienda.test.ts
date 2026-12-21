import { describe, expect, it } from 'vitest';
import { diaCostaRica, leerXmlHacienda, pareceXml, type Comprobante, type RespuestaHacienda } from '../src/documentos/hacienda.js';
import { reconocerArchivo } from '../src/documentos/tipos-archivo.js';
import { leerXml } from '../src/documentos/xml.js';
import { claveDe, EMISOR_PRUEBA, xmlFactura, xmlRespuesta } from './ayuda/hacienda.js';

const comprobante = (x: string) => leerXmlHacienda(x) as Comprobante;
const bytes = (s: string) => new TextEncoder().encode(s);

describe('lector de XML mínimo', () => {
  it('lee elementos con prefijo, atributos, entidades, CDATA y comentarios', () => {
    const r = leerXml(`<?xml version="1.0"?><!-- hola --><a:Raiz xmlns:a="x" b='1'><Hijo>Pan &amp; leche &#233;&#xE9;</Hijo><Otro><![CDATA[<no es etiqueta>]]></Otro><Vacio/></a:Raiz>`);
    expect(r.nombre).toBe('Raiz');
    expect(r.atributos).toEqual({ 'xmlns:a': 'x', b: '1' });
    expect(r.hijos.map((h) => h.nombre)).toEqual(['Hijo', 'Otro', 'Vacio']);
    expect(r.hijos[0].texto).toBe('Pan & leche éé');
    expect(r.hijos[1].texto).toBe('<no es etiqueta>');
  });

  it('rechaza DOCTYPE y entidades declaradas (bomba de entidades, archivos del servidor)', () => {
    const bomba = '<?xml version="1.0"?><!DOCTYPE lol [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;">]><FacturaElectronica>&lol2;</FacturaElectronica>';
    expect(() => leerXml(bomba)).toThrow(/DOCTYPE/);
    expect(() => leerXml('<!DOCTYPE x SYSTEM "file:///etc/passwd"><x/>')).toThrow(/DOCTYPE/);
    expect(() => leerXml('<a>&desconocida;</a>')).toThrow(/entidad desconocida/);
    expect(() => leerXml('<a>pan & leche</a>')).toThrow(/& suelto/);
  });

  it('rechaza XML mal formado', () => {
    expect(() => leerXml('<a><b></a>')).toThrow();
    expect(() => leerXml('<a>')).toThrow(/cortado/);
    expect(() => leerXml('<a/><b/>')).toThrow(/más de un elemento/);
    expect(() => leerXml('hola')).toThrow();
  });
});

describe('reconocer el XML por los bytes', () => {
  it('con o sin declaración, con BOM y espacios al inicio', () => {
    expect(pareceXml(bytes('<?xml version="1.0"?><a/>'))).toBe(true);
    expect(pareceXml(bytes('\uFEFF  \n<FacturaElectronica/>'))).toBe(true);
    expect(pareceXml(bytes('%PDF-1.4'))).toBe(false);
    expect(pareceXml(bytes('hola <a/>'))).toBe(false);
    expect(reconocerArchivo(bytes(xmlFactura()))).toEqual({ mime: 'application/xml', extension: 'xml' });
    expect(reconocerArchivo(bytes('%PDF-1.4\n'))?.mime).toBe('application/pdf');
  });
});

describe('comprobantes de Hacienda', () => {
  it('factura 4.4: clave, consecutivo, emisor, líneas con CABYS, impuesto y totales', () => {
    const c = comprobante(xmlFactura());
    expect(c).toMatchObject({
      clase: 'comprobante', version: '4.4', tipo: 'factura', clave: claveDe({}), consecutivo: '00100001010000000123', fecha: '2026-12-10',
      emisor: { nombre: EMISOR_PRUEBA.nombre, cedula: EMISOR_PRUEBA.cedula, tipoCedula: '02', nombreComercial: 'La Prueba' },
      receptor: { nombre: 'Finca de Prueba', cedula: '3102888888' }, moneda: 'CRC', tipoCambio: 1, avisos: [],
    });
    expect(c.lineas).toHaveLength(2);
    expect(c.lineas[0]).toMatchObject({
      numero: 1, cabys: '2399100000100', codigoComercial: 'ART-1', descripcion: 'Concentrado para ganado 46 kg', cantidad: 10, unidad: 'Unid',
      precioUnitario: 15000, descuento: 0, subtotal: 150000, impuesto: 1500, tarifaIva: 1, total: 151500, cargo: false,
    });
    expect(c.lineas[1]).toMatchObject({ cabys: '3004909900200', impuesto: 2860, tarifaIva: 13, total: 24860 });
    expect(c.totales).toEqual({ venta: 172000, descuentos: 0, impuesto: 4360, otrosCargos: 0, comprobante: 176360 });
  });

  it('factura 4.3: el CABYS viene en Codigo y también se lee', () => {
    const c = comprobante(xmlFactura({ version: '4.3' }));
    expect(c.version).toBe('4.3');
    expect(c.lineas.map((l) => l.cabys)).toEqual(['2399100000100', '3004909900200']);
    expect(c.totales.comprobante).toBe(176360);
  });

  it('tiquete (sin receptor), descuentos, líneas exentas y otros cargos', () => {
    const c = comprobante(xmlFactura({
      tipo: 'tiquete', lineas: [{ detalle: 'Sal mineral', cabys: '2399100000300', cantidad: 2, precio: 9000, descuento: 1000 }],
      otrosCargos: [{ detalle: 'Flete a la finca', monto: 5000 }],
    }));
    expect(c.tipo).toBe('tiquete');
    expect(c.receptor).toBeNull();
    expect(c.lineas[0]).toMatchObject({ descuento: 1000, subtotal: 17000, impuesto: 0, tarifaIva: null, total: 17000 });
    expect(c.lineas[1]).toMatchObject({ numero: 2, cargo: true, descripcion: 'Flete a la finca', total: 5000, cabys: null });
    expect(c.totales.comprobante).toBe(22000);
    expect(c.avisos).toEqual([]);
  });

  it('en dólares: moneda y tipo de cambio', () => {
    const c = comprobante(xmlFactura({ moneda: 'USD', tipoCambio: 506.25, lineas: [{ detalle: 'Bomba de mochila', cantidad: 1, precio: 100, iva: 13 }] }));
    expect(c).toMatchObject({ moneda: 'USD', tipoCambio: 506.25 });
    expect(c.lineas[0].total).toBe(113);
  });

  it('nota de crédito y de débito, 4.4 y 4.3: la clave de la factura que corrigen', () => {
    const original = claveDe({});
    const nc = comprobante(xmlFactura({ tipo: 'nota_credito', numero: 7, referencia: original }));
    expect(nc.tipo).toBe('nota_credito');
    expect(nc.referencias).toEqual([{ tipoDoc: '01', numero: original, fecha: '2026-12-10T09:15:00-06:00', codigo: '01', razon: 'Devolución de producto' }]);
    const nc43 = comprobante(xmlFactura({ tipo: 'nota_credito', numero: 8, referencia: original, version: '4.3' }));
    expect(nc43.referencias[0]).toMatchObject({ tipoDoc: '01', numero: original, fecha: '2026-12-10T09:15:00-06:00' });
    expect(comprobante(xmlFactura({ tipo: 'nota_debito', numero: 9, referencia: original })).tipo).toBe('nota_debito');
    expect(comprobante(xmlFactura({ tipo: 'nota_credito', numero: 10 })).avisos).toContain('La nota no dice qué factura corrige.');
  });

  it('con BOM y desde bytes', () => {
    expect((leerXmlHacienda(bytes(xmlFactura({ bom: true }))) as Comprobante).consecutivo).toBe('00100001010000000123');
  });

  it('el día de Costa Rica aunque la hora venga en UTC', () => {
    expect(diaCostaRica('2026-12-11T03:00:00Z')).toBe('2026-12-10');
    expect(diaCostaRica('2026-12-10T23:30:00-06:00')).toBe('2026-12-10');
    expect(diaCostaRica('2026-12-10T09:15:00')).toBe('2026-12-10');
    const c = comprobante(xmlFactura({ fecha: '2026-12-11T03:00:00Z' }));
    expect(c.fecha).toBe('2026-12-10');
  });
});

describe('XML alterados o que no son facturas', () => {
  it('la clave tiene que cuadrar con el consecutivo, el tipo y la cédula', () => {
    const buena = claveDe({});
    const otroConsecutivo = buena.slice(0, 21) + claveDe({ numero: 999 }).slice(21);
    expect(() => leerXmlHacienda(xmlFactura({ clave: otroConsecutivo }))).toThrow('La clave no cuadra con el consecutivo');
    const otraCedula = buena.slice(0, 9) + '000003101111111'.slice(3) + buena.slice(21);
    expect(() => leerXmlHacienda(xmlFactura({ clave: otraCedula }))).toThrow('La clave no cuadra con la cédula');
    expect(() => leerXmlHacienda(xmlFactura({ clave: '123' }))).toThrow('50 dígitos');
    // Una factura que dice ser nota de crédito pero con consecutivo de factura.
    const x = xmlFactura().replace(/FacturaElectronica/g, 'NotaCreditoElectronica').replace('facturaElectronica', 'notaCreditoElectronica');
    expect(() => leerXmlHacienda(x)).toThrow('otro tipo de comprobante');
  });

  it('la fecha de la clave distinta solo deja un aviso', () => {
    const x = xmlFactura().replace('<FechaEmision>2026-12-10', '<FechaEmision>2026-12-12');
    expect(comprobante(x).avisos).toContain('La fecha de la clave no coincide con la fecha de emisión.');
  });

  it('si las líneas no suman el total, avisa', () => {
    const x = xmlFactura().replace('<TotalComprobante>176360.00000', '<TotalComprobante>200000.00000');
    expect(comprobante(x).avisos[0]).toMatch(/suman 176360 y el total de la factura dice 200000/);
  });

  it('otros XML: no son de Hacienda, versión vieja, compra o exportación, faltan datos', () => {
    expect(() => leerXmlHacienda('<?xml version="1.0"?><Pedido><Item/></Pedido>')).toThrow('no es una factura electrónica de Hacienda');
    expect(() => leerXmlHacienda('<FacturaElectronica xmlns="https://otro.ejemplo/factura"/>')).toThrow('no es una factura electrónica de Hacienda');
    expect(() => leerXmlHacienda(xmlFactura().replace(/v4\.4/g, 'v4.2'))).toThrow('versión 4.2');
    expect(() => leerXmlHacienda('<FacturaElectronicaCompra xmlns="https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/facturaElectronicaCompra"/>'))
      .toThrow('factura electrónica de compra');
    expect(() => leerXmlHacienda(xmlFactura().replace(/<Emisor>[\s\S]*<\/Emisor>/, ''))).toThrow('no trae el emisor');
    expect(() => leerXmlHacienda(xmlFactura().replace(/<DetalleServicio>[\s\S]*<\/DetalleServicio>/, '<DetalleServicio/>'))).toThrow('no trae líneas');
    expect(() => leerXmlHacienda(xmlFactura().replace('<Cantidad>10.00000', '<Cantidad>diez'))).toThrow('no se entiende');
    expect(() => leerXmlHacienda('<FacturaElectronica')).toThrow('no es una factura electrónica de Hacienda');
  });
});

describe('respuesta de Hacienda', () => {
  it('aceptada y rechazada, 4.4 y 4.3', () => {
    const clave = claveDe({});
    expect(leerXmlHacienda(xmlRespuesta(clave))).toMatchObject({
      clase: 'respuesta', version: '4.4', clave, estado: 'aceptado', emisorCedula: EMISOR_PRUEBA.cedula, total: 176360,
    } satisfies Partial<RespuestaHacienda>);
    const r = leerXmlHacienda(xmlRespuesta(clave, 'rechazado', '4.3')) as RespuestaHacienda;
    expect(r).toMatchObject({ version: '4.3', estado: 'rechazado' });
    expect(r.detalle).toMatch(/errores en el total/);
  });
});
