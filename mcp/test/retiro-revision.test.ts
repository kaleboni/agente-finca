// Tiempo de retiro: los huecos que encontró la revisión de QA (19-dic-2026). Cada prueba era un caso donde un animal en
// retiro se podía vender, o un aviso o un arete se perdía; ahora debe frenarse.
import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import { ejecutarTareasDiarias } from '../src/dominio/tareas.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
import { llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-17';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
const filas = async <T>(sql: string, params: unknown[] = []) => db.transaccion(async (tx) => (await tx.query<T>(sql, params)).rows);
const idDe = async (arete: string) => (await filas<{ id: string }>(`select id from animales where arete = $1 and estado = 'en_finca'`, [arete]))[0].id;
const loteDe = (aretes: string[], fecha = HOY, extra: Record<string, unknown> = {}) => ({
  fecha, subasta: 'Cañas', comisionPct: 3.5, animales: aretes.map((arete) => ({ arete, pesoKg: 420, precioKg: 1500 })), ...extra,
});
const tratar = (arete: string, fecha: string, producto: string, retiroDias?: number, hoy = HOY) => llamar('admin', 'registrar_tratamiento', {
  fecha, aplicaciones: [{ aretes: [arete], productos: [{ producto, cantidad: 5, ...(retiroDias === undefined ? {} : { retiroDias }) }] }],
}, hoy);
/** Lo que haría alguien con su propio token directo en la base (sin pasar por las herramientas). */
const directo = <T>(usuario: string, fn: (tx: { query: (sql: string, p?: unknown[]) => Promise<{ rows: T[] }> }) => Promise<unknown>) =>
  comoUsuario(db, { usuarioId: usuario, canal: 'prueba' }, async (tx) => {
    await tx.query(`select set_config('app.hoy', $1, true)`, [HOY]);
    return fn(tx as never);
  });

describe('retiro: revisión de QA', () => {
  beforeEach(async () => {
    db = await crearDbPrueba();
    await sembrar(db);
    await llamar('dueno', 'registrar_compra', {
      fecha: '2026-10-01', subasta: 'Kiko Alfaro', numeroFactura: 'KA-1', zona: 'Bajo 1',
      animales: ['5560', '5561', '5562'].map((arete) => ({ arete, tipo: 'Toro', pesoKg: 300, precioKg: 1500 })),
    }, '2026-10-01');
  });

  it('subir los días de un producto vuelve a poner en retiro al animal cuyo retiro viejo (corto) ya pasó', async () => {
    // Se anotó mal: 14 días (libre 09/12). La etiqueta dice 35: queda en retiro hasta el 30/12.
    expect((await tratar('5560', '2026-11-25', 'Ivermectina', 14)).error).toBe(false);
    expect((await llamar('admin', 'configurar_medicamento', { producto: 'Ivermectina', retiroDias: 35 })).error).toBe(false);
    expect(await filas(`select retiro_dias from tratamientos`)).toEqual([{ retiro_dias: 35 }]);
    expect((await llamar('admin', 'animales_en_retiro', { aretes: ['5560'] })).texto).toMatch(/30\/12\/2026/);
    expect((await llamar('admin', 'crear_lote_venta', loteDe(['5560']))).texto).toMatch(/hay animales en tiempo de retiro/);
    // Lo que ni con los días nuevos estaría en retiro sigue como estaba (historia).
    expect((await tratar('5561', '2026-09-01', 'Antibiótico', 10, '2026-10-05')).error).toBe(true); // antes del ingreso
    expect((await tratar('5561', '2026-10-02', 'Antibiótico', 10)).error).toBe(false);
    await llamar('admin', 'configurar_medicamento', { producto: 'Antibiótico', retiroDias: 20 });
    expect(await filas(`select retiro_dias from tratamientos where producto = 'Antibiótico'`)).toEqual([{ retiro_dias: 10 }]);
  });

  it('cambiar la fecha de un lote no mete la venta dentro del retiro', async () => {
    expect((await tratar('5560', '2026-11-15', 'Ivermectina', 35)).error).toBe(false); // libre 20/12
    const creado = await llamar('admin', 'crear_lote_venta', loteDe(['5560'], '2026-12-22'));
    expect(creado.error).toBe(false);
    const editado = await llamar('admin', 'editar_registro', { tabla: 'ventas_lotes', id: creado.datos.loteId, cambios: { fecha: HOY } });
    expect(editado.texto).toMatch(/Con la fecha 17\/12\/2026 el lote tendría animales en tiempo de retiro \(5560\)/);
    expect(await filas(`select fecha from ventas_lotes`)).toEqual([{ fecha: '2026-12-22' }]);
    // Correrla a otro día libre sí se puede.
    expect((await llamar('admin', 'editar_registro', { tabla: 'ventas_lotes', id: creado.datos.loteId, cambios: { fecha: '2026-12-21' } })).error).toBe(false);
  });

  it('la base no deja vender un animal en retiro aunque se escriba directo en ella', async () => {
    expect((await tratar('5560', '2026-12-10', 'Ivermectina', 35)).error).toBe(false);
    const animal = await idDe('5560');
    await expect(directo(IDS.admin, async (tx) => {
      const lote = (await tx.query(`insert into ventas_lotes (empresa_id, fecha, subasta, comision_pct, adelanto) values ($1, $2, 'X', 3.5, 0) returning id`, [IDS.biv, HOY])).rows[0] as { id: string };
      await tx.query(`insert into ventas (empresa_id, lote_id, animal_id, peso_venta_kg, precio_kg) values ($1, $2, $3, 420, 1500)`, [IDS.biv, lote.id, animal]);
    })).rejects.toThrow(/5560 está en tiempo de retiro/);
    // El dueño sí, en un lote con su motivo.
    expect((await llamar('dueno', 'crear_lote_venta', loteDe(['5560'], HOY, { motivoRetiro: 'Lo pidió el comprador' }))).error).toBe(false);
  });

  it('el aviso de los que salen de retiro también llega para un animal que se suma a una fecha ya avisada', async () => {
    expect((await tratar('5560', '2026-11-19', 'Ivermectina', 35, '2026-11-19')).error).toBe(false); // libre 24/12
    await ejecutarTareasDiarias(db, HOY);
    expect((await tratar('5561', '2026-12-18', 'Antibiótico', 6, '2026-12-18')).error).toBe(false); // libre 24/12 también
    await ejecutarTareasDiarias(db, '2026-12-18');
    await ejecutarTareasDiarias(db, '2026-12-19'); // y no se repite al día siguiente
    const notis = await filas<{ texto: string }>(`select texto from notificaciones where tipo = 'sale_de_retiro' and usuario_id = $1 order by creado_en`, [IDS.dueno]);
    expect(notis).toHaveLength(2);
    expect(notis[1].texto).toMatch(/5560 y 5561/);
  });

  it('quien es miembro de dos fincas recibe el aviso de cada una', async () => {
    await db.transaccion((tx) => tx.query(`insert into miembros (empresa_id, usuario_id, rol) values ($1, $2, 'administrador')`, [IDS.otra, IDS.dueno]));
    const otro = await sembrarAnimal(db, { arete: '7001', empresa: IDS.otra, zona: 'Potrero Uno', fecha: '2026-10-01' });
    await db.transaccion((tx) => tx.query(
      `insert into tratamientos (empresa_id, grupo, fecha, animal_id, producto, retiro_dias) values ($1, gen_random_uuid(), '2026-11-19', $2, 'Ivermectina', 35)`, [IDS.otra, otro]));
    expect((await tratar('5560', '2026-11-19', 'Ivermectina', 35, '2026-11-19')).error).toBe(false);
    await ejecutarTareasDiarias(db, HOY);
    const notis = await filas<{ empresa_id: string }>(`select empresa_id from notificaciones where tipo = 'sale_de_retiro' and usuario_id = $1`, [IDS.dueno]);
    expect(notis.map((n) => n.empresa_id).sort()).toEqual([IDS.biv, IDS.otra].sort());
  });

  it('el administrador no saca un animal de retiro intercambiando aretes; el dueño sí puede corregir el arete', async () => {
    expect((await tratar('5560', '2026-12-10', 'Ivermectina', 35)).error).toBe(false);
    const tratado = await idDe('5560');
    const r = await llamar('admin', 'editar_registro', { tabla: 'animales', id: tratado, cambios: { arete: 'TMP' } });
    expect(r.texto).toMatch(/5560 está en tiempo de retiro: solo el dueño le puede cambiar el arete/);
    // A un animal libre sí se le corrige el arete.
    expect((await llamar('admin', 'editar_registro', { tabla: 'animales', id: await idDe('5561'), cambios: { arete: '5563' } })).error).toBe(false);
    expect((await llamar('dueno', 'editar_registro', { tabla: 'animales', id: tratado, cambios: { arete: '5564' } })).error).toBe(false);
  });

  it('el administrador no borra un animal en retiro (ni para volver a comprarlo con el mismo arete)', async () => {
    expect((await tratar('5560', '2026-12-10', 'Ivermectina', 35)).error).toBe(false);
    expect((await llamar('admin', 'eliminar_registro', { tabla: 'animales', id: await idDe('5560'), descripcion: '5560, novillo' })).texto).toMatch(/solo el dueño lo puede borrar/);
    expect(await filas(`select 1 from tratamientos`)).toHaveLength(1);
    // Directo en la base tampoco.
    await expect(directo(IDS.admin, (tx) => tx.query(`delete from animales where arete = '5560'`))).rejects.toThrow(/solo el dueño lo puede borrar/);
  });

  it('el administrador no baja los días borrando el producto del catálogo y creándolo de nuevo', async () => {
    expect((await tratar('5560', '2026-12-10', 'Ivermectina', 35)).error).toBe(false);
    await expect(directo(IDS.admin, (tx) => tx.query(`delete from medicamentos where clave = 'ivermectina'`)))
      .rejects.toThrow(/Solo el dueño puede borrar un producto del catálogo/);
    expect(await filas(`select retiro_dias from medicamentos`)).toEqual([{ retiro_dias: 35 }]);
  });

  it('el administrador no quita el motivo del dueño de un lote forzado', async () => {
    expect((await tratar('5560', '2026-12-10', 'Ivermectina', 35)).error).toBe(false);
    const r = await llamar('dueno', 'crear_lote_venta', loteDe(['5560'], HOY, { motivoRetiro: 'Lo pidió el comprador' }));
    expect(r.error).toBe(false);
    await expect(directo(IDS.admin, (tx) => tx.query(`update ventas_lotes set retiro_forzado = null where id = $1`, [r.datos.loteId])))
      .rejects.toThrow(/Solo el dueño puede vender animales en retiro/);
    expect((await llamar('dueno', 'avisos')).texto).toMatch(/salió con animales en retiro/);
  });

  it('"9413" con un vendido de arete 9413 y el 00-158-9413 en finca pide el arete completo en vez de decir libre', async () => {
    const vendido = await sembrarAnimal(db, { arete: '9413', zona: 'Bajo 2', fecha: '2026-09-01' });
    await db.transaccion((tx) => tx.query(`update animales set estado = 'vendido' where id = $1`, [vendido]));
    await sembrarAnimal(db, { arete: '001589413', zona: 'Bajo 1', fecha: '2026-10-01' });
    expect((await tratar('00-158-9413', '2026-12-10', 'Ivermectina', 35)).error).toBe(false);
    const r = await llamar('admin', 'animales_en_retiro', { aretes: ['9413'] });
    expect(r.texto).toMatch(/9413 puede ser 9413 \(ya no está en finca\) o 00-158-9413 \(en finca\)/);
    expect(r.texto).not.toMatch(/Todos libres/);
    // Con el arete completo, cada uno se encuentra.
    expect((await llamar('admin', 'animales_en_retiro', { aretes: ['00-158-9413'] })).texto).toMatch(/14\/01\/2027/);
  });

  it('"el 9413" con dos animales en finca (9413 y 00-158-9413) no escoge uno: pide el arete completo', async () => {
    await sembrarAnimal(db, { arete: '9413', zona: 'Bajo 2', fecha: '2026-10-01' });
    await sembrarAnimal(db, { arete: '001589413', zona: 'Bajo 1', fecha: '2026-10-01' });
    expect((await tratar('9413', '2026-12-10', 'Ivermectina', 35)).texto).toMatch(/9413 puede ser 9413 o 00-158-9413\. Diga el arete completo/);
    expect(await filas(`select 1 from tratamientos`)).toHaveLength(0);
  });

  it('acepta «el 9413» como lo dicta la gente, si solo un animal en finca termina así', async () => {
    await sembrarAnimal(db, { arete: '001589413', zona: 'Bajo 1', fecha: '2026-10-01' });
    expect((await tratar('el 9413', '2026-12-10', 'Ivermectina', 35)).error).toBe(false);
    expect((await llamar('admin', 'crear_lote_venta', loteDe(['al arete 9413']))).texto).toMatch(/00-158-9413 en retiro hasta el 14\/01\/2027/);
  });

  it('el mismo animal con arete completo y parcial en un lote se dice claro', async () => {
    await sembrarAnimal(db, { arete: '001589413', zona: 'Bajo 1', fecha: '2026-10-01' });
    const r = await llamar('admin', 'crear_lote_venta', loteDe(['00-158-9413', '9413']));
    expect(r.texto).toMatch(/9413 es el mismo animal que 00-158-9413/);
  });

  it('un motivo que con los espacios quitados queda corto se rechaza con un mensaje claro', async () => {
    expect((await tratar('5560', '2026-12-10', 'Ivermectina', 35)).error).toBe(false);
    const r = await llamar('dueno', 'crear_lote_venta', loteDe(['5560'], HOY, { motivoRetiro: '  ok  ' }));
    expect(r.error).toBe(true);
    expect(r.texto).not.toMatch(/No se pudo completar/);
    expect(await filas(`select 1 from ventas_lotes`)).toHaveLength(0);
  });
});
