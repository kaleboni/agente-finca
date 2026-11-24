/**
 * Confirmación antes de escribir: las herramientas del MCP marcadas como solo lectura (readOnlyHint) corren solas;
 * todas las demás (registrar, mover, editar…) muestran una tarjeta en la app para confirmar o corregir.
 */
export function politicaAprobacion(a: { toolAnnotations?: { readOnlyHint?: boolean } }): 'not-applicable' | 'user-approval' {
  return a.toolAnnotations?.readOnlyHint === true ? 'not-applicable' : 'user-approval';
}

/** Encabezados de cada llamada al MCP: la finca de la sesión, el canal y la conversación (queda en la auditoría). */
export function encabezadosFinca(session: { id: string; auth: { current: { attributes?: Record<string, unknown> } | null } }): Record<string, string> {
  const empresaId = session.auth.current?.attributes?.empresaId;
  return {
    ...(typeof empresaId === 'string' && empresaId ? { 'X-Empresa': empresaId } : {}),
    'X-Canal': 'app',
    'X-Conversacion': session.id,
  };
}
