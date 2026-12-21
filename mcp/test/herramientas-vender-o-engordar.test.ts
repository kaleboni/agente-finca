import { beforeEach, describe, expect, it } from 'vitest';
import type { PrecioSubasta } from '../src/calculos/precios-subasta.js';
import { guardarPreciosSubasta } from '../src/dominio/precios-subasta.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}) => llamarEn(db, u, h, args, HOY);

const p = (pesoMinKg: number, pesoMaxKg: number, precioKg: number): PrecioSubasta => ({
  fecha: '2026-12-14', subasta: 'Maleco', categoria: 'macho_cebu', pesoMinKg, pesoMaxKg, precioMinKg: precioKg - 100, precioKg, precioMaxKg: precioKg + 100,
});

async function pesar(animalId: string, pesas: [string, number][]): Promise<void> {
  await db.transaccion(async (tx) => {
    for (const [fecha, peso] of pesas) {
      const id = (await tx.query<{ id: string }>(`insert into pesajes (empresa_id, fecha) values ($1, $2) returning id`, [IDS.biv, fecha])).rows[0].id;
      await tx.query(`insert into pesaje_lineas (empresa_id, pesaje_id, animal_id, peso_kg) values ($1, $2, $3, $4)`, [IDS.biv, id, animalId, peso]);
    }
  });
}

/**
 * Estabulado: E1 380 kg a 1 kg/día, cerca del salto de 301–400 a 401–600 kg (₡150 menos el kilo); E2 sin pesar.
 * Bajo 1: B1 sin sexo (no tiene precio de subasta); B2 340 kg a 0,5 kg/día con un gasto anotado.
 * Alimento del estabulado: 2 pacas de ₡500 al día entre 2 cabezas = ₡500 por cabeza al día.
 */
async function escenario() {
  await db.transaccion((tx) => guardarPreciosSubasta(tx, IDS.biv, [p(301, 400, 1500), p(401, 600, 1350)]));
  const e1 = await sembrarAnimal(db, { arete: 'E1', zona: 'Estabulado', fecha: '2026-11-20', pesoKg: 350, precioKg: 1300 });
  await pesar(e1, [['2026-12-05', 365], ['2026-12-20', 380]]);
  await sembrarAnimal(db, { arete: 'E2', zona: 'Estabulado', fecha: '2026-12-01', pesoKg: 310 });
  await sembrarAnimal(db, { arete: 'B1', zona: 'Bajo 1', tipo: 'Ganado', fecha: '2026-10-01', pesoKg: 300 });
  const b2 = await sembrarAnimal(db, { arete: 'B2', zona: 'Bajo 1', fecha: '2026-10-01', pesoKg: 300 });
  await pesar(b2, [['2026-10-31', 315], ['2026-11-30', 330], ['2026-12-20', 340]]);
  await llamar('dueno', 'registrar_gasto', { fecha: '2026-12-01', categoria: 'veterinario', monto: 9000, asignacion: 'animales', aretes: ['B2'] });
  await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 300, costoUnitario: 500 });
  await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-01', lineas: [{ insumo: 'Paca', cantidadDiaria: 2 }] });
  await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: HOY });
}

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('vender_o_engordar', () => {
  it('la ven el dueño, el administrador y el contador; el peón no', async () => {
    for (const u of ['dueno', 'admin', 'contador'] as const) expect(await herramientasDe(db, u)).toContain('vender_o_engordar');
    expect(await herramientasDe(db, 'peon')).not.toContain('vender_o_engordar');
  });

  it('un animal: cada plazo, el salto de rango y la recomendación, con el alimento del estabulado como costo', async () => {
    await escenario();
    const r = await llamar('contador', 'vender_o_engordar', { aretes: ['E1'] });
    expect(r.error).toBe(false);
    const [e1] = r.datos.animales;
    expect(e1).toMatchObject({ arete: 'E1', categoria: 'macho_cebu', pesoHoyKg: 380, kgDia: 1, costoDia: 500, estado: 'seguir', fuentePrecio: 'subasta' });
    expect(e1.salto).toEqual({ dias: 21, desde: '301–400 kg', hacia: '401–600 kg', cambioKg: -150 });
    expect(e1.mejor).toMatchObject({ dias: 20, nota: 'último día en 301–400 kg', pesoKg: 400 });
    // Sin ventas liquidadas: comisión de 3,5 % y flete ₡0. 380 kg × ₡1 500 × 0,965.
    expect(e1.hoy.valorNeto).toBe(550050);
    expect(r.datos.parametros).toMatchObject({ comisionPct: 3.5, flete: 0, alimentoDia: 500 });
    expect(r.texto).toMatch(/\*\*E1\*\* \(Macho cebú\): Le conviene seguir 20 días más/);
    expect(r.texto).toMatch(/En 21 días pasa de 301–400 kg a 401–600 kg: el kilo baja ₡150\./);
    expect(r.texto).toMatch(/\| 20 días \(último día en 301–400 kg\) \| 400,0 kg \| 301–400 kg \| ₡1\s500 \|/);
    expect(r.texto).toMatch(/Supone que el ₡\/kg de hoy se mantiene/);
    expect(r.texto).toMatch(/el alimento: ₡500 por cabeza al día/);
    expect(r.texto).toMatch(/Es un estimado/);
  });

  it('una zona: el que no tiene sexo queda sin precio; el de potrero usa sus gastos anotados', async () => {
    await escenario();
    const r = await llamar('admin', 'vender_o_engordar', { zona: 'bajo 1' });
    const [b1, b2] = r.datos.animales;
    expect(b1).toMatchObject({ arete: 'B1', categoria: null, estado: 'sin_precio' });
    expect(b1.avisos).toContain('no tiene costos anotados: se cuenta en ₡0 por día');
    // ₡9 000 en 80 días en finca.
    expect(b2).toMatchObject({ arete: 'B2', pesoHoyKg: 340, kgDia: 0.5, costoDia: 112.5, estado: 'seguir' });
    expect(b2.mejor.dias).toBe(60);
    expect(r.texto).toMatch(/No se sabe si es macho o hembra/);
    expect(r.texto).toMatch(/gastos anotados a cada animal, promediados en 90 días/);
  });

  it('el precio fijado a mano gana; el ₡/kg preguntado gana sobre todo', async () => {
    await escenario();
    await llamar('admin', 'fijar_precio_mercado', { alcance: 'tipo', tipo: 'Toro', precioKg: 1400, fecha: '2026-12-18' });
    let e1 = (await llamar('dueno', 'vender_o_engordar', { aretes: ['E1'] })).datos.animales[0];
    expect(e1).toMatchObject({ fuentePrecio: 'fijado', salto: null });
    expect(e1.hoy.precioKg).toBe(1400);
    const r = await llamar('dueno', 'vender_o_engordar', { aretes: ['E1'], precioKg: 1600, dias: [10] });
    e1 = r.datos.animales[0];
    expect(e1.fuentePrecio).toBe('consulta');
    expect(e1.escenarios.map((s: { dias: number }) => s.dias)).toEqual([10]);
    expect(r.texto).toMatch(/Con ₡1\s600\/kg para todos los pesos/);
  });

  it('por aretes: el sin pesar no se compara; el que no existe o se vendió no sale', async () => {
    await escenario();
    const r = await llamar('dueno', 'vender_o_engordar', { aretes: ['E2', 'X99'] });
    expect(r.datos.animales.map((a: { arete: string; estado: string }) => [a.arete, a.estado])).toEqual([['E2', 'sin_ritmo']]);
    expect(r.datos.noSalen).toEqual(['No encontré el animal X99']);
    expect(r.texto).toMatch(/hay que pesarlo/);
  });

  it('sin nada: resumen por zona; con peso de venta, los que están cerca', async () => {
    await escenario();
    let r = await llamar('dueno', 'vender_o_engordar');
    expect(r.datos.zonas).toEqual([
      { zona: 'Bajo 1', cabezas: 2, venderYa: 0, seguir: 1, daIgual: 0, sinDatos: 1, dejaDeMas: expect.any(Number) },
      { zona: 'Estabulado', cabezas: 2, venderYa: 0, seguir: 1, daIgual: 0, sinDatos: 1, dejaDeMas: expect.any(Number) },
    ]);
    expect(r.texto).toMatch(/La finca no tiene peso de venta/);
    expect(r.texto).toMatch(/Ninguno conviene venderlo ya/);

    await llamar('dueno', 'configurar_peso_venta', { pesoKg: 390 });
    r = await llamar('dueno', 'vender_o_engordar');
    expect(r.datos.animales.map((a: { arete: string }) => a.arete)).toEqual(['E1']);
    expect(r.texto).toMatch(/En el peso de venta o a 30 días de llegar:/);
    expect(r.texto).toMatch(/\| E1 \| Estabulado \| 380,0 kg \| 1 kg\/día \| ₡1\s500 \| ₡550\s050 \| seguir 20 días \|/);
  });
});
