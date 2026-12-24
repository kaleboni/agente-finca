import { beforeEach, describe, expect, it } from 'vitest';
import { migrarBiv, type RespaldoGbiv } from '../src/migracion/biv.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const animal = (r: { datos: any }, arete: string) => r.datos.animales.find((a: { arete: string }) => a.arete === arete);

/**
 * Como si el animal se hubiera guardado ese día (a mediodía en Costa Rica). La base pone la hora de verdad y no deja
 * cambiarla (sellar()), así que la prueba apaga los disparadores solo en esta transacción.
 */
const guardadoEl = (arete: string, dia: string) => db.transaccion(async (tx) => {
  await tx.query(`set local session_replication_role = replica`);
  await tx.query(`update animales set creado_en = $3::timestamptz where empresa_id = $1 and arete = $2`, [IDS.biv, arete, `${dia}T12:00:00-06:00`]);
});
/** Filas de la tabla por animal en el texto (sin el encabezado ni la raya). */
const filasTabla = (texto: string) => texto.split('\n').filter((l) => l.startsWith('| ')).length - 2;

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

/**
 * T1 y T2 todo noviembre en el estabulado; T3 en potrero. El mixer lleva 20 kg de coquito (₡200/kg) y 2 pacas (₡3.600)
 * por día para las 2 cabezas: a cada una 10 kg de coquito y 1 paca al día, ₡5.600 al día. Un gasto veterinario de ₡999
 * se reparte entre los tres. Se venden el 1 de diciembre (30 días).
 */
async function loteDeNoviembre(): Promise<string> {
  await sembrarAnimal(db, { arete: 'T1', zona: 'Estabulado', pesoKg: 300, precioKg: 1000 });
  await sembrarAnimal(db, { arete: 'T2', zona: 'Estabulado', pesoKg: 300, precioKg: 1000 });
  await sembrarAnimal(db, { arete: 'T3', zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
  await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-11-01', cantidad: 2000, costoUnitario: 200 });
  await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-11-01', cantidad: 300, costoUnitario: 3600 });
  await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-11-01', lineas: [{ insumo: 'Coquito', cantidadDiaria: 20 }, { insumo: 'Paca', cantidadDiaria: 2 }] });
  await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-11-30' });
  await llamar('admin', 'registrar_gasto', { fecha: '2026-11-10', categoria: 'veterinario', monto: 999, asignacion: 'animales', aretes: ['T1', 'T2', 'T3'] });
  const lote = await llamar('admin', 'crear_lote_venta', {
    fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 3.5, nLiquidacion: 'L-1',
    animales: [{ arete: 'T1', pesoKg: 360, precioKg: 1100 }, { arete: 'T2', pesoKg: 330, precioKg: 1100 }, { arete: 'T3', pesoKg: 320, precioKg: 1100 }],
  });
  expect(lote.error).toBe(false);
  return lote.datos.loteId;
}

describe('cierre_lote: permisos', () => {
  it('lo tienen dueño, administrador y contador; el peón no', async () => {
    for (const u of ['dueno', 'admin', 'contador'] as const) expect(await herramientasDe(db, u)).toContain('cierre_lote');
    expect(await herramientasDe(db, 'peon')).not.toContain('cierre_lote');
    const r = await llamar('peon', 'cierre_lote');
    expect(r.error).toBe(true);
    expect(r.texto).not.toMatch(/₡/);
  });
});

describe('cierre_lote', () => {
  it('sin lotes lo dice', async () => {
    const r = await llamar('contador', 'cierre_lote');
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/todavía no tiene lotes de venta/);
  });

  it('por animal y del lote, estimado mientras no se liquida', async () => {
    const loteId = await loteDeNoviembre();
    const r = await llamar('contador', 'cierre_lote');
    expect(r.error).toBe(false);
    expect(r.datos).toMatchObject({ loteId, estado: 'en_subasta', estimado: true, comparacion: null });
    expect(r.texto).toMatch(/no está liquidado/);
    expect(r.texto).toMatch(/ganancia .*\(estimada\)/);

    // T1: 60 kg en 30 días; ₡168.000 de alimento + ₡333 de gasto; 300 kg de coquito → conversión 5.
    expect(animal(r, 'T1')).toMatchObject({
      dias: 30, pesoIngresoKg: 300, pesoVentaKg: 360, kgGanados: 60, kgPorDia: 2, compra: 300_000,
      alimento: 168_000, otrosCostos: 333, costosFinca: 168_333, costoKgGanado: 2805.55, alimentoKg: 300, conversion: 5, diasEstabulado: 30,
    });
    expect(animal(r, 'T1').alimentoOtras).toEqual([{ insumo: 'Paca', unidad: 'paca', cantidad: 30 }]);
    expect(animal(r, 'T2')).toMatchObject({ kgGanados: 30, conversion: 10 });
    // T3 nunca estuvo en el estabulado: sin alimento ni conversión, solo su parte del gasto.
    expect(animal(r, 'T3')).toMatchObject({ kgGanados: 20, alimento: 0, otrosCostos: 333, alimentoKg: null, conversion: null });

    expect(r.datos.totales).toMatchObject({
      cabezas: 3, kgGanados: 110, conConversion: 2, alimentoKg: 600, conversion: 6.67, // 600 kg ÷ 90 kg de T1 y T2
      alimento: 336_000, otrosCostos: 999, costosFinca: 336_999, costoKgGanado: 3063.63,
    });
    expect(r.texto).toMatch(/T3: no estuvo en el estabulado/);
    expect(r.texto).toMatch(/60 pacas de Paca/);
  });

  it('la ganancia es la misma de la liquidación y del historial de ventas', async () => {
    await loteDeNoviembre();
    const r = await llamar('dueno', 'cierre_lote', { lote: 'L-1' });
    const h = await llamar('dueno', 'historial_ventas', { agrupar: 'animal' });
    for (const v of h.datos.ventas as { arete: string; ganancia: number; monto: number }[]) {
      expect(animal(r, v.arete)).toMatchObject({ ganancia: v.ganancia, ingreso: v.monto });
    }
    const lotes = await llamar('dueno', 'historial_ventas');
    expect(r.datos.totales.ganancia).toBe(lotes.datos.lotes[0].neto);
    expect(r.datos.totales.ingreso).toBe(lotes.datos.lotes[0].monto);
  });

  it('al liquidar deja de ser estimado y toma los kilos reales', async () => {
    await loteDeNoviembre();
    await llamar('admin', 'registrar_liquidacion_venta', { lote: 'L-1', animales: [{ arete: 'T2', pesoKg: 340 }] });
    const r = await llamar('admin', 'cierre_lote', { lote: 'L-1' });
    expect(r.datos).toMatchObject({ estado: 'liquidado', estimado: false });
    expect(r.texto).not.toMatch(/estimad/);
    expect(animal(r, 'T2')).toMatchObject({ pesoVentaKg: 340, kgGanados: 40, conversion: 7.5 });
  });

  it('compara con el lote liquidado anterior y elige por subasta o fecha', async () => {
    await loteDeNoviembre();
    await llamar('admin', 'registrar_liquidacion_venta', { lote: 'L-1' });
    await sembrarAnimal(db, { arete: 'T4', zona: 'Bajo 1', pesoKg: 280, precioKg: 1000, fecha: '2026-11-15' });
    await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-15', subasta: 'Upala', comisionPct: 3.5, animales: [{ arete: 'T4', pesoKg: 300, precioKg: 1200 }] });

    const ultimo = await llamar('contador', 'cierre_lote');
    expect(ultimo.datos).toMatchObject({ subasta: 'Upala', fecha: '2026-12-15' });
    expect(ultimo.datos.comparacion.lotes).toHaveLength(1);
    expect(ultimo.datos.comparacion.promedio).toMatchObject({ lotes: 1, conversion: 6.67 });
    expect(ultimo.texto).toMatch(/Contra el lote liquidado anterior: .*conversión — \(antes 6,67\)/);
    // T4 tiene compra pero nunca estuvo en el estabulado.
    expect(animal(ultimo, 'T4')).toMatchObject({ dias: 30, kgGanados: 20, conversion: null });

    expect((await llamar('contador', 'cierre_lote', { subasta: 'cañas' })).datos.nLiquidacion).toBe('L-1');
    expect((await llamar('contador', 'cierre_lote', { fecha: '2026-12-01' })).datos.nLiquidacion).toBe('L-1');
    const nada = await llamar('contador', 'cierre_lote', { fecha: '2026-12-02' });
    expect(nada.error).toBe(true);
    expect(nada.texto).toMatch(/No hay un lote del 02\/12\/2026/);
    expect((await llamar('contador', 'cierre_lote', { lote: 'NO-EXISTE' })).error).toBe(true);
  });

  it('dice qué falta: días fuera del estabulado, sin compra y mixer sin costo', async () => {
    // T5 pasa 10 días en potrero y 20 en el estabulado; T6 no tiene línea de compra; el coquito no tiene costo.
    const t5 = await sembrarAnimal(db, { arete: 'T5', zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
    await sembrarAnimal(db, { arete: 'T6', zona: 'Estabulado', pesoKg: 300 });
    await guardadoEl('T6', '2026-11-01'); // sin compra: como cargado con cargar_inventario el día que entró
    await llamar('admin', 'mover_animales', { aretes: ['T5'], zona: 'Estabulado', fecha: '2026-11-11' });
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-11-01', cantidad: 2000 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-11-01', lineas: [{ insumo: 'Coquito', cantidadDiaria: 20 }] });
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-11-30' });
    await llamar('admin', 'crear_lote_venta', {
      fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'T5', pesoKg: 350, precioKg: 1100 }, { arete: 'T6', pesoKg: 350, precioKg: 1100 }],
    });
    expect(t5).toBeTruthy();
    const r = await llamar('dueno', 'cierre_lote');
    // T6: 10 días solo (20 kg al día) y 20 con T5 (10 kg al día) → 400 kg; T5: 20 días a 10 kg → 200 kg.
    expect(animal(r, 'T5')).toMatchObject({ diasEstabulado: 20, alimentoKg: 200, conversion: null });
    expect(animal(r, 'T6')).toMatchObject({ diasEstabulado: 30, alimentoKg: 400, conversion: 8, sinCompra: true });
    expect(r.datos.alimentoSinCosto).toEqual(['Coquito']);
    expect(r.texto).toMatch(/T5: pasó 10 días fuera del estabulado/);
    expect(r.texto).toMatch(/Sin costo de compra anotado: T6/);
    expect(r.texto).toMatch(/Coquito no tenía costo/);
  });

  it('el lote sin subasta dice «(sin subasta)»', async () => {
    await sembrarAnimal(db, { arete: 'S1', zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
    await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 0, animales: [{ arete: 'S1', pesoKg: 320, precioKg: 1000 }] });
    await db.transaccion((tx) => tx.query(`update ventas_lotes set subasta = null where empresa_id = $1`, [IDS.biv]));
    const r = await llamar('dueno', 'cierre_lote');
    expect(r.texto).toMatch(/^Cierre del lote del 01\/12\/2026 \(sin subasta\): 1 animal/);
    expect(r.texto).not.toMatch(/en sin subasta/);
  });
});

describe('cierre_lote: animales cargados con cargar_inventario', () => {
  it('con fecha de ingreso vieja: cuenta desde el día que se cargaron, con el peso de ese día', async () => {
    // C1 entró el 1 de agosto y se carga el 1 de noviembre con 400 kg; el mixer de agosto a noviembre se le reparte igual.
    // C2 se carga hoy (después de la venta): no hay un peso de antes.
    const carga = await llamar('admin', 'cargar_inventario', {
      zona: 'Estabulado', fechaIngreso: '2026-08-01',
      animales: [{ arete: 'C1', tipo: 'Novillo', pesoKg: 400 }, { arete: 'C2', tipo: 'Novillo', pesoKg: 380 }],
    });
    expect(carga.error).toBe(false);
    await guardadoEl('C1', '2026-11-01');
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-08-01', cantidad: 5000, costoUnitario: 200 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-08-01', lineas: [{ insumo: 'Coquito', cantidadDiaria: 20 }] });
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-11-30' });
    const lote = await llamar('admin', 'crear_lote_venta', {
      fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 3.5,
      animales: [{ arete: 'C1', pesoKg: 433, precioKg: 1100 }, { arete: 'C2', pesoKg: 420, precioKg: 1100 }],
    });
    expect(lote.error).toBe(false);

    const r = await llamar('admin', 'cierre_lote');
    // C1: 33 kg en 30 días (no 33 en 122 = 0,27); 10 kg de coquito al día (₡2.000) desde el 1 de noviembre.
    expect(animal(r, 'C1')).toMatchObject({
      dias: 122, desde: '2026-11-01', diasMedidos: 30, origenPeso: 'carga', pesoIngresoKg: 400, kgGanados: 33, kgPorDia: 1.1,
      alimento: 244_000, costosFinca: 244_000, costosDesde: 60_000, costoKgGanado: 1818.18, alimentoKg: 300, conversion: 9.09,
    });
    expect(animal(r, 'C2')).toMatchObject({ pesoIngresoKg: null, kgGanados: null, costoKgGanado: null, conversion: null });
    // Los totales solo con C1; la ganancia, con los dos.
    expect(r.datos.totales).toMatchObject({ conPesos: 1, kgGanados: 33, kgPorDia: 1.1, costoKgGanado: 1818.18, conversion: 9.09 });
    expect(r.datos.totales.ganancia).toBe(animal(r, 'C1').ganancia + animal(r, 'C2').ganancia);
    expect(r.texto).toMatch(/Cargados con cargar_inventario después de entrar a la finca: C1 \(desde el 01\/11\/2026\)/);
    expect(r.texto).toMatch(/No se mide cuánto ganaron C2: se cargó con cargar_inventario el día de la venta o después/);
    expect(r.texto).not.toMatch(/Sin peso de entrada/);
    expect(r.texto).toMatch(/Cada kilo ganado costó ₡1\s818 \(estimado\) \(₡60\s000 ÷ 33,0 kg: los costos de los que tienen los dos pesos/);
  });
});

describe('cierre_lote: animales de la app vieja', () => {
  it('peso de entrada de la compra (monto ÷ ₡/kg) o desde la última pesa; un lote viejo sin subasta', async () => {
    // M1: la ficha trae 380 kg (su último peso) pero se compró a 300 kg (₡300.000 ÷ ₡1.000). M2: la ficha y la compra dicen 350 kg
    // y su última pesa, el 15 de noviembre, también: se cuenta desde esa pesa. V1 se vendió en la app vieja, sin subasta.
    const respaldo: RespaldoGbiv = {
      animales: [
        { id: 'm1', fecha: '2026-10-01', arete: 'M1', tipo: 'Toro', peso: 380, precioKg: 1000, flete: 5000, totalCompra: 305_000 },
        { id: 'm2', fecha: '2026-10-01', arete: 'M2', tipo: 'Toro', peso: 350, precioKg: 1000, totalCompra: 350_000 },
      ],
      ventas: [{
        id: 'v1', loteId: 'l0', animalId: 'v1', fechaVenta: '2026-10-15', arete: 'V1', tipo: 'Toro', fechaCompra: '2026-09-15',
        pesoCompra: 300, pesoVenta: 330, precioKgCompra: 1000, precioKg: 1100, montoVenta: 363_000, totalCompra: 300_000,
        comision: 0, adelanto: 0, ganNeta: 63_000,
      }],
      gastos: [], defunciones: [],
      pesajes: [{ id: 'p1', animalId: 'm2', fecha: '2026-11-15', peso: 350 }, { id: 'p2', animalId: 'm1', fecha: '2026-11-15', peso: 380 }],
      ubicaciones: [{ zoneId: 'bajo1', animals: ['m1', 'm2'] }],
    };
    await db.transaccion((tx) => migrarBiv(tx, IDS.biv, respaldo));

    const viejo = await llamar('contador', 'cierre_lote');
    expect(viejo.texto).toMatch(/^Cierre del lote del 15\/10\/2026 \(sin subasta\): 1 animal, liquidado/);
    expect(animal(viejo, 'V1')).toMatchObject({ origenPeso: 'ingreso', pesoIngresoKg: 300, kgGanados: 30, dias: 30 });

    await llamar('admin', 'crear_lote_venta', {
      fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'M1', pesoKg: 390, precioKg: 1100 }, { arete: 'M2', pesoKg: 365, precioKg: 1100 }],
    });
    const r = await llamar('contador', 'cierre_lote');
    expect(animal(r, 'M1')).toMatchObject({ origenPeso: 'app_vieja', desde: '2026-10-01', pesoIngresoKg: 300, kgGanados: 90, kgPorDia: 1.48 }); // 90 ÷ 61
    expect(animal(r, 'M2')).toMatchObject({ origenPeso: 'pesa', desde: '2026-11-15', diasMedidos: 16, pesoIngresoKg: 350, kgGanados: 15, kgPorDia: 0.94, dias: 61 });
    expect(r.texto).toMatch(/Migrados de la app vieja: M1 \(300,0 kg\)\. El peso de entrada sale de su compra/);
    expect(r.texto).toMatch(/igual a su última pesa: M2 \(desde el 15\/11\/2026\)/);
    expect(r.datos.comparacion.lotes).toHaveLength(1);
  });
});

describe('cierre_lote: casos de la revisión', () => {
  it('dos zonas de estabulado: pasar de una a otra sigue siendo estabulado', async () => {
    await db.transaccion((tx) => tx.query(`insert into zonas (empresa_id, nombre, tipo) values ($1, 'Estabulado 2', 'estabulado')`, [IDS.biv]));
    await sembrarAnimal(db, { arete: 'E1', zona: 'Estabulado', pesoKg: 300, precioKg: 1000 });
    await sembrarAnimal(db, { arete: 'E2', zona: 'Estabulado 2', pesoKg: 300, precioKg: 1000 });
    await llamar('admin', 'mover_animales', { aretes: ['E1'], zona: 'Estabulado 2', fecha: '2026-11-16' });
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-11-01', cantidad: 2000, costoUnitario: 200 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-11-01', lineas: [{ insumo: 'Coquito', cantidadDiaria: 20 }] });
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-11-30' });
    await llamar('admin', 'crear_lote_venta', {
      fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: 'E1', pesoKg: 360, precioKg: 1100 }, { arete: 'E2', pesoKg: 340, precioKg: 1100 }],
    });
    const r = await llamar('dueno', 'cierre_lote');
    // La mezcla es una por día para todo el estabulado (las dos zonas): 20 kg ÷ 2 cabezas.
    expect(animal(r, 'E1')).toMatchObject({ diasEstabulado: 30, alimentoKg: 300, conversion: 5, alimento: 60_000 });
    expect(animal(r, 'E2')).toMatchObject({ diasEstabulado: 30, alimentoKg: 300, conversion: 7.5 });
    expect(r.datos.totales).toMatchObject({ conConversion: 2, conversion: 6 });
  });

  it('dos lotes el mismo día: sin decir cuál toma el último y avisa; con la fecha pregunta', async () => {
    await sembrarAnimal(db, { arete: 'D1', zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
    await sembrarAnimal(db, { arete: 'D2', zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
    await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 3.5, nLiquidacion: 'C-1', animales: [{ arete: 'D1', pesoKg: 330, precioKg: 1100 }] });
    await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-01', subasta: 'Upala', comisionPct: 3.5, animales: [{ arete: 'D2', pesoKg: 330, precioKg: 1100 }] });

    const ultimo = await llamar('admin', 'cierre_lote');
    expect(ultimo.datos.subasta).toBe('Upala');
    expect(ultimo.texto).toMatch(/Ese mismo día hay otro lote: 01\/12\/2026 en Cañas, n\.º C-1\. Este es el último que se anotó/);
    expect(ultimo.datos.otrosLotesDelDia).toHaveLength(1);

    const pregunta = await llamar('admin', 'cierre_lote', { fecha: '2026-12-01' });
    expect(pregunta.error).toBe(true);
    expect(pregunta.texto).toMatch(/Ese día hay 2 lotes: 01\/12\/2026 en Cañas, n\.º C-1; 01\/12\/2026 en Upala\. Diga la subasta o el número de liquidación/);
    expect((await llamar('admin', 'cierre_lote', { fecha: '2026-12-01', subasta: 'cañas' })).datos.nLiquidacion).toBe('C-1');
    // Con la subasta o el número de liquidación ya no avisa de los otros.
    expect((await llamar('admin', 'cierre_lote', { lote: 'C-1' })).texto).not.toMatch(/Ese mismo día/);

    // Si se llaman igual, da el id para elegir.
    await db.transaccion((tx) => tx.query(`update ventas_lotes set subasta = 'Cañas', n_liquidacion = null where empresa_id = $1`, [IDS.biv]));
    const iguales = await llamar('admin', 'cierre_lote', { fecha: '2026-12-01' });
    expect(iguales.texto).toMatch(/\(id [0-9a-f-]{36}\).*\(id [0-9a-f-]{36}\)\. Diga cuál \(con el id del lote\)/);
  });

  it('con más de 5 lotes liquidados antes compara solo con los últimos 5', async () => {
    for (let i = 1; i <= 7; i++) {
      await sembrarAnimal(db, { arete: `K${i}`, zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
      const dia = `2026-11-${String(10 + i).padStart(2, '0')}`;
      // Cada lote gana más por día que el anterior: 10, 20… kg.
      await llamar('admin', 'crear_lote_venta', { fecha: dia, subasta: 'Cañas', comisionPct: 0, nLiquidacion: `K-${i}`, animales: [{ arete: `K${i}`, pesoKg: 300 + 10 * i, precioKg: 1000 }] });
      if (i < 7) await llamar('admin', 'registrar_liquidacion_venta', { lote: `K-${i}` });
    }
    const r = await llamar('contador', 'cierre_lote');
    expect(r.datos.nLiquidacion).toBe('K-7');
    expect(r.datos.comparacion.lotes.map((x: { fecha: string }) => x.fecha)).toEqual(['2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16']);
    expect(r.datos.comparacion.promedio.lotes).toBe(5);
    expect(r.texto).toMatch(/Contra el promedio de los 5 lotes liquidados anteriores/);
    expect(r.texto).toMatch(/Lo de este lote es estimado\./);
  });

  it('un lote grande: la tabla trae 15 animales y los totales son de todos; detalle o aretes para los demás', async () => {
    const animales = [];
    for (let i = 1; i <= 60; i++) {
      const arete = `G${String(i).padStart(2, '0')}`;
      await sembrarAnimal(db, { arete, zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
      animales.push({ arete, pesoKg: 330, precioKg: 1100 });
    }
    expect((await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-01', subasta: 'Cañas', comisionPct: 3.5, adelanto: 6000, animales })).error).toBe(false);

    const r = await llamar('dueno', 'cierre_lote');
    expect(filasTabla(r.texto)).toBe(15);
    expect(r.datos.animales).toHaveLength(15);
    expect(r.datos).toMatchObject({ animalesEnLote: 60 });
    expect(r.datos.totales).toMatchObject({ cabezas: 60, conPesos: 60, kgGanados: 1800, kgPorDia: 1 });
    expect(r.texto).toMatch(/La tabla trae 15 de los 60 animales; los totales de arriba son de los 60/);
    expect(r.texto).toMatch(/la comisión y el adelanto van en partes iguales por cabeza/);
    expect(r.texto.length).toBeLessThan(6000);

    const todo = await llamar('dueno', 'cierre_lote', { detalle: true });
    expect(filasTabla(todo.texto)).toBe(60);
    expect(todo.texto).not.toMatch(/La tabla trae/);

    const algunos = await llamar('dueno', 'cierre_lote', { aretes: ['g59', 'G60', 'NO-ESTA'] });
    expect(algunos.datos.animales.map((a: { arete: string }) => a.arete)).toEqual(['G59', 'G60']);
    expect(algunos.texto).toMatch(/No están en este lote: NO-ESTA\./);
    expect(algunos.datos.totales.cabezas).toBe(60);
  });

  it('sin liquidar marca como estimados los kilos, el costo por kilo y la conversión', async () => {
    await loteDeNoviembre();
    const r = await llamar('dueno', 'cierre_lote');
    expect(r.texto).toMatch(/Los kilos de venta, los kilos ganados, el costo por kilo, la conversión, el ingreso y la ganancia salen de los kilos/);
    expect(r.texto).toMatch(/ganaron 110,0 kg \(1,22 kg por cabeza por día\) \(estimado\)/);
    expect(r.texto).toMatch(/Cada kilo ganado costó ₡[\d\s]+ \(estimado\)\./);
    expect(r.texto).toMatch(/conversión 6,67 kg de alimento por kilo ganado \(estimado\)/);
  });
});
