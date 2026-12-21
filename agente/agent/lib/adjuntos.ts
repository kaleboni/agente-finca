export interface AdjuntoContexto {
  id: string;
  nombre: string;
  /** El archivo era muy grande para mandárselo al modelo: solo quedó en el catálogo. */
  sinArchivo?: boolean;
  /** Factura electrónica (XML de Hacienda): el modelo no la ve como archivo; la lee con leer_factura_electronica. */
  xml?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * La app manda, junto con los adjuntos, `clientContext: { documentos: [{ id, nombre }] }` (ya subidos al MCP).
 * Esto lo vuelve una línea que queda guardada en la conversación, así el agente puede pasar documentoId en turnos siguientes.
 * Solo acepta ids uuid y nombres cortos en una sola línea (el MCP igual revisa que el documento sea visible para quien registra).
 */
export function contextoDeAdjuntos(clientContext: unknown): string[] {
  if (!clientContext || typeof clientContext !== 'object' || Array.isArray(clientContext)) return [];
  const docs = (clientContext as { documentos?: unknown }).documentos;
  if (!Array.isArray(docs)) return [];
  return docs.flatMap((d) => {
    const { id, nombre, sinArchivo, xml } = (d ?? {}) as Partial<AdjuntoContexto>;
    if (typeof id !== 'string' || !UUID.test(id) || typeof nombre !== 'string' || !nombre.trim() || nombre.length > 200) return [];
    const limpio = nombre.replace(/[\r\n\t]+/g, ' ').trim();
    if (xml === true) return [`Factura electrónica (XML de Hacienda) guardada en la finca: ${limpio} (documentoId ${id}). Léala con leer_factura_electronica y siga la guía de documentos.`];
    if (sinArchivo === true) return [`Documento guardado en la finca: ${limpio} (documentoId ${id}). Es muy grande para leerlo aquí: pídale a la persona los datos que necesite.`];
    return [`Documento adjunto guardado en la finca: ${limpio} (documentoId ${id}). Para vincularlo a un registro, pase documentoId.`];
  });
}
