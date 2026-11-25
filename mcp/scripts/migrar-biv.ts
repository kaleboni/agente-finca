/**
 * Pasa el respaldo de la app vieja de BIV a la base nueva y muestra la paridad.
 *
 *   npx tsx scripts/migrar-biv.ts <respaldo.json> (--empresa <id> | --crear "BIV" [--region zona_norte]) [--dueno correo] [--seco]
 *
 * --dueno deja esa cuenta (ya creada en Supabase) como dueña de la finca, para poder entrar a verla.
 *
 * Base: DATABASE_URL (Postgres de Supabase) o, sin ella, la base local de desarrollo (.datos-dev).
 * --seco corre todo en una transacción que se deshace al final: solo muestra lo que pasaría.
 * Si algún renglón de la paridad no cuadra, no guarda nada.
 */
import { readFileSync } from 'node:fs';
import { crearDbPg } from '../src/db/pg.js';
import { crearDbPglite } from '../src/db/pglite.js';
import { empresaParaMigrar, migrarBiv, type Paridad, type RespaldoGbiv } from '../src/migracion/biv.js';
import { DB_LOCAL } from './demo.js';

const args = process.argv.slice(2);
const opcion = (nombre: string) => { const i = args.indexOf(nombre); return i >= 0 ? args[i + 1] : undefined; };
const archivo = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--seco'));
const seco = args.includes('--seco');
const empresa = opcion('--empresa');
const crear = opcion('--crear');
const region = opcion('--region') ?? 'zona_norte';
const dueno = opcion('--dueno');
if (!archivo || (!empresa && !crear)) {
  console.error('Uso: npx tsx scripts/migrar-biv.ts <respaldo.json> (--empresa <id> | --crear "BIV" [--region zona_norte]) [--dueno correo] [--seco]');
  process.exit(2);
}

const respaldo = JSON.parse(readFileSync(archivo, 'utf8')) as RespaldoGbiv;
const db = process.env.DATABASE_URL ? crearDbPg(process.env.DATABASE_URL) : await crearDbPglite(DB_LOCAL);
class Deshacer extends Error {}

const colones = (v: number) => v.toLocaleString('es-CR', { maximumFractionDigits: 2 });
function mostrar(paridad: Paridad[], resumen: Record<string, number>) {
  console.log('\nParidad con la app vieja');
  console.table(paridad.map((p) => ({ Campo: p.campo, 'App vieja': colones(p.appVieja), Nueva: colones(p.nueva), Diferencia: colones(p.nueva - p.appVieja), Cuadra: p.ok ? 'sí' : 'NO' })));
  console.log('Resumen:', resumen);
}

let codigo = 0;
try {
  await db.transaccion(async (tx) => {
    const empresaId = await empresaParaMigrar(tx, { empresa, crear, region, dueno });
    const { paridad, resumen } = await migrarBiv(tx, empresaId, respaldo);
    mostrar(paridad, resumen);
    if (!paridad.every((p) => p.ok)) {
      codigo = 1;
      console.error('\nLa paridad no cuadra: no se guardó nada.');
      throw new Deshacer();
    }
    if (seco) {
      console.log('\nPrueba en seco: no se guardó nada.');
      throw new Deshacer();
    }
    console.log(`\nListo: datos guardados en la finca ${empresaId}.`);
  });
} catch (e) {
  if (!(e instanceof Deshacer)) {
    console.error((e as Error).message);
    codigo = 1;
  }
} finally {
  await db.cerrar();
}
process.exit(codigo);
