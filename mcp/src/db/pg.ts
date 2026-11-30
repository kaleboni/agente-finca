import pg from 'pg';
import type { Db, Tx } from '../tipos.js';
import { lectores } from './tipos-pg.js';

/** Postgres de verdad (Supabase). Cada transacción usa un cliente del pool. */
export function crearDbPg(url: string, max = Number(process.env.PG_POOL_MAX ?? 10)): Db {
  // En Vercel cada instancia abre su propio pool: PG_POOL_MAX bajo (2-3) y el pooler de Supabase en modo transaction.
  const pool = new pg.Pool({
    connectionString: url,
    max,
    types: {
      getTypeParser: ((oid: number, formato?: 'text' | 'binary') =>
        lectores[oid] ?? pg.types.getTypeParser(oid, formato)) as typeof pg.types.getTypeParser,
    },
  });
  return {
    async transaccion(fn) {
      const cliente = await pool.connect();
      const tx: Tx = {
        query: async (sql, params) => ({ rows: (await cliente.query(sql, params as unknown[])).rows }),
        exec: async (sql) => {
          await cliente.query(sql);
        },
      };
      try {
        await cliente.query('begin');
        const r = await fn(tx);
        await cliente.query('commit');
        return r;
      } catch (e) {
        await cliente.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        cliente.release();
      }
    },
    cerrar: () => pool.end(),
  };
}
