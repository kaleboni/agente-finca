import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import type { Db, Tx } from '../tipos.js';
import { aplicarMigraciones, CARPETA_MIGRACIONES } from './migraciones.js';
import { lectores } from './tipos-pg.js';

const CUNA = new URL('./cuna-auth.sql', import.meta.url);

/** Postgres embebido (pruebas y desarrollo): aplica la cuña de Supabase y luego las migraciones. */
export async function crearDbPglite(dir?: string): Promise<Db> {
  const pg = await PGlite.create({ dataDir: dir, extensions: { pgcrypto }, parsers: lectores });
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
  await db.transaccion(async (tx) => tx.exec(await readFile(CUNA, 'utf8')));
  await aplicarMigraciones(db, CARPETA_MIGRACIONES);
  return db;
}
