/**
 * Cuándo una conversación con el agente ya no sirve y hay que abrir otra sin molestar a nadie.
 *
 * El 17-dic-2026 el hermano abrió la app y vio «Session history is no longer available» y «The session is no longer
 * active»: la app guardaba la conversación vieja en el teléfono, el servidor ya la había cerrado (caducó en Vercel, o
 * se cayó por un error del modelo) y la app no sabía abrir otra. Cualquiera de estos casos se arregla abriendo una nueva.
 */
const CODIGOS_MUERTA = new Set(['session_expired', 'session_not_active', 'session_stranded']);

export function sesionMuerta(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const { code, status, name, message } = e as { code?: unknown; status?: unknown; name?: unknown; message?: unknown };
  if (typeof code === 'string' && CODIGOS_MUERTA.has(code)) return true;
  if (name === 'ClientSessionStrandedError' || name === 'SessionStrandedError') return true;
  // El agente (lib/identidad.ts) no encuentra esa conversación a nombre de esta persona: no se puede seguir.
  if (status === 403 && typeof message === 'string' && /conversaci[oó]n/i.test(message)) return true;
  return status === 404 || status === 410;
}

const PALABRAS_EN_INGLES = /\b(session|stream|server|request|failed|error|unavailable|not found|returned|retry|network)\b/i;

/** Lo que se le dice a la persona cuando algo falla: corto, en español y con qué hacer. */
export function mensajeDeError(e: unknown): string {
  const texto = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  if (e instanceof TypeError || /failed to fetch|network|load failed|offline/i.test(texto)) {
    return 'No hay señal o el internet está lento. Revise la conexión e intente de nuevo.';
  }
  // La cuenta de Anthropic se quedó sin crédito: solo se arregla recargándola.
  if (/credit balance is too low/i.test(texto)) return 'El agente se quedó sin saldo para contestar. Avísele a quien administra la cuenta para que la recargue.';
  if (!texto || PALABRAS_EN_INGLES.test(texto)) return 'Algo falló al hablar con el agente. Intente de nuevo en un momento.';
  return texto;
}
