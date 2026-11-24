import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErrorFinca } from '../errores.js';

/** Dónde viven los bytes de los documentos. Solo el MCP lo usa, después de revisar permisos en la base. */
export interface Almacen {
  guardar(ruta: string, bytes: Uint8Array, mime: string): Promise<void>;
  leer(ruta: string): Promise<Uint8Array>;
  borrar(ruta: string): Promise<void>;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RUTA_VALIDA = new RegExp(`^${UUID}/${UUID}(-mini)?$`, 'i');

/** La única forma de ruta: `<finca>/<documento>` (+ `-mini` para la miniatura). */
export function rutaDocumento(empresaId: string, documentoId: string, miniatura = false): string {
  return `${empresaId}/${documentoId}${miniatura ? '-mini' : ''}`;
}

function exigirRuta(ruta: string): void {
  if (!RUTA_VALIDA.test(ruta)) throw new Error(`Ruta de archivo no válida: ${ruta.slice(0, 80)}`);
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
