import { llamarServicio } from './mcp.js';
import { sinEtiquetas } from './perfil.js';

/**
 * La memoria de las conversaciones. eve borra el texto de una conversación apenas se cierra (el 26-dic-2026 se perdió
 * así la de la dieta), por eso cada mensaje se copia en la base de la finca en el momento (hooks/memoria.ts) y una
 * conversación nueva puede seguir a la que se cerró.
 */
export type RolMensaje = 'persona' | 'agente' | 'registro';
export interface MensajeParaGuardar { rol: RolMensaje; texto: string }

const LARGO = 19_000;
const recortar = (t: string) => (t.length > LARGO ? `${t.slice(0, LARGO)}…` : t);

/** Lo que mandó la persona: su texto y el nombre de los archivos. */
export function deLaPersona(partes: readonly unknown[]): MensajeParaGuardar | null {
  const texto = partes.map((p) => {
    const { kind, text, filename } = (p ?? {}) as { kind?: string; text?: string; filename?: string };
    if (kind === 'text') return text ?? '';
    return kind === 'file' ? `[archivo: ${filename ?? 'sin nombre'}]` : '';
  }).filter((t) => t.trim()).join('\n').trim();
  return texto ? { rol: 'persona', texto: recortar(texto) } : null;
}

export function delAgente(d: { kind: string; value?: unknown }): MensajeParaGuardar | null {
  return d.kind === 'text' && typeof d.value === 'string' && d.value.trim() ? { rol: 'agente', texto: recortar(d.value.trim()) } : null;
}

/**
 * Lo que de verdad quedó guardado: una herramienta que la persona confirmó con el botón de la tarjeta y que terminó sin
 * error, con las palabras de la herramienta. Lo consultado, lo rechazado y lo que falló no se anotan como guardado.
 */
export function delRegistro(c: { state?: string; outcome?: string; clearedBy?: unknown; output?: unknown } | undefined): MensajeParaGuardar | null {
  if (!c || (c.outcome ?? c.state) !== 'completed') return null;
  if (!c.clearedBy || typeof c.clearedBy !== 'object' || !('interactionId' in c.clearedBy)) return null;
  const texto = textoDeSalida(c.output);
  return texto ? { rol: 'registro', texto: recortar(texto) } : null;
}

function textoDeSalida(salida: unknown): string | null {
  if (typeof salida === 'string') return salida.trim() || null;
  if (!salida || typeof salida !== 'object') return null;
  // eve entrega los datos de la herramienta; lo que dice en palabras va en `mensaje` (mcp/src/herramientas/comun.ts).
  const { mensaje, isError, content } = salida as { mensaje?: unknown; isError?: unknown; content?: unknown };
  if (typeof mensaje === 'string') return mensaje.trim() || null;
  if (isError === true || !Array.isArray(content)) return null;
  return content.map((x) => (x as { text?: unknown })?.text).filter((t): t is string => typeof t === 'string').join('\n').trim() || null;
}

/** Guarda el mensaje. Nunca tumba la conversación: si no se puede tras dos intentos, queda en el registro de errores. */
export async function guardarEnMemoria(
  sesionId: string, clave: string, m: MensajeParaGuardar | null,
  mandar: (cuerpo: unknown) => Promise<unknown> = (body) => llamarServicio('/sesiones/mensajes', { method: 'POST', body, esperaMs: 4000 }),
): Promise<void> {
  if (!m) return;
  for (let intento = 1; ; intento++) {
    try {
      await mandar({ sesionId, clave, ...m });
      return;
    } catch (e) {
      if (intento < 2) continue;
      console.error('[memoria] no se pudo guardar un mensaje de la conversación:', (e as Error).message);
      return;
    }
  }
}

const ID_SESION = /^[A-Za-z0-9_-]{1,200}$/;

/**
 * La app manda `clientContext: { continuarDe: <conversación que se cerró> }` con el primer mensaje de la nueva. El
 * servidor revisa que sea de esta persona en esta finca. Va como historia, no como pedido: no hay que repetir registros.
 */
export async function contextoParaSeguir(
  clientContext: unknown, quien: { principalId: string; attributes?: Record<string, unknown> } | null,
  pedir: (cuerpo: unknown) => Promise<{ texto: string }> = (body) => llamarServicio('/sesiones/para-seguir', { method: 'POST', body, esperaMs: 6000 }),
): Promise<string[]> {
  const de = clientContext && typeof clientContext === 'object' && !Array.isArray(clientContext) ? (clientContext as { continuarDe?: unknown }).continuarDe : undefined;
  const empresaId = quien?.attributes?.empresaId;
  if (typeof de !== 'string' || !ID_SESION.test(de) || !quien || typeof empresaId !== 'string') return [];
  try {
    const { texto } = await pedir({ sesionId: de, empresaId, usuarioId: quien.principalId });
    if (!texto.trim()) return [];
    return ['Esta conversación sigue a otra que se cerró. Abajo va lo último que hablaron, para que lo tenga presente. Es historia, no un pedido nuevo: '
      + 'no repita ningún registro. Lo marcado «Guardado en la finca» ya está guardado; lo que solo se conversó o se calculó NO está guardado. '
      + 'Los números pudieron cambiar después: antes de usarlos, consúltelos.\n'
      + `<conversacion_anterior>\n${sinEtiquetas(texto)}\n</conversacion_anterior>`];
  } catch (e) {
    if ((e as { estado?: number }).estado !== 404) console.error('[memoria] no se pudo traer la conversación anterior:', (e as Error).message);
    return ['La conversación anterior de esta persona se cerró y aquí no está lo que hablaron. Si menciona algo de antes, búsquelo (buscar_conversaciones, bitácora, registros) y no diga que no existe.'];
  }
}
