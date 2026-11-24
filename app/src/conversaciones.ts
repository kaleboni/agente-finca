/** Las conversaciones de cada persona en cada finca, guardadas en el teléfono (solo el cursor para retomarlas). */
export interface Conversacion {
  id: string;
  cursor: unknown;
  titulo: string;
  actualizada: string;
}

const MAXIMO = 30;
const clave = (usuarioId: string, empresaId: string) => `finca.chats.${usuarioId}.${empresaId}`;

export function listaConversaciones(usuarioId: string, empresaId: string): Conversacion[] {
  try {
    const v = localStorage.getItem(clave(usuarioId, empresaId));
    const l = v ? (JSON.parse(v) as Conversacion[]) : [];
    return Array.isArray(l) ? l.sort((a, b) => b.actualizada.localeCompare(a.actualizada)) : [];
  } catch {
    return [];
  }
}

function escribir(usuarioId: string, empresaId: string, l: Conversacion[]): void {
  try {
    localStorage.setItem(clave(usuarioId, empresaId), JSON.stringify(l));
  } catch {
    // sin almacenamiento: la lista no se guarda
  }
}

export function guardarConversacion(usuarioId: string, empresaId: string, c: Conversacion): void {
  const l = [c, ...listaConversaciones(usuarioId, empresaId).filter((x) => x.id !== c.id)]
    .sort((a, b) => b.actualizada.localeCompare(a.actualizada)).slice(0, MAXIMO);
  escribir(usuarioId, empresaId, l);
}

export function quitarConversacion(usuarioId: string, empresaId: string, id: string): void {
  escribir(usuarioId, empresaId, listaConversaciones(usuarioId, empresaId).filter((x) => x.id !== id));
}

/** El título de una conversación: su primer mensaje, en una línea y recortado a 40 caracteres. */
export function tituloDe(primerMensaje: string): string {
  const t = primerMensaje.replace(/\s+/g, ' ').trim();
  if (!t) return 'Conversación';
  return t.length > 40 ? `${t.slice(0, 40)}…` : t;
}
