import type { Canal, Db, Tx } from '../tipos.js';

async function ponerUsuario(tx: Tx, quien: { usuarioId: string; canal: Canal; conversacion?: string }): Promise<void> {
  await tx.query(`set local role authenticated`);
  await tx.query(`select set_config('request.jwt.claims', $1, true), set_config('app.canal', $2, true), set_config('app.conversacion', $3, true)`, [
    JSON.stringify({ sub: quien.usuarioId, role: 'authenticated' }),
    quien.canal,
    quien.conversacion ?? '',
  ]);
}

/**
 * Corre `fn` en una transacción como el usuario, igual que PostgREST:
 * rol `authenticated`, claims del JWT y el canal por donde llegó.
 */
export async function comoUsuario<T>(
  db: Db,
  quien: { usuarioId: string; canal: Canal; conversacion?: string },
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaccion(async (tx) => {
    await ponerUsuario(tx, quien);
    return fn(tx);
  });
}

/**
 * Dentro de una transacción de usuario, corre `fn` como el sistema (sin RLS, huella "sistema") y vuelve al usuario.
 * Solo para trabajo derivado que el código decide por completo y que se limita a la finca del usuario
 * (por ejemplo, rehacer las mezclas del estabulado cuando un peón anota un traslado con fecha atrasada).
 * Si `fn` falla no se restaura nada: la transacción entera se deshace.
 */
export async function comoSistema<T>(tx: Tx, volverA: { usuarioId: string; canal: Canal; conversacion?: string }, fn: () => Promise<T>): Promise<T> {
  await tx.query(`reset role`);
  await tx.query(`select set_config('request.jwt.claims', '', true), set_config('app.canal', 'sistema', true)`);
  const r = await fn();
  await ponerUsuario(tx, volverA);
  return r;
}
