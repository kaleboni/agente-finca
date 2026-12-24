import { api, ErrorSesion } from '../api.js';
import { ErrorSinConexion, tokenVigente } from '../sesion.js';

/** Lo que el teléfono guarda para llenar los formularios del campo sin señal. */
export interface DatosCampo {
  /** tipo: potrero, corral, estabulado u otro (los datos bajados antes de la lectura de comedero no lo traen). */
  zonas: { id: string; nombre: string; tipo?: string }[];
  medicamentos: { nombre: string; retiroDias: number }[];
  animales: { arete: string; tipo: string; zonaId: string | null }[];
  bajada: string;
}

/** Los datos son de un usuario en una finca; salir() los borra (prefijo campo-datos:). */
export const PREFIJO_CAMPO = 'campo-datos:';
interface Dueno { usuarioId: string; empresaId: string }
const llave = (d: Dueno) => `${PREFIJO_CAMPO}${d.empresaId}:${d.usuarioId}`;

export function guardarDatosCampo(datos: DatosCampo, d: Dueno): void {
  try { localStorage.setItem(llave(d), JSON.stringify(datos)); } catch { /* sin espacio: se bajan otra vez con señal */ }
}

export function datosCampoGuardados(d: Dueno): DatosCampo | null {
  try {
    const t = localStorage.getItem(llave(d));
    return t ? (JSON.parse(t) as DatosCampo) : null;
  } catch {
    return null;
  }
}

/** Sin señal de verdad (no llegó al servidor), a diferencia de un error que el servidor sí contestó. */
export const esSinSenal = (e: unknown): boolean => e instanceof TypeError || e instanceof ErrorSinConexion;

/**
 * Baja los datos del campo y los deja en el teléfono. Sin señal devuelve los guardados (o null si nunca se bajaron);
 * con la sesión vencida, el error de sesión.
 */
export async function bajarDatosCampo(d: Dueno): Promise<{ datos: DatosCampo | null; sinSenal: boolean; error?: string }> {
  try {
    const datos = await api<DatosCampo>('/sin-senal/datos', { token: await tokenVigente(), empresaId: d.empresaId });
    guardarDatosCampo(datos, d);
    return { datos, sinSenal: false };
  } catch (e) {
    if (e instanceof ErrorSesion) return { datos: null, sinSenal: false, error: e.message };
    return { datos: datosCampoGuardados(d), sinSenal: esSinSenal(e), ...(esSinSenal(e) ? {} : { error: (e as Error).message }) };
  }
}
