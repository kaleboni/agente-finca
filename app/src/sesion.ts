/**
 * Sesión de la app. Con VITE_SUPABASE_URL entra con Supabase Auth (correo y clave, por su API REST:
 * mismo resultado que signInWithPassword sin cargar el SDK entero en el teléfono). Sin ella, entrada de
 * desarrollo del MCP: solo el correo de un usuario de prueba.
 */
export interface SesionApp {
  token: string;
  email: string;
  usuarioId: string;
}

interface Renovacion {
  refresh: string;
  venceEn: number; // ms desde 1970
}

const CLAVE_SESION = 'finca.sesion';
const CLAVE_RENOVAR = 'finca.renovar';
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';
const SUPABASE_ANON = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '';

export const conSupabase = (): boolean => Boolean(SUPABASE_URL);

function guardar(s: SesionApp, r?: Renovacion): void {
  try {
    localStorage.setItem(CLAVE_SESION, JSON.stringify(s));
    if (r) localStorage.setItem(CLAVE_RENOVAR, JSON.stringify(r));
  } catch {
    // Sin almacenamiento (modo privado): la sesión dura lo que la pestaña.
  }
}

function leerJson<T>(clave: string): T | null {
  try {
    const v = localStorage.getItem(clave);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

async function mensajeDeError(r: Response, porDefecto: string): Promise<string> {
  const cuerpo = (await r.json().catch(() => null)) as { error?: string; error_description?: string; msg?: string } | null;
  return cuerpo?.error_description ?? cuerpo?.msg ?? cuerpo?.error ?? porDefecto;
}

/** Sin señal o Supabase caído: se puede reintentar y la sesión sigue. */
export class ErrorSinConexion extends Error {}

/** Supabase rechazó la clave o el token de renovación (4xx): la sesión venció de verdad. */
class ErrorRechazo extends Error {}

async function tokenSupabase(grant: 'password' | 'refresh_token', cuerpo: Record<string, string>) {
  let r: Response;
  try {
    r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
  } catch {
    throw new ErrorSinConexion('No hay señal para conectarse. Revise la conexión e intente de nuevo.');
  }
  if (r.status >= 500) throw new ErrorSinConexion('El servicio de entrada no responde; intente de nuevo en un momento.');
  if (!r.ok) throw new ErrorRechazo(grant === 'password' ? 'El correo o la clave no coinciden.' : 'Su sesión venció. Vuelva a entrar.');
  return (await r.json()) as { access_token: string; refresh_token: string; expires_at: number; user: { id: string; email?: string } };
}

export async function entrar(email: string, clave: string): Promise<SesionApp> {
  const correo = email.trim().toLowerCase();
  if (!correo) throw new Error('Escriba su correo.');
  if (conSupabase()) {
    const t = await tokenSupabase('password', { email: correo, password: clave });
    const s = { token: t.access_token, email: correo, usuarioId: t.user.id };
    guardar(s, { refresh: t.refresh_token, venceEn: t.expires_at * 1000 });
    return s;
  }
  const r = await fetch('/api/dev/entrar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: correo }),
  });
  if (!r.ok) throw new Error(await mensajeDeError(r, 'No se pudo entrar.'));
  const { token, usuarioId } = (await r.json()) as { token: string; usuarioId: string };
  const s = { token, email: correo, usuarioId };
  guardar(s);
  return s;
}

export function sesionGuardada(): SesionApp | null {
  return leerJson<SesionApp>(CLAVE_SESION);
}

export function salir(): void {
  try {
    localStorage.removeItem(CLAVE_SESION);
    localStorage.removeItem(CLAVE_RENOVAR);
    localStorage.removeItem('finca.empresa');
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('finca.chat.') || k.startsWith('finca.chats.') || k.startsWith('manga-zona:') || k.startsWith('campo-datos:')) localStorage.removeItem(k);
    }
  } catch {
    // nada que borrar
  }
  // La app vuelve a la pantalla de entrar aunque la sesión la haya cerrado una llamada (por ejemplo, un 401).
  try {
    window.dispatchEvent(new Event('finca:sesion-cerrada'));
  } catch {
    // sin ventana (pruebas)
  }
}

let renovando: Promise<string> | null = null;

/**
 * El token para la próxima llamada: con Supabase lo renueva si vence en menos de un minuto (una sola renovación
 * aunque lo pidan varios a la vez). Sin señal o con Supabase caído, la sesión sigue y se puede reintentar;
 * solo si Supabase rechaza la renovación se cierra.
 */
export async function tokenVigente(): Promise<string> {
  const s = sesionGuardada();
  if (!s) throw new Error('Su sesión venció. Vuelva a entrar.');
  const r = leerJson<Renovacion>(CLAVE_RENOVAR);
  if (!conSupabase() || !r || r.venceEn - Date.now() > 60_000) return s.token;
  renovando ??= (async () => {
    try {
      const t = await tokenSupabase('refresh_token', { refresh_token: r.refresh });
      guardar({ ...s, token: t.access_token }, { refresh: t.refresh_token, venceEn: t.expires_at * 1000 });
      return t.access_token;
    } catch (e) {
      if (e instanceof ErrorRechazo) salir();
      throw e;
    } finally {
      renovando = null;
    }
  })();
  return renovando;
}
