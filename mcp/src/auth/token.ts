import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { ErrorToken } from '../errores.js';

export type Verificador = (token: string) => Promise<{ usuarioId: string }>;

/** Verifica tokens de Supabase: con el JWKS del proyecto o, en desarrollo, con un secreto HS256. */
export function crearVerificador(cfg: { jwksUrl?: string; secreto?: string }): Verificador {
  let clave: JWTVerifyGetKey | Uint8Array;
  if (cfg.jwksUrl) clave = createRemoteJWKSet(new URL(cfg.jwksUrl));
  else if (cfg.secreto) clave = new TextEncoder().encode(cfg.secreto);
  else throw new Error('Falta SUPABASE_JWKS_URL o JWT_SECRET para verificar tokens.');

  return async (token) => {
    let sub: string | undefined;
    try {
      const { payload } = typeof clave === 'function'
        ? await jwtVerify(token, clave, { audience: 'authenticated' })
        : await jwtVerify(token, clave, { audience: 'authenticated', algorithms: ['HS256'] });
      sub = payload.sub;
    } catch {
      throw new ErrorToken('La sesión no es válida o ya venció. Vuelva a entrar.');
    }
    if (!sub) throw new ErrorToken('La sesión no dice quién es el usuario. Vuelva a entrar.');
    return { usuarioId: sub };
  };
}
