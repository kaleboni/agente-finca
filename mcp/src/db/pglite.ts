import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import type { Db, Tx } from '../tipos.js';
import { aplicarMigraciones, CARPETA_MIGRACIONES } from './migraciones.js';
import { lectores } from './tipos-pg.js';

const CUNA = new URL('./cuna-auth.sql', import.meta.url);

async function abrir(opciones: { dir?: string; plantilla?: Blob }): Promise<{ pg: PGlite; db: Db }> {
  const pg = await PGlite.create({
    dataDir: opciones.dir,
    loadDataDir: opciones.plantilla,
    extensions: { pgcrypto },
    parsers: lectores,
  });
  await pg.exec(`set timezone to 'UTC'`);
  const db: Db = {
    transaccion: (fn) =>
      pg.transaction(async (t) => {
        const tx: Tx = {
          query: async (sql, params) => ({ rows: (await t.query(sql, params)).rows as never[] }),
          exec: async (sql) => {
            await t.exec(sql);
          },
        };
        return fn(tx);
      }),
    cerrar: () => pg.close(),
  };
  return { pg, db };
}

async function prepararEsquema(db: Db): Promise<void> {
  await db.transaccion(async (tx) => tx.exec(await readFile(CUNA, 'utf8')));
  await aplicarMigraciones(db, CARPETA_MIGRACIONES);
}

/**
 * Postgres embebido (pruebas y desarrollo): aplica la cuña de Supabase y luego las migraciones.
 * Con `plantilla` (una base ya migrada, de `exportarPlantillaPglite`) arranca de esa copia y solo aplica lo que falte.
 */
export async function crearDbPglite(dir?: string, opciones: { plantilla?: Blob } = {}): Promise<Db> {
  const { db } = await abrir({ dir, plantilla: opciones.plantilla });
  if (opciones.plantilla) await aplicarMigraciones(db, CARPETA_MIGRACIONES);
  else await prepararEsquema(db);
  return db;
}

/** Una base en memoria ya migrada, empaquetada para copiarla rápido (pruebas). */
export async function exportarPlantillaPglite(): Promise<Blob> {
  const { pg, db } = await abrir({});
  await prepararEsquema(db);
  const copia = await pg.dumpDataDir('none');
  await pg.close();
  return copia;
}
