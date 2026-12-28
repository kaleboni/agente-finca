/**
 * Siembra fincas vacías como BIV (sus 11 zonas, sin ganado), una por conversación de prueba: «prueba01@demo.local», «prueba02@demo.local»…
 * Así las pruebas con el modelo real corren a la vez sin pisarse. Solo base local: usa DB_LOCAL y nunca DATABASE_URL.
 *   DB_LOCAL=<carpeta> npx tsx scripts/semilla-pruebas.ts [cuántas]
 */
import { randomUUID } from 'node:crypto';
import { crearDbPglite } from '../src/db/pglite.js';
import { crearFinca } from '../src/dominio/alta-finca.js';
import { ZONAS_VIEJAS } from '../src/migracion/biv.js';
import { DB_LOCAL } from './demo.js';

const cuantas = Number(process.argv[2] ?? 20);
const db = await crearDbPglite(DB_LOCAL);
for (let i = 1; i <= cuantas; i++) {
  const n = String(i).padStart(2, '0');
  await db.transaccion(async (tx) => {
    if ((await tx.query(`select 1 from empresas where nombre = $1`, [`Prueba ${n}`])).rows.length) return;
    for (const c of [`dueno${n}@demo.local`, `prueba${n}@demo.local`]) await tx.query(`insert into auth.users (id, email) values ($1, $2)`, [randomUUID(), c]);
    await crearFinca(tx, {
      nombre: `Prueba ${n}`, region: 'pacifico_norte', zonas: ZONAS_VIEJAS.map(([, nombre, tipo]) => ({ nombre, tipo })),
      miembros: [{ correo: `dueno${n}@demo.local`, rol: 'dueno' }, { correo: `prueba${n}@demo.local`, rol: 'administrador' }],
    });
  });
}
await db.cerrar();
console.log(`${cuantas} fincas de prueba en ${DB_LOCAL}.`);
