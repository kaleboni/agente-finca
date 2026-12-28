import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, moverEnBase, sembrar, sembrarAnimal } from './ayuda/db.js';
import { llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);

async function existencia(insumo: string, u: Usuario = 'dueno', hoy = HOY): Promise<number> {
  const r = await llamar(u, 'existencias_insumos', {}, hoy);
  return r.datos.insumos.find((i: { insumo: string }) => i.insumo === insumo).existencia;
}

async function costosAlimento(arete: string): Promise<number> {
  return db.transaccion(async (tx) => Number((await tx.query<{ t: number | null }>(
    `select sum(c.monto) as t from costos_animal c join animales a on a.id = c.animal_id
      where a.arete = $1 and c.concepto = 'alimento_estabulado'`, [arete])).rows[0].t ?? 0));
}

/** Paca 300 @ 3600 y coquito 1000 kg @ 250 (o sin costo); receta 2 pacas + 50 kg desde el 1 de diciembre;
 *  E1-E4 entran al Estabulado el 1 de diciembre; E5 estuvo ahí y se vendió el 30 de noviembre. */
async function escenario(o: { coquitoSinCosto?: boolean } = {}) {
  await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 300, costoUnitario: 3600 });
  await llamar('dueno', 'registrar_entrada_insumo', {
    insumo: 'Coquito', unidad: 'kg', fecha: '2026-12-01', cantidad: 1000, ...(o.coquitoSinCosto ? {} : { costoUnitario: 250 }) });
  const r = await llamar('dueno', 'cambiar_receta_mixer', {
    vigenteDesde: '2026-12-01', lineas: [{ insumo: 'paca', cantidadDiaria: 2 }, { insumo: 'Coquito', cantidadDiaria: 50 }] });
  expect(r.error).toBe(false);
  for (const arete of ['E1', 'E2', 'E3', 'E4']) {
    const id = await sembrarAnimal(db, { arete, zona: 'Bajo 1', fecha: '2026-11-01' });
    await moverEnBase(db, id, 'Estabulado', '2026-12-01');
  }
  const e5 = await sembrarAnimal(db, { arete: 'E5', zona: 'Estabulado', fecha: '2026-11-01' });
  await moverEnBase(db, e5, null, '2026-11-30');
  await db.transaccion((tx) => tx.query(`update animales set estado = 'vendido' where id = $1`, [e5]));
}

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('insumos y estabulado', () => {
  it('aplica la receta cada día y reparte el costo', async () => {
    await escenario();
    const r = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    expect(r.error).toBe(false);
    expect(r.datos.aplicadas).toEqual([
      { fecha: '2026-12-01', cabezas: 4, costoTotal: 19700, incompleto: false },
      { fecha: '2026-12-02', cabezas: 4, costoTotal: 19700, incompleto: false },
      { fecha: '2026-12-03', cabezas: 4, costoTotal: 19700, incompleto: false }]);
    expect(await existencia('Paca')).toBe(294);
    expect(await existencia('Coquito')).toBe(850);
    expect(await costosAlimento('E1')).toBe(14775);
    expect(await costosAlimento('E5')).toBe(0);
  });

  it('costo_estabulado da el costo por cabeza por día', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-02' });
    const r = await llamar('contador', 'costo_estabulado', { desde: '2026-12-01', hasta: '2026-12-31' });
    expect(r.datos.dias).toEqual([
      { fecha: '2026-12-01', cabezas: 4, costoTotal: 19700, costoPorCabeza: 4925, incompleto: false, sinCosto: [] },
      { fecha: '2026-12-02', cabezas: 4, costoTotal: 19700, costoPorCabeza: 4925, incompleto: false, sinCosto: [] }]);
    expect(r.datos.total).toBe(39400);
    expect(r.datos.promedioPorCabezaDia).toBe(4925);
  });

  it('el costo diario por animal no llena la auditoría', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    const n = await db.transaccion(async (tx) => (await tx.query(`select 1 from auditoria where tabla = 'costos_animal'`)).rows.length);
    expect(n).toBe(0);
  });

  it('correrlo dos veces no duplica', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    const r = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    expect(r.datos.aplicadas).toEqual([]);
    expect(await existencia('Paca')).toBe(294);
  });

  it('días faltantes se aplican al volver', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    const r = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-05' });
    expect(r.datos.aplicadas.map((a: { fecha: string }) => a.fecha)).toEqual(['2026-12-04', '2026-12-05']);
    expect(await existencia('Paca')).toBe(290);
  });

  it('por defecto aplica hasta hoy, y no a fechas futuras', async () => {
    await escenario();
    const r = await llamar('dueno', 'aplicar_recetas_pendientes', {}, '2026-12-02');
    expect(r.datos.aplicadas).toHaveLength(2);
    const futuro = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-10' }, '2026-12-02');
    expect(futuro.error).toBe(true);
  });

  it('sin animales en el estabulado no se gasta nada', async () => {
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 300, costoUnitario: 3600 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-01', lineas: [{ insumo: 'Paca', cantidadDiaria: 2 }] });
    const r = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    expect(r.datos.aplicadas).toEqual([]);
    expect(await existencia('Paca')).toBe(300);
  });

  it('anular un día devuelve el insumo y el costo, y no vuelve a aplicarse', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    const r = await llamar('dueno', 'anular_mezcla', { fecha: '2026-12-02' });
    expect(r.error).toBe(false);
    expect(await existencia('Paca')).toBe(296);
    expect(await costosAlimento('E1')).toBe(9850);
    await llamar('dueno', 'anular_mezcla', { fecha: '2026-12-03' });
    const otra = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    expect(otra.datos.aplicadas).toEqual([]);
    expect(await existencia('Paca')).toBe(298);
  });

  it('anular un día sin mezcla: error claro', async () => {
    const r = await llamar('dueno', 'anular_mezcla', { fecha: '2026-12-02' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No hay mezcla del 02\/12\/2026/);
  });

  it('insumo sin costo: la mezcla se aplica y queda incompleta', async () => {
    await escenario({ coquitoSinCosto: true });
    const r = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-01' });
    expect(r.datos.aplicadas).toEqual([{ fecha: '2026-12-01', cabezas: 4, costoTotal: 7200, incompleto: true }]);
    expect(await existencia('Coquito')).toBe(950);
    const c = await llamar('dueno', 'costo_estabulado', { desde: '2026-12-01', hasta: '2026-12-01' });
    expect(c.datos.dias[0]).toMatchObject({ incompleto: true, sinCosto: ['Coquito'], costoPorCabeza: 1800 });
    expect(c.texto).toMatch(/incompleto/i);
  });

  it('el costo del insumo es el promedio de lo comprado hasta ese día', async () => {
    await escenario();
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', fecha: '2026-12-02', cantidad: 100, costoUnitario: 3900 });
    const r = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-02' });
    // 1 dic: 2 × 3600 + 12 500; 2 dic: 2 × promedio(300 @ 3600, 100 @ 3900) = 2 × 3675 + 12 500
    expect(r.datos.aplicadas.map((a: { costoTotal: number }) => a.costoTotal)).toEqual([19700, 19850]);
  });

  it('una venta con fecha atrasada recalcula las mezclas ya aplicadas', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-05' });
    const r = await llamar('dueno', 'crear_lote_venta', { fecha: '2026-12-03', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'E4', pesoKg: 350, precioKg: 1600 }] });
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/Recalculé el estabulado/);
    expect(await costosAlimento('E4')).toBe(9850);
    expect(await costosAlimento('E1')).toBeCloseTo(9850 + 3 * 6566.67, 2);
    const dias = (await llamar('dueno', 'costo_estabulado', { desde: '2026-12-01', hasta: '2026-12-05' })).datos.dias;
    expect(dias.map((d: { cabezas: number }) => d.cabezas)).toEqual([4, 4, 3, 3, 3]);
    expect(await existencia('Paca')).toBe(290);
  });

  it('un traslado o una muerte con fecha atrasada recalcula las mezclas', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-05' });
    await sembrarAnimal(db, { arete: 'E6', zona: 'Bajo 1', fecha: '2026-11-01' });
    await llamar('admin', 'mover_animales', { aretes: ['E6'], zona: 'Estabulado', fecha: '2026-12-04' });
    expect(await costosAlimento('E6')).toBe(2 * 3940);
    await llamar('admin', 'registrar_muerte', { arete: 'E3', fecha: '2026-12-05' });
    const dias = (await llamar('dueno', 'costo_estabulado', { desde: '2026-12-01', hasta: '2026-12-05' })).datos.dias;
    expect(dias.map((d: { cabezas: number }) => d.cabezas)).toEqual([4, 4, 4, 5, 4]);
  });

  it('cambiar la receta con fecha atrasada rehace las salidas', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-05' });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-04', lineas: [{ insumo: 'Paca', cantidadDiaria: 3 }] });
    expect(await existencia('Paca')).toBe(300 - 3 * 2 - 2 * 3);
    expect(await existencia('Coquito')).toBe(1000 - 3 * 50);
  });

  it('al recalcular se respetan los días anulados', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-05' });
    await llamar('dueno', 'anular_mezcla', { fecha: '2026-12-02' });
    await sembrarAnimal(db, { arete: 'E6', zona: 'Bajo 1', fecha: '2026-11-01' });
    await llamar('admin', 'mover_animales', { aretes: ['E6'], zona: 'Estabulado', fecha: '2026-12-01' });
    expect(await existencia('Paca')).toBe(300 - 2 * 4);
    const dias = (await llamar('dueno', 'costo_estabulado', { desde: '2026-12-01', hasta: '2026-12-05' })).datos.dias;
    expect(dias.map((d: { fecha: string }) => d.fecha)).toEqual(['2026-12-01', '2026-12-03', '2026-12-04', '2026-12-05']);
  });

  it('vender todo el estabulado y deshacer la venta rehace los días', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-05' });
    const lote = await llamar('dueno', 'crear_lote_venta', {
      fecha: '2026-12-03', subasta: 'Cañas', comisionPct: 3.5, animales: ['E1', 'E2', 'E3', 'E4'].map((arete) => ({ arete, pesoKg: 350, precioKg: 1600 })) });
    expect(await existencia('Paca')).toBe(296);
    await llamar('dueno', 'eliminar_registro', { tabla: 'ventas_lotes', id: lote.datos.loteId, descripcion: 'registro de prueba' });
    expect(await existencia('Paca')).toBe(290);
    expect(await costosAlimento('E1')).toBe(5 * 4925);
  });

  it('una factura con fecha atrasada cambia el costo de las mezclas ya aplicadas', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', fecha: '2026-12-02', cantidad: 100, costoUnitario: 3900 });
    const dias = (await llamar('dueno', 'costo_estabulado', { desde: '2026-12-01', hasta: '2026-12-03' })).datos.dias;
    expect(dias.map((d: { costoTotal: number }) => d.costoTotal)).toEqual([19700, 19850, 19850]);
  });

  it('anotar el costo que faltaba completa las mezclas y quita el aviso', async () => {
    await escenario({ coquitoSinCosto: true });
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    expect((await llamar('dueno', 'avisos')).datos.avisos.map((a: { tipo: string }) => a.tipo)).toContain('mezcla_sin_costo');
    const r = await llamar('admin', 'registrar_costo_insumo', { insumo: 'coquito', fecha: '2026-12-01', costoUnitario: 250, numeroFactura: 'F-9' });
    expect(r.error).toBe(false);
    const dias = (await llamar('dueno', 'costo_estabulado', { desde: '2026-12-01', hasta: '2026-12-03' })).datos.dias;
    expect(dias.every((d: { incompleto: boolean; costoPorCabeza: number }) => !d.incompleto && d.costoPorCabeza === 4925)).toBe(true);
    expect((await llamar('dueno', 'avisos')).datos.avisos.map((a: { tipo: string }) => a.tipo)).not.toContain('mezcla_sin_costo');
    expect(await costosAlimento('E1')).toBe(3 * 4925);
  });

  it('anotar un costo donde no hay entrada sin costo: error', async () => {
    await escenario();
    const r = await llamar('admin', 'registrar_costo_insumo', { insumo: 'Paca', fecha: '2026-12-01', costoUnitario: 3700 });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No hay entradas sin costo de Paca el 01\/12\/2026/);
  });

  it('conteo físico ajusta', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    const r = await llamar('admin', 'registrar_conteo_insumo', { insumo: 'Paca', fecha: '2026-12-03', cantidadContada: 290 });
    expect(r.error).toBe(false);
    expect(r.datos).toMatchObject({ ajuste: -4, existencia: 290 });
    expect(await existencia('Paca')).toBe(290);
  });

  it('el peón registra salidas sueltas', async () => {
    await escenario();
    const r = await llamar('admin', 'registrar_salida_insumo', { insumo: 'Paca', fecha: '2026-12-05', cantidad: 10, zona: 'Bajo 1' });
    expect(r.error).toBe(false);
    expect(await existencia('Paca')).toBe(290);
  });

  it('el peón ve existencias pero no costos', async () => {
    await escenario();
    const peon = await llamar('peon', 'existencias_insumos');
    expect(peon.datos.insumos[0]).not.toHaveProperty('costoPromedio');
    expect(peon.texto).not.toMatch(/₡/);
    const dueno = await llamar('dueno', 'existencias_insumos');
    expect(dueno.datos.insumos.find((i: { insumo: string }) => i.insumo === 'Paca')).toMatchObject({ costoPromedio: 3600, unidad: 'paca' });
  });

  it('existencias da consumo diario y días que alcanza', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-14' });
    const paca = (await llamar('peon', 'existencias_insumos', {}, '2026-12-14')).datos.insumos.find((i: { insumo: string }) => i.insumo === 'Paca');
    expect(paca).toMatchObject({ existencia: 272, consumoDiario: 2, diasQueAlcanza: 136 });
  });

  it('entrada en kilos que vino en sacos: la cuenta va en kilos y los sacos quedan anotados', async () => {
    const r = await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Maíz molido', unidad: 'kg', fecha: '2026-12-01', cantidad: 138, sacos: 3, costoUnitario: 195.65 });
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/138 kg de Maíz molido \(3 sacos de 46 kg\)/);
    expect(r.texto).toMatch(/por kilo \(₡9\D?000 por saco\)/);
    expect(await existencia('Maíz molido')).toBe(138);
    const m = (await llamar('dueno', 'existencias_insumos', { insumo: 'Maíz molido' })).datos.movimientos[0];
    expect(m).toMatchObject({ cantidad: 138, costoUnitario: 195.65, nota: '3 sacos de 46 kg' });
  });

  it('sacos en un insumo que no va en kilos: error y no se guarda nada', async () => {
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Concentrado', unidad: 'saco', fecha: '2026-12-01', cantidad: 10 });
    const r = await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Concentrado', fecha: '2026-12-02', cantidad: 138, sacos: 3 });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/se lleva por saco/);
    expect(await existencia('Concentrado')).toBe(10);
  });

  it('si la unidad no es la del insumo: error (la tarjeta habría dicho otra cosa)', async () => {
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 10 });
    const r = await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'kg', fecha: '2026-12-02', cantidad: 500 });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/se lleva por paca/);
    expect(await existencia('Paca')).toBe(10);
  });

  it('un insumo nuevo sin unidad: error', async () => {
    const r = await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Miel', fecha: '2026-12-01', cantidad: 10 });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/unidad/);
  });

  it('una receta con un insumo que no existe: error', async () => {
    const r = await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-01', lineas: [{ insumo: 'Miel', cantidadDiaria: 5 }] });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No encontré el insumo Miel/);
  });
});

describe('receta_mixer: lo que come cada animal del estabulado (pregunta del hermano, 17-dic-2026)', () => {
  it('la receta vigente, las cabezas de hoy y cuánto le toca a cada animal por día', async () => {
    await escenario();
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
    const r = await llamar('admin', 'receta_mixer');
    expect(r.error).toBe(false);
    expect(r.datos.vigenteDesde).toBe('2026-12-01');
    expect(r.datos.cabezas).toBe(4);
    expect(r.datos.lineas).toEqual([
      { insumo: 'Coquito', unidad: 'kg', cantidadDiaria: 50, porCabeza: 12.5 },
      { insumo: 'Paca', unidad: 'paca', cantidadDiaria: 2, porCabeza: 0.5 },
    ]);
    expect(r.datos.kgPorCabeza).toBe(12.5);
    expect(r.datos.ultimaMezcla).toBe('2026-12-03');
    expect(r.texto).toMatch(/12,5 kg/);
    expect(r.texto).toMatch(/paca/i);
  });

  it('sin receta lo dice claro (no inventa)', async () => {
    const r = await llamar('admin', 'receta_mixer');
    expect(r.error).toBe(false);
    expect(r.datos.vigenteDesde).toBeNull();
    expect(r.texto).toMatch(/no tiene receta/i);
  });

  it('el peón la puede ver (no trae plata)', async () => {
    await escenario();
    const r = await llamar('peon', 'receta_mixer');
    expect(r.error).toBe(false);
    expect(JSON.stringify(r.datos)).not.toMatch(/costo/i);
  });
});
