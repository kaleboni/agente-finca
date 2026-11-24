import { salir } from './sesion.js';

export class ErrorSesion extends Error {}

/** Llama una ruta de la app del MCP (en desarrollo, Vite la pasa al puerto 3100 sin el /api). */
export async function api<T>(ruta: string, o: { token: string; empresaId?: string; method?: string; body?: unknown }): Promise<T> {
  const r = await fetch(`/api${ruta}`, {
    method: o.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${o.token}`,
      ...(o.empresaId ? { 'X-Empresa': o.empresaId } : {}),
      ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
  });
  if (r.status === 401) {
    salir();
    throw new ErrorSesion('Su sesión venció. Vuelva a entrar.');
  }
  if (!r.ok) {
    const cuerpo = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(cuerpo?.error ?? `Algo falló (${r.status}). Intente de nuevo.`);
  }
  return (r.status === 204 ? undefined : await r.json()) as T;
}
