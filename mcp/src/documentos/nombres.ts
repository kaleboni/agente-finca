/** "Finca Doña Ana" → "finca-dona-ana" (para los nombres de archivo). */
export const slugFinca = (nombre: string): string =>
  nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'finca';

/** Un texto apto para nombre de archivo: sin barras ni caracteres raros. */
export const paraNombreArchivo = (s: string): string => s.trim().replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'x';
