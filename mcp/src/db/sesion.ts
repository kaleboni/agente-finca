import type { Canal, Db, Tx } from '../tipos.js';

/**
 * Corre `fn` en una transacción como el usuario, igual que PostgREST:
 * rol `authenticated`, claims del JWT y el canal por donde llegó.
 */
export async function comoUsuario<T>(
  db: Db,
  quien: { usuarioId: string; canal: Canal },
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaccion(async (tx) => {
    await tx.query(`set local role authenticated`);
    await tx.query(`select set_config('request.jwt.claims', $1, true), set_config('app.canal', $2, true)`, [
      JSON.stringify({ sub: quien.usuarioId, role: 'authenticated' }),
      quien.canal,
    ]);
    return fn(tx);
  });
}
