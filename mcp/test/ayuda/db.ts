import type { Db } from '../../src/tipos.js';
import { crearDbPglite } from '../../src/db/pglite.js';

export async function crearDbPrueba(): Promise<Db> {
  return crearDbPglite();
}

/** Ids fijos de las pruebas. */
export const IDS = {
  biv: '00000000-0000-0000-0000-0000000000e1',
  otra: '00000000-0000-0000-0000-0000000000e2',
  dueno: '00000000-0000-0000-0000-0000000000a1',
  admin: '00000000-0000-0000-0000-0000000000a2',
  contador: '00000000-0000-0000-0000-0000000000a3',
  peon: '00000000-0000-0000-0000-0000000000a4',
  dueno2: '00000000-0000-0000-0000-0000000000b1',
} as const;

/** BIV con los cuatro puestos y OTRA con su dueño. Corre como superusuario. */
export async function sembrar(db: Db): Promise<void> {
  await db.transaccion(async (tx) => {
    await tx.query(`insert into empresas (id, nombre, region, canton) values ($1, 'BIV', 'pacifico_norte', 'Cañas'), ($2, 'OTRA', 'valle_central', null)`,
      [IDS.biv, IDS.otra]);
    for (const [clave, id] of Object.entries(IDS)) {
      if (clave === 'biv' || clave === 'otra') continue;
      await tx.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${clave}@prueba.cr`]);
    }
    await tx.query(
      `insert into miembros (empresa_id, usuario_id, rol) values
         ($1, $2, 'dueno'), ($1, $3, 'administrador'), ($1, $4, 'contador'), ($1, $5, 'peon'), ($6, $7, 'dueno')`,
      [IDS.biv, IDS.dueno, IDS.admin, IDS.contador, IDS.peon, IDS.otra, IDS.dueno2]);
  });
}
