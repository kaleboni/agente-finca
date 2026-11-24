import { salir } from '../sesion.js';

export interface DocumentoResumen {
  id: string;
  nombre: string;
  tipo: string;
  origen: 'subido' | 'generado';
  mime: string;
  tamano: number;
  creadoEn: string;
  subidoPor: string;
  propio: boolean;
  recibido: boolean;
  conMiniatura: boolean;
  conversacion: string | null;
}

export type Pestana = 'documentos' | 'fotos' | 'generados' | 'recibidos';

const cabeceras = (token: string, empresaId: string, extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${token}`, 'X-Empresa': empresaId, ...extra,
});

async function revisar(r: Response): Promise<Response> {
  if (r.status === 401) {
    salir();
    throw new Error('Su sesión venció. Vuelva a entrar.');
  }
  if (!r.ok) {
    const cuerpo = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(cuerpo?.error ?? `Algo falló (${r.status}). Intente de nuevo.`);
  }
  return r;
}

/** Sube un archivo al catálogo de la finca (el MCP revisa el tipo por sus bytes y que no pase de 20 MB). */
export async function subirDocumento(a: { token: string; empresaId: string; conversacion?: string; archivo: Blob; nombre: string; miniatura?: Blob; tipo?: string }): Promise<DocumentoResumen> {
  const fd = new FormData();
  fd.append('archivo', a.archivo, a.nombre);
  if (a.miniatura) fd.append('miniatura', a.miniatura, 'miniatura.jpg');
  if (a.tipo) fd.append('tipo', a.tipo);
  const r = await revisar(await fetch('/api/documentos', {
    method: 'POST', headers: cabeceras(a.token, a.empresaId, a.conversacion ? { 'X-Conversacion': a.conversacion } : {}), body: fd,
  }));
  return (await r.json()) as DocumentoResumen;
}

/** Un archivo como data URL (así se le pasa al agente para que el modelo lo vea). */
export function aDataUrl(b: Blob): Promise<string> {
  return new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result));
    lector.onerror = () => mal(new Error('No se pudo leer el archivo.'));
    lector.readAsDataURL(b);
  });
}
