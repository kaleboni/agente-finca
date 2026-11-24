import { llamarServicio } from './mcp.js';

export interface DuenoSesion {
  sesionId: string;
  empresaId: string;
  usuarioId: string;
}

// El dueño de una conversación no cambia nunca: se guarda en memoria (con tope) para no preguntar al MCP cada vez.
const conocidos = new Map<string, DuenoSesion>();
const TOPE = 5000;

function recordar(d: DuenoSesion): DuenoSesion {
  if (conocidos.size >= TOPE) conocidos.delete(conocidos.keys().next().value as string);
  conocidos.set(d.sesionId, d);
  return d;
}

export function olvidarSesiones(): void {
  conocidos.clear();
}

/** Anota en el MCP quién abrió la conversación (el primero que la registra se queda con ella). */
export async function registrarSesion(sesionId: string, empresaId: string, usuarioId: string): Promise<DuenoSesion> {
  return recordar(await llamarServicio<DuenoSesion>('/sesiones', { method: 'POST', body: { sesionId, empresaId, usuarioId } }));
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Quién abrió la conversación. El registro lo hace un hook al crearse la sesión y puede llegar un instante después
 * del primer pedido (más en un servidor lento), así que si no está, espera hasta unos 5 s antes de darla por desconocida.
 */
export async function duenoDeSesion(sesionId: string, esperas: number[] = [300, 700, 1500, 2500]): Promise<DuenoSesion | null> {
  const ya = conocidos.get(sesionId);
  if (ya) return ya;
  for (let intento = 0; ; intento++) {
    try {
      return recordar(await llamarServicio<DuenoSesion>(`/sesiones/${encodeURIComponent(sesionId)}`));
    } catch (e) {
      if ((e as { estado?: number }).estado !== 404) throw e;
    }
    if (intento >= esperas.length) return null;
    await dormir(esperas[intento]);
  }
}

/**
 * Al crearse una conversación (hook session.started): anota quién la abrió. Si no se puede (MCP caído),
 * la cierra antes de llamar al modelo: sin dueño anotado nadie podría seguirla y se cobraría en vano.
 */
export async function alIniciarSesion(
  ctx: { session: { id: string; auth: { current: { principalId: string; attributes?: Record<string, unknown> } | null } }; end: (motivo?: string) => unknown },
  registrar: (sesionId: string, empresaId: string, usuarioId: string) => Promise<unknown> = registrarSesion,
): Promise<void> {
  const quien = ctx.session.auth.current;
  const empresaId = quien?.attributes?.empresaId;
  if (!quien || typeof empresaId !== 'string') return;
  try {
    await registrar(ctx.session.id, empresaId, quien.principalId);
  } catch (e) {
    console.error('[sesiones] no se pudo anotar el dueño de la conversación; se cierra:', (e as Error).message);
    await ctx.end('No se pudo abrir la conversación; intente de nuevo.');
  }
}
