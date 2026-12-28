const FUERTES = new Set(['si', 'ok', 'okey', 'okay', 'dale', 'dele', 'bien', 'correcto', 'perfecto', 'confirmo', 'confirmado', 'guardelo', 'guardela', 'guardelos', 'guardelas', 'guarde', 'guardar', 'guardalo', 'listo']);
const SUAVES = new Set(['esta', 'asi', 'todo', 'por', 'favor', 'porfa', 'gracias', 'claro', 'senor', 'pues', 'ya', 'y']);

/** «sí», «dele», «está bien así, guárdelo»: solo si TODO el mensaje es un sí. Si trae algo más (un dato, un «no»), no lo es. */
export function esAfirmacion(texto: string): boolean {
  const palabras = texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  return palabras.length > 0 && palabras.length <= 8 && palabras.some((p) => FUERTES.has(p)) && palabras.every((p) => FUERTES.has(p) || SUAVES.has(p));
}
