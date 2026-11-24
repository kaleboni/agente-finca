import type { Db } from '../../src/tipos.js';
import { crearDbPglite } from '../../src/db/pglite.js';

export async function crearDbPrueba(): Promise<Db> {
  return crearDbPglite();
}
