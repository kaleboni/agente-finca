import { documentoDeSalida } from '../documentos/api.js';

/** En el chat: si una herramienta devolvió un documento (por ejemplo un Excel generado), una ficha para abrirlo. */
export function DocumentoChip({ salida, onAbrir }: { salida: unknown; onAbrir(id: string): void }) {
  const d = documentoDeSalida(salida);
  if (!d) return null;
  return (
    <button type="button" className="documento-chip" onClick={() => onAbrir(d.documentoId)}>
      <span aria-hidden="true">{d.nombre.endsWith('.pdf') ? '📄' : '📊'}</span> {d.nombre} · <strong>Abrir</strong>
    </button>
  );
}
