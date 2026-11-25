/**
 * Para el proveedor: ver y agregar tasas legales (corre como dueño de la base, no como usuario).
 * Uso:
 *   npx tsx scripts/tablas-legales.ts listar
 *   npx tsx scripts/tablas-legales.ts agregar-tasa AAAA-MM-DD patronal obrero      (ej. 2027-01-01 0.2683 0.1083)
 *   npx tsx scripts/tablas-legales.ts agregar-minimo categoria AAAA-MM-DD mensual  (ej. no_calificado 2027-01-01 379434.87)
 * Con DATABASE_URL usa esa base (Supabase); si no, la base local de desarrollo.
 */
import { crearDbPg } from '../src/db/pg.js';
import { crearDbPglite } from '../src/db/pglite.js';
import { DB_LOCAL } from './demo.js';

try {
  process.loadEnvFile('.env');
} catch {
  // sin .env
}

const [orden, ...args] = process.argv.slice(2);
const db = process.env.DATABASE_URL ? crearDbPg(process.env.DATABASE_URL) : await crearDbPglite(DB_LOCAL);
const fecha = /^\d{4}-\d{2}-\d{2}$/;
const fraccion = (s: string | undefined) => {
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n >= 1) throw new Error(`Tasa inválida: ${s} (use fracción, por ejemplo 0.2683).`);
  return n;
};

await db.transaccion(async (tx) => {
  if (orden === 'agregar-tasa') {
    const [desde, patronal, obrero] = args;
    if (!fecha.test(desde ?? '')) throw new Error('Fecha AAAA-MM-DD.');
    await tx.query(`insert into tasas_ccss values ($1, $2, $3) on conflict (vigente_desde) do update set patronal = excluded.patronal, obrero = excluded.obrero`,
      [desde, fraccion(patronal), fraccion(obrero)]);
  } else if (orden === 'agregar-minimo') {
    const [categoria, desde, mensual] = args;
    if (!categoria || !fecha.test(desde ?? '') || !(Number(mensual) > 0)) throw new Error('Uso: agregar-minimo categoria AAAA-MM-DD mensual');
    await tx.query(`insert into salarios_minimos values ($1, $2, $3) on conflict (categoria, vigente_desde) do update set mensual = excluded.mensual`,
      [categoria, desde, Number(mensual)]);
  } else if (orden !== 'listar') {
    throw new Error('Órdenes: listar, agregar-tasa, agregar-minimo.');
  }
  console.log('CCSS:');
  console.table((await tx.query(`select vigente_desde::text as desde, patronal, obrero from tasas_ccss order by 1`)).rows);
  console.log('Salarios mínimos:');
  console.table((await tx.query(`select categoria, vigente_desde::text as desde, mensual from salarios_minimos order by 1, 2`)).rows);
});
process.exit(0);
