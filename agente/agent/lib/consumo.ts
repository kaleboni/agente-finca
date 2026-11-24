import { llamarServicio } from './mcp.js';
import type { NivelConsumo } from './modelo.js';

/** Tokens de una llamada al modelo, con la convención de la API de Anthropic: inputTokens es solo la entrada sin caché. */
export interface Uso {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface RegistroConsumo {
  empresaId: string;
  usuarioId: string;
  sesionId: string;
  modelo: string;
  uso: Uso;
  clave: string;
}

/**
 * Lo que se manda al MCP por cada `usage.recorded`. eve cuenta la caché dentro de inputTokens;
 * el MCP la cobra aparte, así que aquí se resta. Sin finca en la sesión, nada (null).
 */
export function registroDeUso(
  e: { usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } },
  ctx: { session: { id: string; auth: { current: { principalId: string; attributes?: Record<string, unknown> } | null } }; occurrence: { idempotencyKey: string } },
  modelo: string,
): RegistroConsumo | null {
  const quien = ctx.session.auth.current;
  const empresaId = quien?.attributes?.empresaId;
  if (!quien || typeof empresaId !== 'string' || !empresaId) return null;
  const u = e.usage;
  return {
    empresaId, usuarioId: quien.principalId, sesionId: ctx.session.id, modelo, clave: ctx.occurrence.idempotencyKey,
    uso: {
      inputTokens: Math.max(0, u.inputTokens - u.cacheReadTokens - u.cacheWriteTokens),
      outputTokens: u.outputTokens, cacheReadTokens: u.cacheReadTokens, cacheWriteTokens: u.cacheWriteTokens,
    },
  };
}

/** Cómo va la finca este mes contra su tope. Si el MCP no responde, 'normal' (el turno no se corta por esto). */
export async function nivelDeEmpresa(empresaId: string): Promise<NivelConsumo> {
  try {
    const r = await llamarServicio<{ nivel: NivelConsumo }>(`/consumo/estado?empresa=${encodeURIComponent(empresaId)}`);
    return r.nivel === 'tope' || r.nivel === 'aviso' ? r.nivel : 'normal';
  } catch (e) {
    console.warn('[consumo] no se pudo leer el estado del mes:', (e as Error).message);
    return 'normal';
  }
}
