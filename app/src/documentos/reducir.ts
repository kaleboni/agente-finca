/** Medidas para que el lado mayor no pase de `maximo`, conservando la proporción y sin agrandar. */
export function medidasReducidas(ancho: number, alto: number, maximo: number): { ancho: number; alto: number } {
  const mayor = Math.max(ancho, alto);
  if (mayor <= maximo) return { ancho, alto };
  const f = maximo / mayor;
  return { ancho: Math.round(ancho * f), alto: Math.round(alto * f) };
}

async function aJpeg(imagen: ImageBitmap, maximo: number, calidad: number): Promise<Blob> {
  const m = medidasReducidas(imagen.width, imagen.height, maximo);
  const lienzo = document.createElement('canvas');
  lienzo.width = m.ancho;
  lienzo.height = m.alto;
  const c = lienzo.getContext('2d');
  if (!c) throw new Error('Este teléfono no pudo procesar la foto.');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, m.ancho, m.alto);
  c.drawImage(imagen, 0, 0, m.ancho, m.alto);
  return new Promise((ok, mal) => lienzo.toBlob((b) => (b ? ok(b) : mal(new Error('No se pudo reducir la foto.'))), 'image/jpeg', calidad));
}

/** Foto reducida (1600 px, JPEG 0,8) y su miniatura (320 px) antes de subir: con poca señal, cada kilobyte cuenta. */
export async function reducirImagen(archivo: File): Promise<{ archivo: Blob; miniatura: Blob }> {
  const imagen = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  try {
    return { archivo: await aJpeg(imagen, 1600, 0.8), miniatura: await aJpeg(imagen, 320, 0.7) };
  } finally {
    imagen.close();
  }
}
