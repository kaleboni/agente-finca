import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from '../tipos.js';

/** Carpeta `supabase/migrations` en la raíz del repositorio. */
export const CARPETA_MIGRACIONES = fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url));

/** Aplica en orden alfabético las migraciones que falten y devuelve sus nombres. */
export async function aplicarMigraciones(db: Db, carpeta: string): Promise<string[]> {
  await db.transaccion((tx) =>
    tx.exec(`create table if not exists _migraciones (nombre text primary key, en timestamptz not null default now())`));
  const hechas = new Set(
    await db.transaccion(async (tx) =>
      (await tx.query<{ nombre: string }>(`select nombre from _migraciones`)).rows.map((f) => f.nombre)));
  const archivos = (await readdir(carpeta)).filter((a) => a.endsWith('.sql')).sort();
  const aplicadas: string[] = [];
  for (const archivo of archivos) {
    if (hechas.has(archivo)) continue;
    const sql = await readFile(join(carpeta, archivo), 'utf8');
    await db.transaccion(async (tx) => {
      await tx.exec(sql);
      await tx.query(`insert into _migraciones (nombre) values ($1)`, [archivo]);
    });
    aplicadas.push(archivo);
  }
  return aplicadas;
}
