/**
 * Crea la finca vacía, con las 11 zonas de la app vieja de BIV y su gente, para empezar a ingresar desde cero.
 *
 *   npx tsx scripts/crear-finca.ts --nombre "BIV" --region pacifico_norte \
 *     --dueno correo@papa --dueno correo@hermano --peon correo@empleado [--tope-ia 30] [--seco]
 *
 * --tope-ia: dólares de IA por mes para la finca (por defecto 30). Al 80 % avisa al dueño y al 100 % pasa a Haiku.
 * Las cuentas se crean antes en Supabase (Authentication → Users → Invite). --seco muestra lo que haría sin guardar.
 * Base: DATABASE_URL (Supabase) o, sin ella, la base local de desarrollo.
 */
import { crearDbPg } from '../src/db/pg.js';
import { crearDbPglite } from '../src/db/pglite.js';
import { crearFinca, TOPE_IA_POR_DEFECTO } from '../src/dominio/alta-finca.js';
import { ZONAS_VIEJAS } from '../src/migracion/biv.js';
import type { Region } from '../src/calculos/ganado.js';
import type { Rol } from '../src/tipos.js';
import { DB_LOCAL } from './demo.js';

const args = process.argv.slice(2);
const valores = (nombre: string) => args.flatMap((a, i) => (a === nombre && args[i + 1] ? [args[i + 1]] : []));
const nombre = valores('--nombre')[0];
const region = (valores('--region')[0] ?? 'pacifico_norte') as Region;
const seco = args.includes('--seco');
const topeIaUsd = valores('--tope-ia')[0] !== undefined ? Number(valores('--tope-ia')[0]) : TOPE_IA_POR_DEFECTO;
const miembros = (['dueno', 'administrador', 'contador', 'peon'] as Rol[]).flatMap((rol) => valores(`--${rol}`).map((correo) => ({ correo, rol })));
if (!nombre || !miembros.length) {
  console.error('Uso: npx tsx scripts/crear-finca.ts --nombre "BIV" [--region pacifico_norte] --dueno correo [--administrador correo] [--contador correo] [--peon correo] [--tope-ia 30] [--seco]');
  process.exit(2);
}

const db = process.env.DATABASE_URL ? crearDbPg(process.env.DATABASE_URL) : await crearDbPglite(DB_LOCAL);
class Deshacer extends Error {}
let codigo = 0;
try {
  await db.transaccion(async (tx) => {
    const id = await crearFinca(tx, { nombre, region, zonas: ZONAS_VIEJAS.map(([, n, tipo]) => ({ nombre: n, tipo })), miembros, topeIaUsd });
    console.log(`Finca ${nombre} (${id}), región ${region}, tope de IA US$${topeIaUsd} por mes`);
    console.log(`Zonas: ${ZONAS_VIEJAS.map(([, n]) => n).join(', ')}`);
    for (const m of miembros) console.log(`  ${m.rol.padEnd(13)} ${m.correo}`);
    if (seco) {
      console.log('\nPrueba en seco: no se guardó nada.');
      throw new Deshacer();
    }
    console.log('\nListo: ya pueden entrar e ir ingresando.');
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
