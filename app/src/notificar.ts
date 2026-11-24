/**
 * Los avisos sin leer que no estaban en la consulta anterior. La primera consulta (antes = null) no cuenta
 * nada como nuevo: así, al abrir la app, el teléfono no suena por avisos viejos.
 */
export function avisosNuevos(antes: string[] | null, ahora: { id: string; leida: boolean }[]): string[] {
  if (antes === null) return [];
  const vistos = new Set(antes);
  return ahora.filter((a) => !a.leida && !vistos.has(a.id)).map((a) => a.id);
}

const hayNotificaciones = () => typeof globalThis.Notification !== 'undefined';

/** Una notificación del sistema por aviso, solo si la persona ya dio permiso. */
export function notificarSistema(textos: string[]): void {
  if (!hayNotificaciones() || Notification.permission !== 'granted') return;
  // Muchos a la vez (por ejemplo, el lunes): uno solo de resumen; el detalle está en la campana.
  const cuerpos = textos.length > 3 ? [`Tiene ${textos.length} avisos nuevos de la finca.`] : textos;
  for (const body of cuerpos) {
    try {
      new Notification('Agente de la finca', { body, icon: '/icono.svg', tag: body.slice(0, 60) });
    } catch {
      // Algunos teléfonos solo permiten notificar desde el service worker: se ve igual en la campana.
    }
  }
}

/** Pide permiso para notificar (debe llamarse desde un toque de la persona). */
export function pedirPermisoNotificar(): void {
  if (hayNotificaciones() && Notification.permission === 'default') {
    void Notification.requestPermission().catch(() => undefined);
  }
}
