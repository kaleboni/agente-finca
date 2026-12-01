import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, moverEnBase, sembrar, sembrarAnimal } from './ayuda/db.js';
import { llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

/** T1 y T2 comprados en Cañas; T1 pesado; precio de Toro fijado; un gasto general y uno de T1. */
async function finca() {
  await llamar('dueno', 'registrar_compra', {
    fecha: '2026-11-23', subasta: 'Cañas', zona: 'Bajo 1',
    animales: [{ arete: 'T1', tipo: 'Toro', pesoKg: 300, precioKg: 1500, flete: 5000 }, { arete: 'T2', tipo: 'Toro', pesoKg: 320, precioKg: 1500 }],
  });
  await llamar('admin', 'registrar_pesa', { fecha: '2026-12-08', pesos: [{ arete: 'T1', pesoKg: 330 }] });
  await llamar('dueno', 'fijar_precio_mercado', { alcance: 'tipo', tipo: 'Toro', precioKg: 1600, fecha: '2026-12-10' });
  await llamar('dueno', 'registrar_gasto', { fecha: '2026-12-05', categoria: 'combustible', monto: 20000, asignacion: 'general' });
  await llamar('dueno', 'registrar_gasto', { fecha: '2026-12-06', categoria: 'veterinario', monto: 10000, asignacion: 'animales', aretes: ['T1'] });
}

describe('resumen de la finca', () => {
  it('resumen_finca: el dueño ve dinero, el peón no', async () => {
    await finca();
    const d = (await llamar('dueno', 'resumen_finca')).datos;
    const p = (await llamar('peon', 'resumen_finca')).datos;
    expect(d).toMatchObject({
      enFinca: 2, kgTotal: 650, porZona: [{ zona: 'Bajo 1', cabezas: 2, kg: 650 }],
      inversionTotal: 935000, inversionPromedio: 467500, valorMercado: 1040000, conPrecioActualizado: 2,
      gananciaEstimada: 95000, gastosMes: 30000, gastosAcumulados: 30000, gananciaMes: 0, defunciones: 0, perdidaDefunciones: 0,
    });
    expect(p).not.toHaveProperty('inversionTotal');
    expect(p.enFinca).toBe(d.enFinca);
    expect(p.kgTotal).toBe(650);
    expect((await llamar('peon', 'resumen_finca')).texto).not.toMatch(/₡/);
  });

  it('las compras de insumos se ven junto a los gastos', async () => {
    await finca();
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-02', cantidad: 10, costoUnitario: 3600 });
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', fecha: '2026-11-02', cantidad: 5, costoUnitario: 3500 });
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-12-03', cantidad: 100 });
    const d = (await llamar('dueno', 'resumen_finca')).datos;
    expect(d).toMatchObject({ gastosMes: 30000, comprasInsumosMes: 36000, comprasInsumosAcumuladas: 53500 });
    const g = (await llamar('contador', 'resumen_gastos', { desde: '2026-12-01', hasta: HOY })).datos;
    expect(g.comprasInsumos).toEqual({ total: 36000, porInsumo: [{ insumo: 'Paca', monto: 36000 }], sinCosto: ['Coquito'] });
    expect((await llamar('peon', 'resumen_finca')).datos).not.toHaveProperty('comprasInsumosMes');
  });

  it('resumen_finca: ganancia del mes y defunciones', async () => {
    await finca();
    await llamar('dueno', 'crear_lote_venta', { fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 0, animales: [{ arete: 'T2', pesoKg: 400, precioKg: 1500 }] });
    await llamar('admin', 'registrar_muerte', { arete: 'T1', fecha: '2026-12-18' });
    const d = (await llamar('dueno', 'resumen_finca')).datos;
    expect(d).toMatchObject({ enFinca: 0, gananciaMes: 600000 - 480000, defunciones: 1, perdidaDefunciones: 455000 + 10000 });
  });
});

describe('avisos', () => {
  it('el dueño ve avisos de dinero; el peón no', async () => {
    await sembrarAnimal(db, { arete: 'V1', zona: 'Bajo 1', fecha: '2026-08-01', precioKg: 1500 });
    await llamar('dueno', 'fijar_precio_mercado', { alcance: 'global', precioKg: 1000, fecha: '2026-12-10' });
    await sembrarAnimal(db, { arete: 'S1', zona: null });
    const tipos = async (u: Usuario) => (await llamar(u, 'avisos')).datos.avisos.map((a: { tipo: string }) => a.tipo).sort();
    expect(await tipos('dueno')).toEqual(['en_perdida', 'mas_90_dias', 'sin_pesar', 'sin_ubicacion']);
    expect(await tipos('peon')).toEqual(['mas_90_dias', 'sin_pesar', 'sin_ubicacion']);
  });

  it('potrero listo para entrar', async () => {
    const a = await sembrarAnimal(db, { arete: 'A1', zona: 'Panamá Afuera', fecha: '2026-10-01' });
    await moverEnBase(db, a, 'Bajo 1', '2026-11-05');
    const avisos = (await llamar('peon', 'avisos')).datos.avisos;
    expect(avisos.find((x: { tipo: string }) => x.tipo === 'zona_lista').texto).toBe('Panamá Afuera ya cumplió 45 días de descanso: está lista para entrar.');
  });

  it('insumo por acabarse', async () => {
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 20, costoUnitario: 3600 });
    for (let d = 7; d <= 20; d++) {
      await llamar('admin', 'registrar_salida_insumo', { insumo: 'Paca', fecha: `2026-12-${String(d).padStart(2, '0')}`, cantidad: 1 });
    }
    const avisos = (await llamar('peon', 'avisos')).datos.avisos;
    expect(avisos.map((x: { tipo: string }) => x.tipo)).toContain('insumo_bajo');
  });

  it('mezcla sin costo avisa al dueño y no al peón', async () => {
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-12-01', cantidad: 1000 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-15', lineas: [{ insumo: 'Coquito', cantidadDiaria: 50 }] });
    await sembrarAnimal(db, { arete: 'E1', zona: 'Estabulado', fecha: '2026-12-01' });
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-15' });
    const dueno = (await llamar('dueno', 'avisos')).datos.avisos;
    expect(dueno.find((x: { tipo: string }) => x.tipo === 'mezcla_sin_costo')).toMatchObject({ refId: '2026-12-15' });
    const peon = (await llamar('peon', 'avisos')).datos.avisos;
    expect(peon.map((x: { tipo: string }) => x.tipo)).not.toContain('mezcla_sin_costo');
    const meses = (await llamar('dueno', 'avisos', {}, '2027-02-20')).datos.avisos;
    expect(meses.map((x: { tipo: string }) => x.tipo)).toContain('mezcla_sin_costo');
  });
});

describe('defunciones', () => {
  it('lista_defunciones: la pérdida solo para quien ve dinero', async () => {
    await finca();
    await llamar('admin', 'registrar_muerte', { arete: 'T1', fecha: '2026-12-18', lugar: 'Bajo 1', motivo: 'rayo' });
    const peon = (await llamar('peon', 'lista_defunciones')).datos.defunciones;
    expect(peon).toEqual([expect.objectContaining({ fecha: '2026-12-18', arete: 'T1', tipo: 'Toro', lugar: 'Bajo 1', motivo: 'rayo', diasEnFinca: 25 })]);
    expect(peon[0]).not.toHaveProperty('perdida');
    const dueno = (await llamar('dueno', 'lista_defunciones')).datos.defunciones;
    expect(dueno[0].perdida).toBe(465000);
  });
});
