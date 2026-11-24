import { createRemoteJWKSet, decodeJwt, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { ErrorToken } from '../errores.js';

/** `origen`: 'usuario' si el token lo emitió Supabase (o el de desarrollo); 'agente' si lo firmó el agente por el usuario. */
export type Verificador = (token: string) => Promise<{ usuarioId: string; origen: 'usuario' | 'agente' }>;

/** Los tokens que el agente firma por cada usuario: HS256 con AGENTE_MCP_SECRETO, emisor y audiencia propios. */
export const EMISOR_AGENTE = 'agente-finca';
export const AUDIENCIA_AGENTE = 'finca-mcp';

/**
 * Verifica tokens de Supabase (JWKS del proyecto o, en desarrollo, un secreto HS256) y, si se configura
 * `agenteSecreto`, los que firma el agente en nombre de un usuario.
 */
export function crearVerificador(cfg: { jwksUrl?: string; secreto?: string; agenteSecreto?: string }): Verificador {
  let clave: JWTVerifyGetKey | Uint8Array;
  if (cfg.jwksUrl) clave = createRemoteJWKSet(new URL(cfg.jwksUrl));
  else if (cfg.secreto) clave = new TextEncoder().encode(cfg.secreto);
  else throw new Error('Falta SUPABASE_JWKS_URL o JWT_SECRET para verificar tokens.');
  const claveAgente = cfg.agenteSecreto ? new TextEncoder().encode(cfg.agenteSecreto) : null;

  return async (token) => {
    let emisor: string | undefined;
    try {
      emisor = decodeJwt(token).iss;
    } catch {
      throw new ErrorToken('La sesión no es válida o ya venció. Vuelva a entrar.');
    }
    const delAgente = emisor === EMISOR_AGENTE;
    let sub: string | undefined;
    try {
      if (delAgente) {
        if (!claveAgente) throw new Error('sin secreto del agente');
        sub = (await jwtVerify(token, claveAgente, { issuer: EMISOR_AGENTE, audience: AUDIENCIA_AGENTE, algorithms: ['HS256'] })).payload.sub;
      } else {
        const { payload } = typeof clave === 'function'
          ? await jwtVerify(token, clave, { audience: 'authenticated' })
          : await jwtVerify(token, clave, { audience: 'authenticated', algorithms: ['HS256'] });
        sub = payload.sub;
      }
    } catch {
      throw new ErrorToken('La sesión no es válida o ya venció. Vuelva a entrar.');
    }
    if (!sub) throw new ErrorToken('La sesión no dice quién es el usuario. Vuelva a entrar.');
    return { usuarioId: sub, origen: delAgente ? 'agente' : 'usuario' };
  };
}
