export interface AdjuntoContexto {
  id: string;
  nombre: string;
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
    const { id, nombre } = (d ?? {}) as Partial<AdjuntoContexto>;
    if (typeof id !== 'string' || !UUID.test(id) || typeof nombre !== 'string' || !nombre.trim() || nombre.length > 200) return [];
    const limpio = nombre.replace(/[\r\n\t]+/g, ' ').trim();
    return [`Documento adjunto guardado en la finca: ${limpio} (documentoId ${id}). Para vincularlo a un registro, pase documentoId.`];
  });
}
