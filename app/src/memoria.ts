import { api } from './api.js';
import { listaConversaciones, type Conversacion } from './conversaciones.js';
import { tokenVigente } from './sesion.js';

/** Un mensaje guardado en la base de la finca. `registro`: lo que quedó guardado al tocar el botón de una tarjeta. */
export interface MensajeGuardado { rol: 'persona' | 'agente' | 'registro'; texto: string; en: string }
interface DelServidor { id: string; titulo: string; actualizada: string; mensajes: number }

/** Las conversaciones del servidor (de cualquier teléfono) y las que solo están en este. La más reciente primero. */
export function juntarConversaciones(servidor: DelServidor[], locales: Conversacion[]): (Conversacion & { enServidor: boolean })[] {
  const porId = new Map(locales.map((c) => [c.id, c]));
  const delServidor = servidor.map((s) => ({
    id: s.id, titulo: s.titulo, actualizada: s.actualizada, enServidor: true,
    // Sin el cursor de este teléfono, eve la vuelve a leer desde el principio.
    cursor: porId.get(s.id)?.cursor ?? { sessionId: s.id, streamIndex: 0 },
  }));
  const ids = new Set(servidor.map((s) => s.id));
  return [...delServidor, ...locales.filter((c) => !ids.has(c.id)).map((c) => ({ ...c, enServidor: false }))]
    .sort((a, b) => b.actualizada.localeCompare(a.actualizada));
}

export async function traerConversaciones(usuarioId: string, empresaId: string) {
  const { conversaciones } = await api<{ conversaciones: DelServidor[] }>('/conversaciones', { token: await tokenVigente(), empresaId });
  return juntarConversaciones(Array.isArray(conversaciones) ? conversaciones : [], listaConversaciones(usuarioId, empresaId));
}

export async function traerMensajes(id: string, empresaId: string): Promise<{ anteriores: MensajeGuardado[]; mensajes: MensajeGuardado[] }> {
  const r = await api<{ anteriores?: MensajeGuardado[]; mensajes?: MensajeGuardado[] } | null>(`/conversaciones/${encodeURIComponent(id)}`, { token: await tokenVigente(), empresaId });
  const lista = (l: unknown): MensajeGuardado[] => (Array.isArray(l) ? l : []);
  return { anteriores: lista(r?.anteriores), mensajes: lista(r?.mensajes) };
}

/** Deja anotado que `id` siguió a `de`: al volver a abrirla se ve también lo de antes. */
export async function anotarContinuacion(id: string, de: string, empresaId: string): Promise<void> {
  await api(`/conversaciones/${encodeURIComponent(id)}/continua`, { token: await tokenVigente(), empresaId, method: 'POST', body: { de } });
}

// La conversación cerrada que se va a seguir, hasta que salga el primer mensaje: sobrevive a cerrar la app. salir() la borra (prefijo finca.chat.).
const claveSigue = (usuarioId: string, empresaId: string) => `finca.chat.sigue.${usuarioId}.${empresaId}`;
export function porSeguir(usuarioId: string, empresaId: string): string | undefined {
  try { return localStorage.getItem(claveSigue(usuarioId, empresaId)) ?? undefined; } catch { return undefined; }
}
export function guardarPorSeguir(usuarioId: string, empresaId: string, id: string | undefined): void {
  try {
    if (id) localStorage.setItem(claveSigue(usuarioId, empresaId), id);
    else localStorage.removeItem(claveSigue(usuarioId, empresaId));
  } catch {
    // sin almacenamiento: solo dura mientras la app esté abierta
  }
}
