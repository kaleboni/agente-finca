import { describe, expect, it } from 'vitest';
import { armarXlsx, crc32, zipSinComprimir, type Hoja } from '../src/documentos/xlsx.js';

const te = new TextEncoder();
const td = new TextDecoder();

/** Lector mínimo de zip sin compresión: nombre → contenido, recorriendo los encabezados locales. */
function leerZip(z: Uint8Array): Map<string, string> {
  const v = new DataView(z.buffer, z.byteOffset, z.byteLength);
  const archivos = new Map<string, string>();
  let p = 0;
  while (v.getUint32(p, true) === 0x04034b50) {
    const tam = v.getUint32(p + 18, true);
    const largoNombre = v.getUint16(p + 26, true);
    const nombre = td.decode(z.subarray(p + 30, p + 30 + largoNombre));
    const inicio = p + 30 + largoNombre;
    const datos = z.subarray(inicio, inicio + tam);
    expect(crc32(datos), nombre).toBe(v.getUint32(p + 14, true));
    archivos.set(nombre, td.decode(datos));
    p = inicio + tam;
  }
  expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50);
  return archivos;
}

const hoja = (filas: (string | number)[][], extra: Partial<Hoja> = {}): Hoja => ({
  nombre: 'Registro Ingreso', titulo: 'Registro de Ingreso de Animales', encabezados: ['ID', 'Peso (kg)', 'Obs'], anchos: [8, 11, 20],
  filas, totales: ['TOTALES:', 600, ''], ...extra,
});

describe('crc32 y zip', () => {
  it('crc32 conocido', () => {
    expect(crc32(te.encode('123456789'))).toBe(0xcbf43926);
  });

  it('zip con dos archivos que se leen de vuelta', () => {
    const z = zipSinComprimir([{ nombre: 'a.txt', contenido: te.encode('hola') }, { nombre: 'b/c.xml', contenido: te.encode('<x/>') }]);
    expect(Array.from(z.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect([...leerZip(z)]).toEqual([['a.txt', 'hola'], ['b/c.xml', '<x/>']]);
  });
});

describe('Excel', () => {
  it('trae las partes de un libro de Excel', () => {
    const z = leerZip(armarXlsx([hoja([['T1', 300, '']])], 'BIV'));
    expect([...z.keys()]).toEqual(expect.arrayContaining([
      '[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']));
  });

  it('título, finca, encabezados, números como números y totales', () => {
    const xml = leerZip(armarXlsx([hoja([['T1', 1234.5, 'ok']])], 'BIV')).get('xl/worksheets/sheet1.xml')!;
    expect(xml).toContain('<t>Registro de Ingreso de Animales</t>');
    expect(xml).toContain('<t>BIV</t>');
    expect(xml).toContain('<c r="B3" s="3" t="inlineStr"><is><t>Peso (kg)</t></is></c>');
    expect(xml).toContain('<c r="B4" s="4"><v>1234.5</v></c>');
    expect(xml).toContain('<c r="A5" s="6" t="inlineStr"><is><t>TOTALES:</t></is></c>');
    expect(xml).toContain('<pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/>');
    expect(xml.indexOf('<mergeCells')).toBeGreaterThan(xml.indexOf('</sheetData>'));
  });

  it('textos raros quedan escapados y sin caracteres de control', () => {
    const xml = leerZip(armarXlsx([hoja([['A & B < "C" ₡ ñ\u0001', 1, '']])], 'Finca & Co')).get('xl/worksheets/sheet1.xml')!;
    expect(xml).toContain('<t>A &amp; B &lt; &quot;C&quot; ₡ ñ</t>');
    expect(xml).toContain('<t>Finca &amp; Co</t>');
    expect(xml).not.toContain('\u0001');
  });

  it('sin filas: sin fila de totales', () => {
    const xml = leerZip(armarXlsx([hoja([])], 'BIV')).get('xl/worksheets/sheet1.xml')!;
    expect(xml).not.toContain('TOTALES');
  });

  it('dos hojas: dos archivos y dos hojas en el libro; solo la primera seleccionada', () => {
    const z = leerZip(armarXlsx([hoja([['T1', 1, '']]), hoja([['T2', 2, '']], { nombre: 'Gastos Finca' })], 'BIV'));
    expect(z.has('xl/worksheets/sheet2.xml')).toBe(true);
    expect(z.get('xl/workbook.xml')!.match(/<sheet /g)).toHaveLength(2);
    expect(z.get('xl/worksheets/sheet2.xml')).toContain('tabSelected="0"');
  });
});
