import PDFDocument from 'pdfkit';

export interface SeccionPdf {
  titulo: string;
  columnas?: string[];
  filas?: (string | number)[][];
  texto?: string[];
}

// WinAnsi (la codificación de las fuentes estándar de PDF): Latin-1 más estos signos.
const EXTRA_WINANSI = new Set([...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ']);

/**
 * Texto apto para las fuentes estándar del PDF (sin embeber fuentes): el colón ₡ no existe en WinAnsi, así que se
 * escribe ¢ (uso común en Costa Rica); los espacios finos de los números pasan a espacio duro; lo demás fuera de WinAnsi se quita.
 */
export function paraPdf(s: string): string {
  return [...s.replace(/₡/g, '¢').replace(/[  ]/g, ' ')]
    .filter((c) => c.codePointAt(0)! <= 0xff || EXTRA_WINANSI.has(c))
    .join('');
}

const numero = new Intl.NumberFormat('es-CR', { maximumFractionDigits: 2 });
const celda = (v: string | number) => paraPdf(typeof v === 'number' ? numero.format(v) : v);

const MARGEN = 40;
const TAM = 9;
const ALTO_FILA = 15;

/** Un PDF carta vertical con título, subtítulo y secciones de texto o tablas (el encabezado se repite en cada página). */
export interface ImagenPdf {
  titulo: string;
  bytes: Uint8Array;
}

/** JPEG o PNG: lo único que el PDF puede llevar como página (una webp queda fuera). */
export const imagenSirve = (mime: string) => mime === 'image/jpeg' || mime === 'image/png';

export async function armarPdf(d: { titulo: string; subtitulo: string; secciones: SeccionPdf[]; pie?: string; imagenes?: ImagenPdf[] }, opciones: { comprimir?: boolean } = {}): Promise<Uint8Array> {
  const doc = new PDFDocument({ size: 'LETTER', margin: MARGEN, compress: opciones.comprimir ?? true, info: { Title: paraPdf(d.titulo), Producer: 'Agente de la finca' } });
  const partes: Buffer[] = [];
  doc.on('data', (b: Buffer) => partes.push(b));
  const fin = new Promise<void>((r) => doc.on('end', () => r()));

  const ancho = doc.page.width - MARGEN * 2;
  const limite = () => doc.page.height - MARGEN - 20;

  doc.font('Helvetica-Bold').fontSize(16).fillColor('#2F5D3A').text(paraPdf(d.titulo), { width: ancho });
  doc.font('Helvetica').fontSize(10).fillColor('#5E655F').text(paraPdf(d.subtitulo), { width: ancho });
  doc.moveDown(0.8);

  for (const s of d.secciones) {
    if (doc.y + 40 > limite()) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#1F2420').text(paraPdf(s.titulo), MARGEN, doc.y, { width: ancho });
    doc.moveDown(0.3);
    for (const linea of s.texto ?? []) {
      doc.font('Helvetica').fontSize(TAM + 1).fillColor('#1F2420').text(paraPdf(linea), MARGEN, doc.y, { width: ancho });
    }
    if (s.columnas && s.filas) tabla(doc, s.columnas, s.filas, ancho, limite);
    doc.moveDown(0.8);
  }
  if (d.pie) {
    if (doc.y + 30 > limite()) doc.addPage();
    doc.font('Helvetica-Oblique').fontSize(8).fillColor('#5E655F').text(paraPdf(d.pie), MARGEN, doc.y, { width: ancho });
  }
  // Cada imagen (una factura fotografiada) en su propia página, con su nombre arriba.
  for (const img of d.imagenes ?? []) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#1F2420').text(paraPdf(img.titulo), MARGEN, MARGEN, { width: ancho });
    const y = doc.y + 6;
    doc.image(Buffer.from(img.bytes), MARGEN, y, { fit: [ancho, doc.page.height - y - MARGEN], align: 'center' });
  }
  doc.end();
  await fin;
  return new Uint8Array(Buffer.concat(partes));
}

function tabla(doc: PDFKit.PDFDocument, columnas: string[], filas: (string | number)[][], ancho: number, limite: () => number): void {
  const textos = filas.map((f) => f.map(celda));
  doc.fontSize(TAM);
  const natural = columnas.map((c, i) => {
    doc.font('Helvetica-Bold');
    let w = doc.widthOfString(paraPdf(c));
    doc.font('Helvetica');
    for (const f of textos) w = Math.max(w, doc.widthOfString(f[i] ?? ''));
    return w + 10;
  });
  const total = natural.reduce((s, w) => s + w, 0);
  // La tabla ocupa todo el ancho; las columnas de números o montos (¢, dígitos) van a la derecha.
  const anchos = natural.map((w) => (w * ancho) / total);
  const pareceNumero = (v: string | number | undefined) => v === undefined || v === '' || typeof v === 'number' || /^[-¢\d]/.test(paraPdf(v));
  const esNumero = columnas.map((_, i) => i > 0 && filas.length > 0 && filas.every((f) => pareceNumero(f[i])));

  const fila = (valores: string[], encabezado: boolean) => {
    const y = doc.y;
    if (encabezado) doc.rect(MARGEN, y - 2, ancho, ALTO_FILA).fill('#E3EBDF');
    doc.font(encabezado ? 'Helvetica-Bold' : 'Helvetica').fontSize(TAM).fillColor('#1F2420');
    let x = MARGEN;
    valores.forEach((v, i) => {
      doc.text(v, x + 4, y + 1, { width: anchos[i] - 8, height: ALTO_FILA, lineBreak: false, ellipsis: true, align: esNumero[i] ? 'right' : 'left' });
      x += anchos[i];
    });
    doc.moveTo(MARGEN, y + ALTO_FILA - 2).lineTo(MARGEN + ancho, y + ALTO_FILA - 2).lineWidth(0.4).strokeColor('#D8D1C2').stroke();
    doc.x = MARGEN;
    doc.y = y + ALTO_FILA;
  };

  const encabezados = columnas.map(paraPdf);
  if (doc.y + ALTO_FILA * 2 > limite()) doc.addPage();
  fila(encabezados, true);
  for (const f of textos) {
    if (doc.y + ALTO_FILA > limite()) {
      doc.addPage();
      fila(encabezados, true);
    }
    fila(f, false);
  }
}

export const MIME_PDF = 'application/pdf';
