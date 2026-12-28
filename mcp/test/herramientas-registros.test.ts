import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
const uno = async <T>(sql: string, params: unknown[] = []) => db.transaccion(async (tx) => (await tx.query<T>(sql, params)).rows[0]);
const contar = async (sql: string, params: unknown[] = []) => db.transaccion(async (tx) => (await tx.query(sql, params)).rows.length);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await llamar('dueno', 'registrar_compra', {
    fecha: '2026-11-23', subasta: 'Cañas', zona: 'Bajo 1',
    animales: [{ arete: 'T1', tipo: 'Toro', pesoKg: 300, precioKg: 1500, flete: 5000 }, { arete: 'T2', tipo: 'Toro', pesoKg: 320, precioKg: 1500 }],
  });
});

const lineaDe = (arete: string) => uno<{ id: string; animal_id: string; monto: number; total_compra: number }>(
  `select cl.id, cl.animal_id, cl.monto, cl.total_compra from compra_lineas cl join animales a on a.id = cl.animal_id where a.arete = $1`, [arete]);

describe('editar y eliminar', () => {
  it('solo dueño y administrador editan; solo el dueño ve el historial', async () => {
    expect(await herramientasDe(db, 'peon')).not.toContain('editar_registro');
    expect(await herramientasDe(db, 'contador')).not.toContain('eliminar_registro');
    expect(await herramientasDe(db, 'admin')).toEqual(expect.arrayContaining(['editar_registro', 'eliminar_registro']));
    expect(await herramientasDe(db, 'admin')).not.toContain('historial_cambios');
    expect(await herramientasDe(db, 'dueno')).toContain('historial_cambios');
  });

  it('editar el precio de compra recalcula el total', async () => {
    const l = await lineaDe('T1');
    const r = await llamar('admin', 'editar_registro', { tabla: 'compra_lineas', id: l.id, cambios: { precio_kg: 1600 } });
    expect(r.error).toBe(false);
    expect(await lineaDe('T1')).toMatchObject({ monto: 480000, total_compra: 485000 });
  });

  it('editar el peso de ingreso también recalcula la compra', async () => {
    const l = await lineaDe('T1');
    await llamar('admin', 'editar_registro', { tabla: 'animales', id: l.animal_id, cambios: { peso_ingreso_kg: 310 } });
    expect(await lineaDe('T1')).toMatchObject({ monto: 465000, total_compra: 470000 });
  });

  it('una columna o tabla fuera de la lista: error y nada cambia', async () => {
    const l = await lineaDe('T1');
    const r = await llamar('admin', 'editar_registro', { tabla: 'compra_lineas', id: l.id, cambios: { total_compra: 1 } });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/total_compra/);
    expect((await llamar('dueno', 'editar_registro', { tabla: 'auditoria', id: l.id, cambios: { accion: 'x' } })).error).toBe(true);
    expect((await llamar('dueno', 'eliminar_registro', { tabla: 'empresas', id: IDS.biv, descripcion: 'registro de prueba' })).error).toBe(true);
    expect(await lineaDe('T1')).toMatchObject({ total_compra: 455000 });
  });

  it('el administrador de BIV no toca un registro de OTRA', async () => {
    const x9 = await sembrarAnimal(db, { arete: 'X9', zona: 'Potrero Uno', empresa: IDS.otra });
    const r = await llamar('admin', 'editar_registro', { tabla: 'animales', id: x9, cambios: { obs: 'mío' } });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No encontré ese registro/);
    expect((await llamar('admin', 'eliminar_registro', { tabla: 'animales', id: x9, descripcion: 'registro de prueba' })).error).toBe(true);
    expect(await contar(`select 1 from animales where id = $1 and obs is null`, [x9])).toBe(1);
  });

  it('eliminar un animal borra sus costos y movimientos', async () => {
    const l = await lineaDe('T1');
    await llamar('admin', 'registrar_gasto', { fecha: '2026-12-01', categoria: 'veterinario', monto: 1000, asignacion: 'animales', aretes: ['T1'] });
    const r = await llamar('admin', 'eliminar_registro', { tabla: 'animales', id: l.animal_id, descripcion: 'T1, novillo' });
    expect(r.error).toBe(false);
    expect(await contar(`select 1 from movimientos where animal_id = $1`, [l.animal_id])).toBe(0);
    expect(await contar(`select 1 from costos_animal where animal_id = $1`, [l.animal_id])).toBe(0);
    expect(await contar(`select 1 from compra_lineas where animal_id = $1`, [l.animal_id])).toBe(0);
  });

  it('eliminar una venta devuelve el animal a la finca', async () => {
    const lote = await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'T1', pesoKg: 400, precioKg: 1600 }] });
    const venta = await uno<{ id: string }>(`select id from ventas where lote_id = $1`, [lote.datos.loteId]);
    expect((await llamar('admin', 'eliminar_registro', { tabla: 'ventas', id: venta.id, descripcion: 'T2, venta en Cañas' })).texto).toMatch(/es del animal T1/);
    const r = await llamar('admin', 'eliminar_registro', { tabla: 'ventas', id: venta.id, descripcion: 'T1, venta en Cañas' });
    expect(r.error).toBe(false);
    const t1 = (await llamar('peon', 'buscar_animales', { texto: 'T1' })).datos.animales;
    expect(t1).toEqual([expect.objectContaining({ arete: 'T1', estado: 'en_finca', zona: 'Bajo 1' })]);
  });

  it('eliminar una defunción devuelve el animal a su zona', async () => {
    await llamar('admin', 'registrar_muerte', { arete: 'T2', fecha: '2026-12-01' });
    const d = await uno<{ id: string }>(`select id from defunciones`);
    await llamar('dueno', 'eliminar_registro', { tabla: 'defunciones', id: d.id, descripcion: 'T2, muerte del 01/12' });
    expect((await llamar('peon', 'buscar_animales', { texto: 'T2' })).datos.animales[0]).toMatchObject({ estado: 'en_finca', zona: 'Bajo 1' });
  });

  it('corregir la fecha de una muerte mueve su salida', async () => {
    await llamar('admin', 'registrar_muerte', { arete: 'T2', fecha: '2026-12-10' });
    const d = await uno<{ id: string }>(`select id from defunciones`);
    const r = await llamar('admin', 'editar_registro', { tabla: 'defunciones', id: d.id, cambios: { fecha: '2026-12-05' } });
    expect(r.error).toBe(false);
    await llamar('admin', 'registrar_gasto', { fecha: '2026-12-08', categoria: 'veterinario', monto: 1000, asignacion: 'zona', zona: 'Bajo 1' });
    const t2 = await uno<{ t: number | null }>(`select sum(c.monto) as t from costos_animal c join animales a on a.id = c.animal_id where a.arete = 'T2'`);
    expect(t2.t ?? 0).toBe(0);
    expect((await llamar('dueno', 'lista_defunciones')).datos.defunciones[0]).toMatchObject({ fecha: '2026-12-05', diasEnFinca: 12 });
    expect((await llamar('dueno', 'buscar_animales', { estado: 'muerto' })).datos.animales[0].diasEnFinca).toBe(12);
  });

  it('corregir la fecha de una muerte a antes de su último movimiento: error', async () => {
    await llamar('admin', 'mover_animales', { aretes: ['T2'], zona: 'Bajo 2', fecha: '2026-12-03' });
    await llamar('admin', 'registrar_muerte', { arete: 'T2', fecha: '2026-12-10' });
    const d = await uno<{ id: string }>(`select id from defunciones`);
    const r = await llamar('admin', 'editar_registro', { tabla: 'defunciones', id: d.id, cambios: { fecha: '2026-12-01' } });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/anterior a su último movimiento/);
  });

  it('corregir la fecha de un lote mueve la salida de sus animales', async () => {
    const lote = await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'T1', pesoKg: 400, precioKg: 1600 }] });
    await llamar('admin', 'editar_registro', { tabla: 'ventas_lotes', id: lote.datos.loteId, cambios: { fecha: '2026-12-12' } });
    const m = await uno<{ fecha: string }>(`select fecha from movimientos where motivo = 'venta'`);
    expect(m.fecha).toBe('2026-12-12');
  });

  it('una salida de la mezcla no se borra suelta', async () => {
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 300, costoUnitario: 3600 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-01', lineas: [{ insumo: 'Paca', cantidadDiaria: 2 }] });
    await sembrarAnimal(db, { arete: 'E1', zona: 'Estabulado', fecha: '2026-11-01' });
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-01' });
    const s = await uno<{ id: string }>(`select id from insumo_movimientos where mezcla_id is not null`);
    const r = await llamar('dueno', 'eliminar_registro', { tabla: 'insumo_movimientos', id: s.id, descripcion: 'registro de prueba' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/anular_mezcla/);
  });

  it('una zona con movimientos no se puede borrar', async () => {
    const z = await uno<{ id: string }>(`select id from zonas where nombre = 'Bajo 1'`);
    const r = await llamar('dueno', 'eliminar_registro', { tabla: 'zonas', id: z.id, descripcion: 'registro de prueba' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/dependen/);
  });

  it('los ids salen de historial_animal y sirven para corregir', async () => {
    const h = (await llamar('admin', 'historial_animal', { arete: 'T1' })).datos;
    expect(h.compra.id).toBeTruthy();
    expect((await llamar('admin', 'editar_registro', { tabla: 'compra_lineas', id: h.compra.id, cambios: { precio_kg: 1600 } })).error).toBe(false);
    expect(await lineaDe('T1')).toMatchObject({ total_compra: 485000 });
    const mov = h.movimientos[0];
    expect(mov.id).toBeTruthy();
    await llamar('admin', 'registrar_pesa', { fecha: '2026-12-08', pesos: [{ arete: 'T1', pesoKg: 315 }] });
    const pesa = (await llamar('peon', 'historial_animal', { arete: 'T1' })).datos.pesas[0];
    expect((await llamar('admin', 'editar_registro', { tabla: 'pesaje_lineas', id: pesa.id, cambios: { peso_kg: 318 } })).error).toBe(false);
    expect((await llamar('peon', 'historial_animal', { arete: 'T1' })).datos.pesas[0].pesoKg).toBe(318);
  });

  it('los ids de gastos, insumos, defunciones, ventas y zonas salen de sus consultas', async () => {
    await llamar('admin', 'registrar_gasto', { fecha: '2026-12-01', categoria: 'combustible', monto: 5000, asignacion: 'general' });
    const gasto = (await llamar('admin', 'resumen_gastos', { desde: '2026-12-01', hasta: HOY })).datos.gastos[0];
    expect(gasto).toMatchObject({ fecha: '2026-12-01', categoria: 'combustible', monto: 5000 });
    expect((await llamar('admin', 'eliminar_registro', { tabla: 'gastos', id: gasto.id, descripcion: 'combustible ₡5.000 del 01/12' })).error).toBe(false);

    await llamar('admin', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 100, costoUnitario: 3600 });
    const ent = (await llamar('admin', 'existencias_insumos', { insumo: 'Paca' })).datos.movimientos[0];
    expect(ent).toMatchObject({ tipo: 'entrada', cantidad: 100, costoUnitario: 3600 });
    expect((await llamar('admin', 'editar_registro', { tabla: 'insumo_compras', id: ent.compraId, cambios: { costo_unitario: 3700 } })).error).toBe(false);
    expect((await llamar('peon', 'existencias_insumos', { insumo: 'Paca' })).datos.movimientos[0]).not.toHaveProperty('costoUnitario');

    await llamar('admin', 'registrar_muerte', { arete: 'T2', fecha: '2026-12-05' });
    expect((await llamar('peon', 'lista_defunciones')).datos.defunciones[0].id).toBeTruthy();
    await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'T1', pesoKg: 400, precioKg: 1600 }] });
    const venta = (await llamar('contador', 'historial_ventas', { agrupar: 'animal' })).datos.ventas[0];
    expect(venta.ventaId).toBeTruthy();
    expect(venta.loteId).toBeTruthy();
    const zona = (await llamar('peon', 'estado_zonas')).datos.zonas.find((z: { zona: string }) => z.zona === 'Bajo 2');
    expect((await llamar('dueno', 'editar_registro', { tabla: 'zonas', id: zona.id, cambios: { hectareas: 4.5 } })).error).toBe(false);
  });

  it('historial_cambios muestra antes, después, quién y por dónde', async () => {
    const l = await lineaDe('T1');
    await llamar('admin', 'editar_registro', { tabla: 'compra_lineas', id: l.id, cambios: { precio_kg: 1600 } });
    const r = await llamar('dueno', 'historial_cambios', { tabla: 'compra_lineas' });
    const cambio = r.datos.cambios.find((c: { accion: string }) => c.accion === 'UPDATE');
    expect(cambio).toMatchObject({ tabla: 'compra_lineas', registroId: l.id, quien: 'administrador', canal: 'prueba' });
    expect(cambio.cambios.precio_kg).toEqual({ antes: 1500, despues: 1600 });
    expect(cambio.cambios.total_compra).toEqual({ antes: 455000, despues: 485000 });
    expect(cambio.cambios).not.toHaveProperty('creado_en');
  });

  it('historial_cambios respeta el límite y la fecha', async () => {
    const r = await llamar('dueno', 'historial_cambios', { limite: 2 });
    expect(r.datos.cambios).toHaveLength(2);
    const nada = await llamar('dueno', 'historial_cambios', { desde: '2999-01-01' });
    expect(nada.datos.cambios).toEqual([]);
  });
});
