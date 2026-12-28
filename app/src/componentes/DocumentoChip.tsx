import { Icono, iconoDeArchivo } from './Iconos.js';
import { documentoDeSalida } from '../documentos/api.js';

/** En el chat: si una herramienta devolvió un documento (por ejemplo un Excel generado), una ficha para abrirlo. */
export function DocumentoChip({ salida, onAbrir }: { salida: unknown; onAbrir(id: string): void }) {
  const d = documentoDeSalida(salida);
  if (!d) return null;
  return (
    <button type="button" className="documento-chip" onClick={() => onAbrir(d.documentoId)}>
      <Icono nombre={iconoDeArchivo(d.nombre)} /> <span className="nombre-ficha">{d.nombre}</span> <strong>Abrir</strong>
    </button>
  );
}
