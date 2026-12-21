import { pareceXml } from './hacienda.js';

export type TipoArchivo =
  | { mime: 'image/jpeg'; extension: 'jpg' }
  | { mime: 'image/png'; extension: 'png' }
  | { mime: 'image/webp'; extension: 'webp' }
  | { mime: 'application/pdf'; extension: 'pdf' }
  | { mime: 'application/xml'; extension: 'xml' };

const empieza = (b: Uint8Array, firma: number[], desde = 0) => firma.every((x, i) => b[desde + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/**
 * Qué es un archivo según sus primeros bytes (no por el nombre ni por lo que diga el navegador).
 * Un XML solo se acepta si además es de Hacienda: eso lo revisa la ruta leyéndolo.
 */
export function reconocerArchivo(b: Uint8Array): TipoArchivo | null {
  if (b.length < 4) return null;
  if (empieza(b, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', extension: 'jpg' };
  if (b.length >= 8 && empieza(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: 'image/png', extension: 'png' };
  if (b.length >= 12 && empieza(b, ascii('RIFF')) && empieza(b, ascii('WEBP'), 8)) return { mime: 'image/webp', extension: 'webp' };
  if (b.length >= 5 && empieza(b, ascii('%PDF-'))) return { mime: 'application/pdf', extension: 'pdf' };
  if (pareceXml(b)) return { mime: 'application/xml', extension: 'xml' };
  return null;
}
