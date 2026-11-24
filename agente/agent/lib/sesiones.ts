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
 * del primer pedido, así que si no está, espera (por defecto 0,3 s y luego 0,7 s) antes de darla por desconocida.
 */
export async function duenoDeSesion(sesionId: string, esperas: number[] = [300, 700]): Promise<DuenoSesion | null> {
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
