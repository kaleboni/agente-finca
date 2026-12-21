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
    // El estado va en el error: un 4xx es que el servidor no lo acepta (no sirve reintentar), un 5xx que falló un rato.
    throw Object.assign(new Error(cuerpo?.error ?? `Algo falló (${r.status}). Intente de nuevo.`), { estado: r.status });
  }
  return r;
}

/** Sube un archivo al catálogo de la finca (el MCP revisa el tipo por sus bytes y que no pase de 20 MB). */
export async function subirDocumento(a: {
  token: string; empresaId: string; conversacion?: string; archivo: Blob; nombre: string; miniatura?: Blob; tipo?: string; nota?: string;
}): Promise<DocumentoResumen> {
  const fd = new FormData();
  fd.append('archivo', a.archivo, a.nombre);
  if (a.miniatura) fd.append('miniatura', a.miniatura, 'miniatura.jpg');
  if (a.tipo) fd.append('tipo', a.tipo);
  if (a.nota) fd.append('nota', a.nota);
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

/** Lo que dice una factura electrónica (XML de Hacienda), armado por el MCP: el visor lo muestra en vez del archivo. */
export interface ResumenHacienda {
  clase: 'comprobante' | 'respuesta';
  tipo: string;
  consecutivo: string;
  fecha: string | null;
  emisor: string | null;
  moneda: string | null;
  total: number | null;
  totalCrc: number | null;
  lineas: { numero: number; descripcion: string; cantidad: number; unidad: string; total: number }[];
  estadoHacienda: 'aceptado' | 'rechazado' | null;
  detalleHacienda: string | null;
  registrada: { el: string; como: string } | null;
}

export interface DetalleDocumento extends DocumentoResumen {
  nota: string | null;
  /** Solo en los XML de Hacienda (null si el archivo ya no se puede leer). */
  hacienda?: ResumenHacienda | null;
  vinculos: { tabla: string; id: string; texto: string }[];
  envios: { para: string; email: string; creadoEn: string }[];
}

export async function listarDocumentos(token: string, empresaId: string, f: { pestana: Pestana; texto?: string; tipo?: string }): Promise<DocumentoResumen[]> {
  const q = new URLSearchParams({ pestana: f.pestana });
  if (f.texto?.trim()) q.set('texto', f.texto.trim());
  if (f.tipo) q.set('tipo', f.tipo);
  const r = await revisar(await fetch(`/api/documentos?${q}`, { headers: cabeceras(token, empresaId) }));
  return ((await r.json()) as { documentos: DocumentoResumen[] }).documentos;
}

export async function detalleDocumento(token: string, empresaId: string, id: string): Promise<DetalleDocumento> {
  const r = await revisar(await fetch(`/api/documentos/${encodeURIComponent(id)}`, { headers: cabeceras(token, empresaId) }));
  return (await r.json()) as DetalleDocumento;
}

/** Los bytes del documento (con el token: nunca hay una URL pública). */
export async function bajarArchivo(token: string, empresaId: string, id: string, miniatura = false): Promise<Blob> {
  const r = await revisar(await fetch(`/api/documentos/${encodeURIComponent(id)}/${miniatura ? 'miniatura' : 'archivo'}`, { headers: cabeceras(token, empresaId) }));
  return r.blob();
}

export async function enviarDocumento(token: string, empresaId: string, id: string, usuarioId: string): Promise<void> {
  await revisar(await fetch(`/api/documentos/${encodeURIComponent(id)}/enviar`, {
    method: 'POST', headers: cabeceras(token, empresaId, { 'Content-Type': 'application/json' }), body: JSON.stringify({ usuarioId }),
  }));
}

export async function borrarDocumento(token: string, empresaId: string, id: string): Promise<void> {
  await revisar(await fetch(`/api/documentos/${encodeURIComponent(id)}`, { method: 'DELETE', headers: cabeceras(token, empresaId) }));
}

export async function miembros(token: string, empresaId: string): Promise<{ usuarioId: string; email: string; rol: string }[]> {
  const r = await revisar(await fetch('/api/miembros', { headers: cabeceras(token, empresaId) }));
  return ((await r.json()) as { miembros: { usuarioId: string; email: string; rol: string }[] }).miembros;
}

/** Si la salida de una herramienta trae un documento (por ejemplo generar_documento), su id y nombre. Busca hasta 3 niveles. */
export function documentoDeSalida(salida: unknown, nivel = 0): { documentoId: string; nombre: string } | null {
  if (!salida || typeof salida !== 'object' || nivel > 2) return null;
  const o = salida as Record<string, unknown>;
  if (typeof o.documentoId === 'string' && o.documentoId) return { documentoId: o.documentoId, nombre: typeof o.nombre === 'string' ? o.nombre : 'documento' };
  for (const v of Object.values(o)) {
    const d = documentoDeSalida(v, nivel + 1);
    if (d) return d;
  }
  return null;
}
