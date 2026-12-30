import { llamarComoUsuario } from './mcp.js';
import type { PerfilFinca } from './perfil.js';
import { firmarTokenAgente } from './token.js';

/** Lo que hace falta del contexto de una instrucción dinámica de eve. */
interface ContextoSesion {
  session: { id: string; auth: { current: { principalId: string; attributes?: Readonly<Record<string, unknown>> } | null } };
  memo<T>(clave: string, fn: () => Promise<T>): Promise<T>;
}

/** El perfil de la finca para quien escribe: se pide una vez por sesión, así no cambia a mitad de la conversación. */
export async function perfilDeLaSesion(ctx: ContextoSesion): Promise<PerfilFinca | null> {
  const auth = ctx.session.auth.current;
  const empresaId = auth?.attributes?.empresaId;
  if (!auth || typeof empresaId !== 'string') return null;
  return ctx.memo(`perfil:${ctx.session.id}:${empresaId}`, async () => {
    const { token } = await firmarTokenAgente(auth.principalId);
    return llamarComoUsuario<PerfilFinca>('/perfil', token, empresaId);
  });
}
