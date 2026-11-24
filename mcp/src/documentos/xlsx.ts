/**
 * Excel sin librerías: traducción de buildXLSX/createZip/crc32 de la app vieja (ganadera-biv/public/js/exportar.js).
 * Mismo formato: título en la fila 1, la finca en la 2, encabezados en la 3 (congelados), filas alternadas y totales.
 * Cambios: la finca ya no va escrita a mano, el <mergeCells> que quedaba dentro de <sheetData> se quitó (XML inválido)
 * y los caracteres de control se eliminan del texto.
 */

export interface Hoja {
  nombre: string;
  titulo: string;
  encabezados: string[];
  anchos: number[];
  filas: (string | number)[][];
  totales?: (string | number)[];
}

const te = new TextEncoder();

export function crc32(datos: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < datos.length; i++) {
    crc ^= datos[i];
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Zip "almacenado" (sin comprimir), nombres en UTF-8. */
export function zipSinComprimir(archivos: { nombre: string; contenido: Uint8Array }[]): Uint8Array {
  const partes: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let desplazamiento = 0;
  for (const a of archivos) {
    const nombre = te.encode(a.nombre);
    const datos = a.contenido;
    const crc = crc32(datos);
    const local = new Uint8Array(30 + nombre.length + datos.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, datos.length, true);
    lv.setUint32(22, datos.length, true);
    lv.setUint16(26, nombre.length, true);
    local.set(nombre, 30);
    local.set(datos, 30 + nombre.length);

    const cen = new Uint8Array(46 + nombre.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, datos.length, true);
    cv.setUint32(24, datos.length, true);
    cv.setUint16(28, nombre.length, true);
    cv.setUint32(38, 32, true);
    cv.setUint32(42, desplazamiento, true);
    cen.set(nombre, 46);

    partes.push(local);
    central.push(cen);
    desplazamiento += local.length;
  }
  const tamCentral = central.reduce((s, c) => s + c.length, 0);
  const fin = new Uint8Array(22);
  const ev = new DataView(fin.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, archivos.length, true);
  ev.setUint16(10, archivos.length, true);
  ev.setUint32(12, tamCentral, true);
  ev.setUint32(16, desplazamiento, true);
  const todo = [...partes, ...central, fin];
  const salida = new Uint8Array(todo.reduce((s, a) => s + a.length, 0));
  let p = 0;
  for (const a of todo) {
    salida.set(a, p);
    p += a.length;
  }
  return salida;
}

function letraColumna(c: number): string {
  let s = '';
  while (c >= 0) {
    s = String.fromCharCode(65 + (c % 26)) + s;
    c = Math.floor(c / 26) - 1;
  }
  return s;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;
const escXml = (v: unknown) => String(v).replace(CONTROL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const celda = (ref: string, estilo: string, valor: string | number | null | undefined) => {
  if (valor === null || valor === undefined || valor === '') return `<c r="${ref}" s="${estilo}"/>`;
  if (typeof valor === 'number') return Number.isFinite(valor) ? `<c r="${ref}" s="${estilo}"><v>${valor}</v></c>` : `<c r="${ref}" s="${estilo}"/>`;
  return `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t>${escXml(valor)}</t></is></c>`;
};

function xmlHoja(h: Hoja, indice: number, empresa: string): string {
  const cols = h.encabezados.length;
  const ultima = letraColumna(cols - 1);
  let xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  xml += '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">';
  xml += `<sheetViews><sheetView tabSelected="${indice === 0 ? '1' : '0'}" workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`;
  xml += '<cols>';
  for (let i = 0; i < cols; i++) xml += `<col min="${i + 1}" max="${i + 1}" width="${h.anchos[i] ?? 14}" customWidth="1"/>`;
  xml += '</cols><sheetData>';
  xml += `<row r="1" ht="28" customHeight="1">${celda('A1', '1', h.titulo || h.nombre)}`;
  for (let i = 1; i < cols; i++) xml += `<c r="${letraColumna(i)}1" s="1"/>`;
  xml += '</row>';
  xml += `<row r="2" ht="18" customHeight="1">${celda('A2', '2', empresa)}`;
  for (let i = 1; i < cols; i++) xml += `<c r="${letraColumna(i)}2" s="2"/>`;
  xml += '</row><row r="3" ht="22" customHeight="1">';
  h.encabezados.forEach((e, i) => (xml += celda(`${letraColumna(i)}3`, '3', e)));
  xml += '</row>';
  h.filas.forEach((fila, fi) => {
    const rn = fi + 4;
    const estilo = fi % 2 === 0 ? '4' : '5';
    xml += `<row r="${rn}">${fila.map((v, ci) => celda(`${letraColumna(ci)}${rn}`, estilo, v)).join('')}</row>`;
  });
  if (h.filas.length && h.totales) {
    const rn = h.filas.length + 4;
    xml += `<row r="${rn}" ht="20" customHeight="1">${h.totales.map((v, ci) => celda(`${letraColumna(ci)}${rn}`, '6', v)).join('')}</row>`;
  }
  xml += '</sheetData>';
  xml += `<mergeCells count="2"><mergeCell ref="A1:${ultima}1"/><mergeCell ref="A2:${ultima}2"/></mergeCells>`;
  return `${xml}</worksheet>`;
}

const ESTILOS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4">
<font><sz val="10"/><name val="Arial"/></font>
<font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
<font><sz val="9"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
<font><b/><sz val="9"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
</fonts>
<fills count="5">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF3A2F1C"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF2D6A30"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF4F1EB"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFD8D0C2"/></left><right style="thin"><color rgb="FFD8D0C2"/></right><top style="thin"><color rgb="FFD8D0C2"/></top><bottom style="thin"><color rgb="FFD8D0C2"/></bottom></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="4" borderId="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
</cellXfs>
</styleSheet>`;

/** Un libro de Excel (.xlsx) con una hoja por `Hoja`; `empresa` va en la fila 2 de cada hoja. */
export function armarXlsx(hojas: Hoja[], empresa: string): Uint8Array {
  const n = hojas.length;
  const archivos = [
    { nombre: '[Content_Types].xml', contenido: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { nombre: '_rels/.rels', contenido: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { nombre: 'xl/workbook.xml', contenido: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${hojas.map((h, i) => `<sheet name="${escXml(h.nombre.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { nombre: 'xl/_rels/workbook.xml.rels', contenido: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { nombre: 'xl/styles.xml', contenido: ESTILOS },
    ...hojas.map((h, i) => ({ nombre: `xl/worksheets/sheet${i + 1}.xml`, contenido: xmlHoja(h, i, empresa) })),
  ];
  return zipSinComprimir(archivos.map((a) => ({ nombre: a.nombre, contenido: te.encode(a.contenido) })));
}

export const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
