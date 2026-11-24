import { SignJWT } from 'jose';

export const EMISOR_AGENTE = 'agente-finca';
export const AUDIENCIA_AGENTE = 'finca-mcp';
export const VIDA_TOKEN_MS = 5 * 60_000;

/**
 * Token corto con el que el agente habla con el MCP en nombre de un usuario (HS256 con AGENTE_MCP_SECRETO).
 * El MCP lo verifica y corre todo con los permisos de ese usuario. El modelo nunca lo ve.
 */
export async function firmarTokenAgente(usuarioId: string, ahora: number = Date.now()): Promise<{ token: string; expiresAt: number }> {
  const secreto = process.env.AGENTE_MCP_SECRETO;
  if (!secreto) throw new Error('Falta AGENTE_MCP_SECRETO en agente/.env.');
  const expiresAt = ahora + VIDA_TOKEN_MS;
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(usuarioId)
    .setIssuer(EMISOR_AGENTE)
    .setAudience(AUDIENCIA_AGENTE)
    .setIssuedAt(Math.floor(ahora / 1000))
    .setExpirationTime(Math.floor(expiresAt / 1000))
    .sign(new TextEncoder().encode(secreto));
  return { token, expiresAt };
}
