import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, zonaId } from './ayuda/db.js';

let db: Db;
const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'app' }, fn);
const lectura = (tx: Tx, zona: string, o: { fecha?: string; lectura?: string; sobra?: number | null; empresa?: string } = {}) => tx.query(
  `insert into lecturas_comedero (empresa_id, fecha, zona_id, lectura, sobra_pct) values ($1, $2, $3, $4, $5)`,
  [o.empresa ?? IDS.biv, o.fecha ?? '2026-12-20', zona, o.lectura ?? 'vacio', o.sobra ?? null]);
const lecturas = (u: string) => como(u, async (tx) => (await tx.query<{ lectura: string }>(`select lectura from lecturas_comedero order by fecha`)).rows.map((f) => f.lectura));

let estabulado: string;
beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  estabulado = await zonaId(db, IDS.biv, 'Estabulado');
});

describe('lecturas de comedero en la base', () => {
  it('las anotan el dueño y el administrador; las ve toda la finca, también el peón, pero no otra finca', async () => {
    await como(IDS.dueno, (tx) => lectura(tx, estabulado, { fecha: '2026-12-19' }));
    await como(IDS.admin, (tx) => lectura(tx, estabulado, { lectura: 'justo' }));
    for (const u of [IDS.dueno, IDS.admin, IDS.contador, IDS.peon]) expect(await lecturas(u)).toEqual(['vacio', 'justo']);
    expect(await lecturas(IDS.dueno2)).toEqual([]);
  });

  it('el peón y el contador no anotan, no cambian ni borran; otra finca tampoco', async () => {
    await expect(como(IDS.peon, (tx) => lectura(tx, estabulado))).rejects.toThrow(/row-level security/);
    await expect(como(IDS.contador, (tx) => lectura(tx, estabulado))).rejects.toThrow(/row-level security/);
    await expect(como(IDS.dueno2, (tx) => lectura(tx, estabulado))).rejects.toThrow();
    await como(IDS.admin, (tx) => lectura(tx, estabulado));
    for (const u of [IDS.peon, IDS.contador]) {
      await como(u, (tx) => tx.query(`update lecturas_comedero set lectura = 'sobra'`));
      await como(u, (tx) => tx.query(`delete from lecturas_comedero`));
    }
    expect(await lecturas(IDS.dueno)).toEqual(['vacio']);
    await como(IDS.admin, (tx) => tx.query(`update lecturas_comedero set lectura = 'sobra', sobra_pct = 20`));
    expect(await lecturas(IDS.dueno)).toEqual(['sobra']);
    await como(IDS.admin, (tx) => tx.query(`delete from lecturas_comedero`));
    expect(await lecturas(IDS.dueno)).toEqual([]);
  });

  it('una por zona y por día; solo zonas del estabulado; vacío no lleva sobra', async () => {
    await como(IDS.admin, (tx) => lectura(tx, estabulado));
    await expect(como(IDS.admin, (tx) => lectura(tx, estabulado, { lectura: 'sobra' }))).rejects.toThrow(/lecturas_comedero_una_por_dia/);
    const bajo1 = await zonaId(db, IDS.biv, 'Bajo 1');
    await expect(como(IDS.admin, (tx) => lectura(tx, bajo1, { fecha: '2026-12-19' }))).rejects.toThrow(/solo para zonas del estabulado/);
    await expect(como(IDS.admin, (tx) => tx.query(`update lecturas_comedero set zona_id = $1`, [bajo1]))).rejects.toThrow(/solo para zonas del estabulado/);
    await expect(como(IDS.admin, (tx) => lectura(tx, estabulado, { fecha: '2026-12-18', sobra: 10 }))).rejects.toThrow(/Si el comedero quedó vacío, no sobró nada/);
    await expect(como(IDS.admin, (tx) => lectura(tx, estabulado, { fecha: '2026-12-18', lectura: 'otra' }))).rejects.toThrow();
    // Una zona de otra finca no se puede usar.
    const otra = await zonaId(db, IDS.otra, 'Potrero Uno');
    await expect(db.transaccion((tx) => lectura(tx, otra))).rejects.toThrow();
  });

  it('las reglas de la herramienta también valen al editar, en español: sobra de 5 % para arriba, sin fecha futura', async () => {
    const conHoy = (fn: (tx: Tx) => Promise<unknown>) => como(IDS.admin, async (tx) => {
      await tx.query(`select set_config('app.hoy', '2026-12-20', true)`);
      return fn(tx);
    });
    await expect(conHoy((tx) => lectura(tx, estabulado, { lectura: 'sobra', sobra: 4 }))).rejects.toThrow(/sobró menos de 5 %, eso es «justo»/);
    await expect(conHoy((tx) => lectura(tx, estabulado, { fecha: '2026-12-21' }))).rejects.toThrow(/La fecha de la lectura es futura/);
    await conHoy((tx) => lectura(tx, estabulado, { lectura: 'sobra', sobra: 25 }));
    await expect(conHoy((tx) => tx.query(`update lecturas_comedero set fecha = '2026-12-22'`))).rejects.toThrow(/futura/);
    // Pasar a vacío borra lo que sobró (una corrección de una sola columna).
    await conHoy((tx) => tx.query(`update lecturas_comedero set lectura = 'vacio'`));
    expect(await db.transaccion(async (tx) => (await tx.query(`select lectura, sobra_pct from lecturas_comedero`)).rows)).toEqual([{ lectura: 'vacio', sobra_pct: null }]);
  });

  it('quién y por qué canal los pone la base, y todo queda en la auditoría', async () => {
    await como(IDS.admin, (tx) => lectura(tx, estabulado));
    await como(IDS.dueno, (tx) => tx.query(`update lecturas_comedero set lectura = 'justo', creado_por = $1`, [IDS.dueno]));
    await como(IDS.dueno, (tx) => tx.query(`delete from lecturas_comedero`));
    const huella = await db.transaccion(async (tx) => (await tx.query<{ accion: string; usuario_id: string; canal: string }>(
      `select accion, usuario_id, canal from auditoria where tabla = 'lecturas_comedero' order by id`)).rows);
    expect(huella).toEqual([
      { accion: 'INSERT', usuario_id: IDS.admin, canal: 'app' },
      { accion: 'UPDATE', usuario_id: IDS.dueno, canal: 'app' },
      { accion: 'DELETE', usuario_id: IDS.dueno, canal: 'app' }]);
    const despues = await db.transaccion(async (tx) => (await tx.query<{ creado_por: string }>(
      `select despues ->> 'creado_por' as creado_por from auditoria where tabla = 'lecturas_comedero' and accion = 'UPDATE'`)).rows[0]);
    expect(despues.creado_por).toBe(IDS.admin);
  });
});
