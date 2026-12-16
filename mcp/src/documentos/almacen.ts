import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErrorFinca } from '../errores.js';

/** Dónde viven los bytes de los documentos. Solo el MCP lo usa, después de revisar permisos en la base. */
export interface Almacen {
  guardar(ruta: string, bytes: Uint8Array, mime: string): Promise<void>;
  leer(ruta: string): Promise<Uint8Array>;
  borrar(ruta: string): Promise<void>;
  /** Borra todos los archivos de una carpeta de adjuntos del agente (`eve/<conversación>`). */
  borrarCarpeta(carpeta: string): Promise<void>;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// Los adjuntos que eve le muestra al modelo: `eve/<hash de la conversación>/<hash de la ruta en la sandbox>`.
const CARPETA_SANDBOX = 'eve/[0-9a-f]{32}';
const RUTA_DOCUMENTO = new RegExp(`^${UUID}/${UUID}(-mini)?$`, 'i');
const RUTA_SANDBOX = new RegExp(`^${CARPETA_SANDBOX}/[0-9a-f]{64}$`);
const CARPETA_VALIDA = new RegExp(`^${CARPETA_SANDBOX}$`);

/** La única forma de ruta: `<finca>/<documento>` (+ `-mini` para la miniatura). */
export function rutaDocumento(empresaId: string, documentoId: string, miniatura = false): string {
  return `${empresaId}/${documentoId}${miniatura ? '-mini' : ''}`;
}

/** Carpeta (`eve/<conversación>`) o archivo de la sandbox del agente; los dos son hexadecimal en minúscula. */
export function rutaSandbox(conversacion: string, archivo?: string): string {
  return archivo === undefined ? `eve/${conversacion}` : `eve/${conversacion}/${archivo}`;
}

function exigirRuta(ruta: string): void {
  if (!RUTA_DOCUMENTO.test(ruta) && !RUTA_SANDBOX.test(ruta)) throw new Error(`Ruta de archivo no válida: ${ruta.slice(0, 80)}`);
}

function exigirCarpeta(carpeta: string): void {
  if (!CARPETA_VALIDA.test(carpeta)) throw new Error(`Carpeta de adjuntos no válida: ${carpeta.slice(0, 80)}`);
}

const noEncontrado = () => new ErrorFinca('No se encontró el archivo.');

/** Desarrollo: archivos en una carpeta del disco. */
export function almacenDisco(dir: string): Almacen {
  const base = resolve(dir);
  const enDisco = (ruta: string) => {
    exigirRuta(ruta);
    return join(base, ...ruta.split('/'));
  };
  return {
    async guardar(ruta, bytes) {
      const archivo = enDisco(ruta);
      await mkdir(dirname(archivo), { recursive: true });
      await writeFile(archivo, bytes);
    },
    async leer(ruta) {
      try {
        return new Uint8Array(await readFile(enDisco(ruta)));
      } catch (e) {
        if ((e as { code?: string }).code === 'ENOENT') throw noEncontrado();
        throw e;
      }
    },
    async borrar(ruta) {
      await rm(enDisco(ruta), { force: true });
    },
    async borrarCarpeta(carpeta) {
      exigirCarpeta(carpeta);
      await rm(join(base, ...carpeta.split('/')), { force: true, recursive: true });
    },
  };
}

/** Producción: Supabase Storage por su API REST, con la llave de servicio (nunca llega al navegador). */
export function almacenSupabase(c: { url: string; llave: string; bucket: string }): Almacen {
  const objeto = (ruta: string) => {
    exigirRuta(ruta);
    return `${c.url.replace(/\/$/, '')}/storage/v1/object/${encodeURIComponent(c.bucket)}/${ruta}`;
  };
  const auth = { Authorization: `Bearer ${c.llave}`, apikey: c.llave };
  return {
    async guardar(ruta, bytes, mime) {
      const r = await fetch(objeto(ruta), {
        method: 'POST', headers: { ...auth, 'Content-Type': mime, 'x-upsert': 'true' }, body: Buffer.from(bytes),
      });
      if (!r.ok) throw new Error(`Supabase Storage respondió ${r.status} al guardar.`);
    },
    async leer(ruta) {
      const r = await fetch(objeto(ruta), { headers: auth });
      if (r.status === 404 || r.status === 400) throw noEncontrado();
      if (!r.ok) throw new Error(`Supabase Storage respondió ${r.status} al leer.`);
      return new Uint8Array(await r.arrayBuffer());
    },
    async borrar(ruta) {
      const r = await fetch(objeto(ruta), { method: 'DELETE', headers: auth });
      if (!r.ok && r.status !== 404) throw new Error(`Supabase Storage respondió ${r.status} al borrar.`);
    },
    async borrarCarpeta(carpeta) {
      exigirCarpeta(carpeta);
      const base = `${c.url.replace(/\/$/, '')}/storage/v1/object`;
      const json = { ...auth, 'Content-Type': 'application/json' };
      // Supabase lista de a 1.000 como mucho: se lista y se borra hasta que la carpeta quede vacía.
      for (;;) {
        const l = await fetch(`${base}/list/${encodeURIComponent(c.bucket)}`, {
          method: 'POST', headers: json, body: JSON.stringify({ prefix: carpeta, limit: 1000, offset: 0 }),
        });
        if (!l.ok) throw new Error(`Supabase Storage respondió ${l.status} al listar.`);
        const nombres = ((await l.json()) as { name: string }[]).map((o) => `${carpeta}/${o.name}`).filter((r) => RUTA_SANDBOX.test(r));
        if (!nombres.length) return;
        const b = await fetch(`${base}/${encodeURIComponent(c.bucket)}`, { method: 'DELETE', headers: json, body: JSON.stringify({ prefixes: nombres }) });
        if (!b.ok) throw new Error(`Supabase Storage respondió ${b.status} al borrar la carpeta.`);
        if (nombres.length < 1000) return;
      }
    },
  };
}

/** Carpeta de archivos de desarrollo: dentro de .datos-dev (fuera de git). */
export const ARCHIVOS_POR_DEFECTO = fileURLToPath(new URL('../../../.datos-dev/archivos', import.meta.url));

/** ALMACEN=supabase usa Supabase Storage; si no, una carpeta (ARCHIVOS_DIR o .datos-dev/archivos). */
export function crearAlmacen(env: Record<string, string | undefined>): Almacen {
  if (env.ALMACEN === 'supabase') {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) throw new Error('Con ALMACEN=supabase hacen falta SUPABASE_URL y SUPABASE_SERVICE_KEY.');
    return almacenSupabase({ url: env.SUPABASE_URL, llave: env.SUPABASE_SERVICE_KEY, bucket: env.SUPABASE_BUCKET ?? 'documentos' });
  }
  return almacenDisco(env.ARCHIVOS_DIR ?? ARCHIVOS_POR_DEFECTO);
}
