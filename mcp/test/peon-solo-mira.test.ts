import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal, zonaId } from './ayuda/db.js';
import { herramientasDe, llamar } from './ayuda/mcp.js';

// Decisión de Kalid (2026-11-26): el empleado (peón) solo mira; las pesas, movimientos y demás los anota el
// administrador o el dueño.
let db: Db;
beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await sembrarAnimal(db, { arete: '101', zona: 'Bajo 1' });
});

describe('el peón solo mira', () => {
  it('no recibe herramientas que anotan', async () => {
    const suyas = await herramientasDe(db, 'peon');
    for (const h of ['mover_animales', 'registrar_pesa', 'registrar_muerte', 'registrar_salida_insumo', 'registrar_conteo_insumo']) {
      expect(suyas).not.toContain(h);
    }
    expect(suyas).toEqual(expect.arrayContaining(['buscar_animales', 'estado_zonas', 'existencias_insumos', 'resumen_finca']));
    expect((await llamar(db, 'peon', 'buscar_animales', {})).error).toBe(false);
  });

  it('la base tampoco lo deja anotar aunque llegue directo', async () => {
    const destino = await zonaId(db, IDS.biv, 'Centro');
    const quien = { usuarioId: IDS.peon, canal: 'app' as const };
    await expect(comoUsuario(db, quien, (tx) => tx.query(
      `insert into pesajes (empresa_id, fecha) values ($1, '2026-11-25')`, [IDS.biv]))).rejects.toThrow();
    await expect(comoUsuario(db, quien, async (tx) => {
      const a = (await tx.query<{ id: string }>(`select id from animales where arete = '101'`)).rows[0];
      await tx.query(`insert into movimientos (empresa_id, animal_id, fecha, zona_destino_id, motivo) values ($1, $2, '2026-11-25', $3, 'traslado')`,
        [IDS.biv, a.id, destino]);
    })).rejects.toThrow();
  });

  it('el administrador sí anota', async () => {
    expect(await herramientasDe(db, 'admin')).toEqual(expect.arrayContaining(['mover_animales', 'registrar_pesa']));
  });
});
