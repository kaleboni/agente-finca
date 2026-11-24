import { extractBearerToken, ForbiddenError, UnauthenticatedError, withAuthChallenges, type AuthFn } from 'eve/channels/auth';
import { llamarComoUsuario } from './mcp.js';
import { duenoDeSesion, olvidarSesiones } from './sesiones.js';

export interface ContextoFinca {
  authenticator: 'finca';
  principalId: string;
  principalType: 'user';
  attributes: { empresaId: string; empresaNombre: string; rol: string };
}

interface Yo {
  usuarioId: string;
  empresas: { empresaId: string; nombre: string; rol: string }[];
}

const VIDA_CACHE_MS = 60_000;
const cache = new Map<string, { contexto: ContextoFinca; vence: number }>();

export function limpiarCache(): void {
  cache.clear();
  olvidarSesiones();
}

/**
 * Quién escribe y en qué finca: verifica el token con el MCP (`GET /yo`) y la finca del encabezado X-Empresa.
 * Sin token o vencido → 401; finca ausente o ajena → 403. Guarda el resultado 60 s por token y finca.
 */
export async function autenticarConMcp(request: Request, opciones: { ahora?: () => number; esperaSesionMs?: number[] } = {}): Promise<ContextoFinca> {
  const contexto = await identidad(request, opciones.ahora ?? Date.now);
  // Una conversación solo la usa (y la lee) quien la abrió, en la misma finca: eve no lo controla por su cuenta.
  const ruta = rutaDeSesion(new URL(request.url).pathname);
  if (ruta === 'rara') throw new ForbiddenError({ message: 'Esa ruta no se acepta.' });
  if (ruta) {
    const dueno = await duenoDeSesion(ruta.sesionId, opciones.esperaSesionMs);
    if (!dueno || dueno.usuarioId !== contexto.principalId || dueno.empresaId !== contexto.attributes.empresaId) {
      throw new ForbiddenError({ message: 'Esa conversación no es suya.' });
    }
  }
  return contexto;
}

// Las únicas formas aceptadas de una ruta de conversación: exactas, sin barras dobles, mayúsculas ni caracteres codificados.
const RUTA_SESION = /^\/eve\/v1\/session\/([A-Za-z0-9_-]{1,200})(?:\/(?:stream|cancel|clear|compact|end))?\/?$/;

/**
 * Cierra por defecto: si la ruta menciona "session" de cualquier forma (aun disfrazada con barras dobles,
 * mayúsculas o %2F) y no es exactamente crear una conversación o una de las formas aceptadas, es 'rara'.
 */
export function rutaDeSesion(pathname: string): { sesionId: string } | 'rara' | null {
  let suelta: string;
  try {
    suelta = decodeURIComponent(pathname);
  } catch {
    return 'rara';
  }
  suelta = suelta.toLowerCase().replace(/\/+/g, '/');
  if (!suelta.includes('session')) return null;
  if (pathname === '/eve/v1/session' || pathname === '/eve/v1/session/') return null;
  const m = RUTA_SESION.exec(pathname);
  return m ? { sesionId: m[1] } : 'rara';
}

async function identidad(request: Request, reloj: () => number): Promise<ContextoFinca> {
  const ahora = reloj();
  const token = extractBearerToken(request.headers.get('authorization'));
  if (!token) throw new UnauthenticatedError({ code: 'authentication_required', message: 'Entre a la app para hablar con el agente.' });
  const empresaId = request.headers.get('x-empresa')?.trim() ?? '';
  const clave = `${token}|${empresaId}`;
  const guardado = cache.get(clave);
  if (guardado && guardado.vence > ahora) return guardado.contexto;

  let yo: Yo;
  try {
    yo = await llamarComoUsuario<Yo>('/yo', token);
  } catch (e) {
    if ((e as { estado?: number }).estado === 401) {
      throw new UnauthenticatedError({ code: 'authentication_required', message: 'Su sesión venció. Vuelva a entrar.' });
    }
    throw e;
  }
  const finca = yo.empresas.find((e) => e.empresaId === empresaId);
  if (!finca) throw new ForbiddenError({ message: empresaId ? 'No tiene acceso a esa finca.' : 'Elija una finca.' });
  const contexto: ContextoFinca = {
    authenticator: 'finca', principalId: yo.usuarioId, principalType: 'user',
    attributes: { empresaId, empresaNombre: finca.nombre, rol: finca.rol },
  };
  cache.set(clave, { contexto, vence: ahora + VIDA_CACHE_MS });
  return contexto;
}

/** El paso de autenticación del canal web. */
export function fincaAuth(): AuthFn<Request> {
  return withAuthChallenges((request: Request) => autenticarConMcp(request), [{ scheme: 'Bearer' }]);
}
