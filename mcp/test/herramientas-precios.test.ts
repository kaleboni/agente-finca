import { beforeEach, describe, expect, it } from 'vitest';
import type { PrecioSubasta } from '../src/calculos/precios-subasta.js';
import { guardarPreciosSubasta } from '../src/dominio/precios-subasta.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);

const p = (fecha: string, subasta: string, precioKg: number, extra: Partial<PrecioSubasta> = {}): PrecioSubasta => ({
  fecha, subasta, categoria: 'macho_cebu', pesoMinKg: 301, pesoMaxKg: 400, precioMinKg: precioKg - 200, precioKg, precioMaxKg: precioKg + 150, ...extra,
});
const PRECIOS = [
  p('2026-11-30', 'El Progreso (Limonal)', 1400), p('2026-12-07', 'El Progreso (Limonal)', 1430), p('2026-12-14', 'El Progreso (Limonal)', 1450),
  p('2026-12-17', 'Maleco S.A.', 1420),
  p('2026-12-14', 'El Progreso (Limonal)', 1250, { categoria: 'hembra_cebu', pesoMinKg: 201, pesoMaxKg: 300 }),
];
const guardar = (precios = PRECIOS, empresa: string = IDS.biv) => db.transaccion((tx) => guardarPreciosSubasta(tx, empresa, precios));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('precios_subasta', () => {
  it('la ven el dueño, el administrador y el contador; el peón no', async () => {
    for (const u of ['dueno', 'admin', 'contador'] as const) expect(await herramientasDe(db, u)).toContain('precios_subasta');
    expect(await herramientasDe(db, 'peon')).not.toContain('precios_subasta');
  });

  it('sin precios todavía: lo dice y explica cuándo llegan', async () => {
    const r = await llamar('dueno', 'precios_subasta');
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/No hay precios de subasta entre el 22\/11\/2026 y el 20\/12\/2026\. La finca todavía no tiene precios de subasta: la tarea semanal los trae los domingos/);
  });

  it('resumen por categoría y rango: de cada subasta su último día, mínimo, máximo y cómo se movió', async () => {
    await guardar();
    await guardar([p('2026-12-14', 'Otra finca', 9000)], IDS.otra);
    const r = await llamar('dueno', 'precios_subasta');
    expect(r.error).toBe(false);
    expect(r.datos.resumen).toEqual([
      { categoria: 'macho_cebu', pesoMinKg: 301, pesoMaxKg: 400, precioKg: 1435, precioMinKg: 1220, precioMaxKg: 1600,
        subastas: ['El Progreso (Limonal)', 'Maleco S.A.'], ultima: '2026-12-17', cambio: 'subió ₡35 en 2 semanas' },
      { categoria: 'hembra_cebu', pesoMinKg: 201, pesoMaxKg: 300, precioKg: 1250, precioMinKg: 1050, precioMaxKg: 1400,
        subastas: ['El Progreso (Limonal)'], ultima: '2026-12-14', cambio: null },
    ]);
    expect(r.texto).toMatch(/Macho cebú \| 301–400 kg \| ₡1\s435/);
    expect(r.datos.precios).toHaveLength(5);
    expect(r.texto).not.toMatch(/9\s?000/);
  });

  it('filtra por categoría, peso, subasta y fechas', async () => {
    await guardar();
    expect((await llamar('dueno', 'precios_subasta', { categoria: 'hembra_cebu' })).datos.precios).toHaveLength(1);
    expect((await llamar('dueno', 'precios_subasta', { pesoKg: 250 })).datos.precios.map((x: PrecioSubasta) => x.categoria)).toEqual(['hembra_cebu']);
    expect((await llamar('dueno', 'precios_subasta', { subasta: 'maleco' })).datos.precios).toHaveLength(1);
    expect((await llamar('dueno', 'precios_subasta', { desde: '2026-12-10', hasta: '2026-12-15' })).datos.precios).toHaveLength(2);
    const fuera = await llamar('dueno', 'precios_subasta', { categoria: 'macho_bufalo' });
    expect(fuera.texto).toMatch(/^No hay precios de subasta de Macho búfalo entre/);
    expect(fuera.texto).not.toMatch(/todavía no tiene/);
    expect((await llamar('dueno', 'precios_subasta', { desde: '2026-12-15', hasta: '2026-12-10' })).texto).toMatch(/«desde» va después de «hasta»/);
  });

  it('con un arete: su categoría y peso, la referencia de subasta y con qué precio se valora hoy', async () => {
    await guardar();
    await sembrarAnimal(db, { arete: 'N1', tipo: 'Novillo', zona: 'Bajo 1', pesoKg: 350, precioKg: 1200 });
    let r = await llamar('dueno', 'precios_subasta', { arete: 'N1' });
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/^El N1 es Macho cebú de 350,0 kg \(último peso\)\. En subasta, Macho cebú 301–400 kg promedió ₡1\s435 \(entre ₡1\s220 y ₡1\s600\) en 2 subastas hasta el 17\/12\/2026\. Hoy se valora a ₡1\s435\/kg \(precio de subasta\)\./);
    expect(r.datos.precios.every((x: PrecioSubasta) => x.categoria === 'macho_cebu')).toBe(true);

    // Un precio fijado a mano gana sobre el de subasta.
    await llamar('admin', 'fijar_precio_mercado', { alcance: 'tipo', tipo: 'Novillo', precioKg: 1500, fecha: '2026-12-18' });
    r = await llamar('dueno', 'precios_subasta', { arete: 'N1' });
    expect(r.texto).toMatch(/Hoy se valora a ₡1\s500\/kg \(precio fijado a mano para su tipo\)\./);
  });

  it('un animal sin sexo conocido: pide la categoría y no inventa', async () => {
    await guardar();
    await sembrarAnimal(db, { arete: 'B1', tipo: 'Búfalo', zona: 'Bajo 1' });
    const r = await llamar('dueno', 'precios_subasta', { arete: 'B1' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No sé si el B1 es macho o hembra .*dígame la categoría/);
    expect((await llamar('dueno', 'precios_subasta', { arete: 'NOEXISTE' })).error).toBe(true);
  });
});

describe('los precios de subasta en el resto de la finca', () => {
  it('rentabilidad: sin precio fijado usa el de subasta y lo marca; sin subasta, el de compra', async () => {
    await guardar();
    await sembrarAnimal(db, { arete: 'N1', tipo: 'Novillo', zona: 'Bajo 1', pesoKg: 350, precioKg: 1200 });
    await sembrarAnimal(db, { arete: 'N2', tipo: 'Novillo', zona: 'Bajo 1', pesoKg: 700, precioKg: 1200 });
    const r = await llamar('dueno', 'rentabilidad');
    const fila = (arete: string) => r.datos.animales.find((f: { arete: string }) => f.arete === arete);
    expect(fila('N1')).toMatchObject({ precioKg: 1435, fuentePrecio: 'subasta', precioActualizado: true });
    expect(fila('N2')).toMatchObject({ precioKg: 1200, fuentePrecio: 'compra', precioActualizado: false });
    expect(r.texto).toMatch(/₡1\s435 \(subasta\)/);
    expect((await llamar('dueno', 'historial_animal', { arete: 'N1' })).texto).toMatch(/17\/12\/2026 \(subasta\)/);
  });

  it('crear_lote_venta avisa cuando un animal va por debajo del promedio de subasta de su categoría y peso', async () => {
    await guardar();
    await sembrarAnimal(db, { arete: 'N1', tipo: 'Novillo', zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
    await sembrarAnimal(db, { arete: 'N2', tipo: 'Novillo', zona: 'Bajo 1', pesoKg: 300, precioKg: 1000 });
    const r = await llamar('admin', 'crear_lote_venta', {
      fecha: HOY, subasta: 'Limonal', comisionPct: 3.5,
      animales: [{ arete: 'N1', pesoKg: 350, precioKg: 1380 }, { arete: 'N2', pesoKg: 360, precioKg: 1500 }],
    });
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/Por debajo del promedio de subasta: N1 va a ₡1\s380 y en subasta Macho cebú 301–400 kg promedió ₡1\s435/);
    expect(r.texto).not.toMatch(/N2 va a/);
    expect(r.datos.bajoSubasta).toEqual(['N1']);
  });

  it('referencias_precio muestra solo las anotadas a mano, no los cientos que trae la tarea', async () => {
    await guardar();
    await llamar('admin', 'registrar_referencia_precio', { fecha: '2026-12-15', fuente: 'subasta', lugar: 'Cañas', tipo: 'Novillo', base: 'en_pie', precioKg: 1390 });
    const r = await llamar('dueno', 'referencias_precio');
    expect(r.datos.anotadas).toEqual([{ fecha: '2026-12-15', fuente: 'subasta', lugar: 'Cañas', tipo: 'Novillo', base: 'en_pie', precioKg: 1390 }]);
  });
});
