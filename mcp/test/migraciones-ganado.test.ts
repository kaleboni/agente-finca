import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db, Tx } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, zonaId } from './ayuda/db.js';

let db: Db;
beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

const como = <T>(u: string, fn: (tx: Tx) => Promise<T>) => comoUsuario(db, { usuarioId: u, canal: 'prueba' }, fn);

async function altaAnimal(u: string, a: { arete: string; precioKg?: number; empresa?: string }): Promise<string> {
  return como(u, async (tx) => {
    const empresa = a.empresa ?? IDS.biv;
    const id = (await tx.query<{ id: string }>(
      `insert into animales (empresa_id, arete, tipo, fecha_ingreso, peso_ingreso_kg) values ($1, $2, 'Toro', '2026-11-01', 300) returning id`,
      [empresa, a.arete])).rows[0].id;
    if (a.precioKg != null) {
      await tx.query(
        `insert into compra_lineas (empresa_id, animal_id, precio_kg, monto, flete, total_compra) values ($1, $2, $3, $4, 0, $4)`,
        [empresa, id, a.precioKg, 300 * a.precioKg]);
    }
    return id;
  });
}

const contar = (u: string, tabla: string) =>
  como(u, async (tx) => (await tx.query(`select 1 from ${tabla}`)).rows.length);

async function moverComo(u: string, empresa: string, animal: string, zona: string | null) {
  return como(u, (tx) => tx.query(
    `insert into movimientos (empresa_id, animal_id, fecha, zona_destino_id, motivo) values ($1, $2, '2026-11-02', $3, 'traslado')`,
    [empresa, animal, zona]));
}

describe('tablas de ganado', () => {
  it('el peón ve animales pero no lo que costaron', async () => {
    await altaAnimal(IDS.dueno, { arete: 'A1', precioKg: 1500 });
    expect(await contar(IDS.peon, 'animales')).toBe(1);
    expect(await contar(IDS.peon, 'compra_lineas')).toBe(0);
    expect(await contar(IDS.admin, 'compra_lineas')).toBe(1);
    expect(await contar(IDS.contador, 'compra_lineas')).toBe(1);
  });

  it('el peón registra movimientos pero no compras', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    await moverComo(IDS.peon, IDS.biv, id, await zonaId(db, IDS.biv, 'Bajo 1'));
    expect(await contar(IDS.peon, 'movimientos')).toBe(1);
    await expect(como(IDS.peon, (tx) =>
      tx.query(`insert into compras (empresa_id, fecha, subasta) values ($1, '2026-11-01', 'Cañas')`, [IDS.biv])))
      .rejects.toThrow(/row-level security/);
    await expect(altaAnimal(IDS.peon, { arete: 'A2' })).rejects.toThrow(/row-level security/);
  });

  it('el contador no registra movimientos', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    await expect(moverComo(IDS.contador, IDS.biv, id, null)).rejects.toThrow(/row-level security/);
  });

  it('el peón agrega movimientos pero no los edita ni los borra', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    await moverComo(IDS.peon, IDS.biv, id, null);
    await como(IDS.peon, (tx) => tx.query(`update movimientos set fecha = '2026-12-01'`));
    await como(IDS.peon, (tx) => tx.query(`delete from movimientos`));
    const fechas = await como(IDS.peon, async (tx) =>
      (await tx.query<{ fecha: string }>(`select fecha from movimientos`)).rows.map((f) => f.fecha));
    expect(fechas).toEqual(['2026-11-02']);
    await como(IDS.admin, (tx) => tx.query(`delete from movimientos`));
    expect(await contar(IDS.peon, 'movimientos')).toBe(0);
  });

  it('el peón no borra animales', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    await como(IDS.peon, (tx) => tx.query(`delete from animales where id = $1`, [id]));
    expect(await contar(IDS.dueno, 'animales')).toBe(1);
  });

  it('otra finca no ve nada de BIV', async () => {
    await altaAnimal(IDS.dueno, { arete: 'A1', precioKg: 1500 });
    expect(await contar(IDS.dueno2, 'animales')).toBe(0);
    expect(await contar(IDS.dueno2, 'compra_lineas')).toBe(0);
    expect(await contar(IDS.dueno2, 'zonas')).toBe(1);
  });

  it('otra finca no puede colgar registros de un animal de BIV', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    await expect(moverComo(IDS.dueno2, IDS.otra, id, null)).rejects.toThrow(/foreign key/);
    await expect(moverComo(IDS.dueno2, IDS.biv, id, null)).rejects.toThrow(/row-level security/);
  });

  it('no se repite un arete en finca', async () => {
    await altaAnimal(IDS.dueno, { arete: 'A1' });
    await expect(altaAnimal(IDS.dueno, { arete: 'A1' })).rejects.toThrow(/duplicate key/);
  });

  it('un arete vendido se puede volver a usar', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    await como(IDS.dueno, (tx) => tx.query(`update animales set estado = 'vendido' where id = $1`, [id]));
    await altaAnimal(IDS.dueno, { arete: 'A1' });
    expect(await contar(IDS.dueno, 'animales')).toBe(2);
  });

  it('el mismo arete puede estar en dos fincas distintas', async () => {
    await altaAnimal(IDS.dueno, { arete: 'A1' });
    await altaAnimal(IDS.dueno2, { arete: 'A1', empresa: IDS.otra });
  });

  it('la auditoría guarda quién, qué y por dónde', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    await moverComo(IDS.peon, IDS.biv, id, null);
    const filas = await como(IDS.dueno, async (tx) => (await tx.query<{ accion: string; usuario_id: string; canal: string }>(
      `select accion, usuario_id, canal from auditoria where tabla = 'movimientos'`)).rows);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ accion: 'INSERT', usuario_id: IDS.peon, canal: 'prueba' });
    expect(await contar(IDS.peon, 'auditoria')).toBe(0);
  });

  it('el peón solo cambia estado (a muerto) y observaciones de un animal', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    await expect(como(IDS.peon, (tx) => tx.query(`update animales set peso_ingreso_kg = 500 where id = $1`, [id])))
      .rejects.toThrow(/Solo el dueño o el administrador/);
    await expect(como(IDS.peon, (tx) => tx.query(`update animales set estado = 'vendido' where id = $1`, [id])))
      .rejects.toThrow(/Solo el dueño o el administrador/);
    await como(IDS.peon, (tx) => tx.query(`update animales set estado = 'muerto', obs = 'rayo' where id = $1`, [id]));
    await como(IDS.admin, (tx) => tx.query(`update animales set peso_ingreso_kg = 310, estado = 'en_finca' where id = $1`, [id]));
  });

  it('nadie falsea quién creó un registro ni lo cambia después', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    const mov = await como(IDS.peon, async (tx) => (await tx.query<{ id: string }>(
      `insert into movimientos (empresa_id, animal_id, fecha, motivo, creado_por, canal, creado_en)
       values ($1, $2, '2026-11-02', 'traslado', $3, 'app', '2020-01-01') returning id`, [IDS.biv, id, IDS.dueno])).rows[0].id);
    await como(IDS.dueno, (tx) => tx.query(
      `update movimientos set creado_por = $2, canal = 'whatsapp', fecha = '2026-11-03' where id = $1`, [mov, IDS.admin]));
    const f = await db.transaccion(async (tx) => (await tx.query<{ creado_por: string; canal: string; creado_en: string; fecha: string }>(
      `select creado_por, canal, creado_en, fecha from movimientos where id = $1`, [mov])).rows[0]);
    expect(f).toMatchObject({ creado_por: IDS.peon, canal: 'prueba', fecha: '2026-11-03' });
    expect(f.creado_en.startsWith('2020')).toBe(false);
  });

  it('columnas comunes: quién lo creó y por qué canal', async () => {
    const id = await altaAnimal(IDS.dueno, { arete: 'A1' });
    const f = await db.transaccion(async (tx) => (await tx.query<{ creado_por: string; canal: string }>(
      `select creado_por, canal from animales where id = $1`, [id])).rows[0]);
    expect(f).toEqual({ creado_por: IDS.dueno, canal: 'prueba' });
  });
});
