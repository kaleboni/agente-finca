import { describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import { aplicarMigraciones, CARPETA_MIGRACIONES } from '../src/db/migraciones.js';
import { crearDbPrueba } from './ayuda/db.js';

describe('banco de pruebas', () => {
  it('comoUsuario expone auth.uid() y el canal', async () => {
    const db = await crearDbPrueba();
    const uid = '00000000-0000-0000-0000-0000000000a1';
    const fila = await comoUsuario(db, { usuarioId: uid, canal: 'prueba' }, async (tx) =>
      (await tx.query<{ u: string; c: string; r: string }>(
        `select auth.uid() as u, current_setting('app.canal', true) as c, current_user as r`)).rows[0]);
    expect(fila).toEqual({ u: uid, c: 'prueba', r: 'authenticated' });
  });

  it('las migraciones no se aplican dos veces', async () => {
    const db = await crearDbPrueba();
    expect(await aplicarMigraciones(db, CARPETA_MIGRACIONES)).toEqual([]);
  });

  it('fuera de una sesión auth.uid() es nulo y no revienta', async () => {
    const db = await crearDbPrueba();
    await comoUsuario(db, { usuarioId: '00000000-0000-0000-0000-0000000000a1', canal: 'prueba' }, async () => null);
    const fila = await db.transaccion(async (tx) =>
      (await tx.query<{ u: string | null }>(`select auth.uid() as u`)).rows[0]);
    expect(fila.u).toBeNull();
  });
});
