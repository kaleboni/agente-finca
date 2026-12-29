/** Cómo habla el agente con las rutas HTTP del MCP (además de la conexión MCP de las herramientas). */

/** Dónde corre el MCP (se lee en cada llamada: MCP_URL o el puerto de desarrollo). */
export const mcpUrl = (): string => (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');

async function leer<T>(r: Response, ruta: string): Promise<T> {
  if (!r.ok) {
    const cuerpo = await r.text().catch(() => '');
    throw Object.assign(new Error(`El MCP respondió ${r.status} en ${ruta}: ${cuerpo.slice(0, 200)}`), { estado: r.status });
  }
  return (r.status === 204 ? undefined : await r.json()) as T;
}

/** Rutas de servicio del MCP (tareas, consumo): Bearer TAREAS_SECRETO. */
export async function llamarServicio<T>(ruta: string, init: { method?: string; body?: unknown; esperaMs?: number } = {}): Promise<T> {
  const secreto = process.env.TAREAS_SECRETO;
  if (!secreto) throw new Error('Falta TAREAS_SECRETO en agente/.env.');
  const r = await fetch(`${mcpUrl()}${ruta}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${secreto}`, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    ...(init.esperaMs ? { signal: AbortSignal.timeout(init.esperaMs) } : {}),
  });
  return leer<T>(r, ruta);
}

/** Rutas de la app del MCP con el token de un usuario (del navegador o firmado por el agente). */
export async function llamarComoUsuario<T>(ruta: string, token: string, empresaId?: string): Promise<T> {
  const r = await fetch(`${mcpUrl()}${ruta}`, {
    headers: { Authorization: `Bearer ${token}`, ...(empresaId ? { 'X-Empresa': empresaId } : {}) },
  });
  return leer<T>(r, ruta);
}
