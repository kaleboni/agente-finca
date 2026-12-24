import { beforeEach, describe, expect, it } from 'vitest';
import type { PrecioSubasta } from '../src/calculos/precios-subasta.js';
import { guardarPreciosSubasta } from '../src/dominio/precios-subasta.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, guardadoEl, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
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
async function escenario(): Promise<{ e1: string; b2: string }> {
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
  return { e1, b2 };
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
    expect(e1.salto).toEqual({ dias: 21, fecha: '2027-01-10', desde: '301–400 kg', hacia: '401–600 kg', cambioKg: -150 });
    expect(e1).toMatchObject({ costoCompleto: true, costoFalta: null, retiro: null, confianza: 'alta' });
    expect(e1.mejor).toMatchObject({ dias: 20, nota: 'último día en 301–400 kg', pesoKg: 400 });
    // Sin ventas liquidadas: comisión de 3,5 % y flete ₡0. 380 kg × ₡1 500 × 0,965.
    expect(e1.hoy.valorNeto).toBe(550050);
    expect(r.datos.parametros).toMatchObject({ comisionPct: 3.5, comisionDeVentas: false, flete: 0, fleteDeVentas: false, alimentoDia: 500 });
    expect(r.texto).toMatch(/\*\*E1\*\* \(Macho cebú\): Le conviene seguir 20 días más/);
    expect(r.texto).toMatch(/El 10\/01\/2027 \(en 21 días\) pasa a 401–600 kg, donde el kilo se paga ₡150 menos\./);
    // Sin ventas liquidadas, la comisión y el flete son los de por defecto, y así lo dice.
    expect(r.texto).toMatch(/la comisión \(3,5 %, la de por defecto: ninguna venta liquidada la trae\) y el flete \(₡0 por cabeza, por defecto: no hay ventas liquidadas\)\./);
    expect(r.texto).not.toMatch(/de las últimas ventas liquidadas/);
    expect(r.texto).toMatch(/\| 20 días \(último día en 301–400 kg\) \| 400,0 kg \| 301–400 kg \| ₡1\s500 \|/);
    expect(r.texto).toMatch(/Supone que el ₡\/kg de hoy se mantiene/);
    expect(r.texto).toMatch(/el alimento: ₡500 por cabeza al día/);
    expect(r.texto).toMatch(/Es un estimado/);
  });

  it('una zona: el que no tiene sexo queda sin precio; al de potrero, con solo sus gastos, no le recomienda esperar', async () => {
    await escenario();
    const r = await llamar('admin', 'vender_o_engordar', { zona: 'bajo 1' });
    // Los más pesados primero.
    const [b2, b1] = r.datos.animales;
    expect(r.datos.animales).toHaveLength(2);
    expect(b1).toMatchObject({ arete: 'B1', categoria: null, estado: 'sin_precio' });
    expect(b1.avisos).toContain('no se sabe cuánto cuesta tenerlo al día: en potrero no se anotan el pasto, la planilla ni el alquiler');
    // ₡9 000 de una sola vez, repartidos en 90 días (lleva 80 en la finca): ₡100 al día, no ₡9 000 entre los últimos días.
    expect(b2).toMatchObject({ arete: 'B2', pesoHoyKg: 340, kgDia: 0.5, costoDia: 100, estado: 'sin_costo', mejor: null, confianza: 'baja' });
    expect(b2.costoFalta).toBe('del costo por día solo están sus gastos anotados: en potrero no se anotan el pasto, la planilla ni el alquiler');
    expect(b2.recomendacion).toBe('Sin el costo por día no se puede recomendar esperar');
    expect(b2.motivo).toMatch(/esperar paga solo si tenerlo cuesta menos de ₡\d.* al día \(anotados hay ₡100 al día\)$/);
    expect(r.texto).toMatch(/No se sabe si es macho o hembra/);
    expect(r.texto).toMatch(/gastos anotados a cada animal, repartidos en los días que lleva en la finca \(al menos 90\), porque son de una sola vez/);
    expect(r.texto).toMatch(/Paga si tenerlo cuesta menos de/);
    expect(r.texto).toMatch(/pregúnteme con ese monto/);
  });

  it('con costoDia («¿y si me cuesta ₡200 al día?») se usa ese costo y sí recomienda', async () => {
    await escenario();
    const r = await llamar('admin', 'vender_o_engordar', { aretes: ['B2'], costoDia: 200 });
    const [b2] = r.datos.animales;
    expect(b2).toMatchObject({ estado: 'seguir', costoDia: 200, fuenteCosto: 'consulta', costoCompleto: true, costoFalta: null });
    expect(b2.mejor.dias).toBe(60);
    expect(r.datos.parametros.costoConsultaDia).toBe(200);
    expect(r.texto).toMatch(/Costo por día: ₡200 por cabeza para todos, como usted preguntó\./);
  });

  it('un estabulado sin receta del mixer: falta el costo del alimento y no recomienda esperar', async () => {
    await db.transaccion((tx) => guardarPreciosSubasta(tx, IDS.biv, [p(301, 400, 1500), p(401, 600, 1350)]));
    const e1 = await sembrarAnimal(db, { arete: 'E1', zona: 'Estabulado', fecha: '2026-11-20', pesoKg: 350 });
    await pesar(e1, [['2026-12-05', 365], ['2026-12-20', 380]]);
    const r = await llamar('dueno', 'vender_o_engordar', { aretes: ['E1'] });
    const [a] = r.datos.animales;
    expect(r.datos.parametros.alimentoDia).toBeNull();
    expect(a).toMatchObject({ costoDia: 0, estado: 'sin_costo', confianza: 'baja',
      costoFalta: 'está en el estabulado pero no hay mezclas del mixer en los últimos 7 días: falta el costo del alimento' });
    expect(a.equilibrio).toMatchObject({ dias: 20 });
    expect(r.texto).toMatch(/Ninguno tiene costos por día anotados\./);
  });

  it('en retiro: no dice «vender ya» y suma el día en que sale; un producto sin dato de retiro lo frena del todo', async () => {
    const { b2 } = await escenario();
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['E1'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    await db.transaccion((tx) => tx.query(
      `insert into tratamientos (empresa_id, grupo, fecha, animal_id, producto) values ($1, gen_random_uuid(), '2026-12-01', $2, 'Vitamina AD3')`, [IDS.biv, b2]));
    const r = await llamar('dueno', 'vender_o_engordar', { aretes: ['E1', 'B2'] });
    const [e1, b] = r.datos.animales;
    expect(e1.retiro).toEqual({ libreDesde: '2027-01-14', producto: 'Ivermectina', faltanDias: 25, sinDato: [] });
    expect(e1.estado).not.toBe('vender_ya');
    expect(e1.escenarios.find((s: { dias: number }) => s.dias === 25)).toMatchObject({ nota: 'sale de retiro', enRetiro: false });
    expect(e1.escenarios.filter((s: { enRetiro: boolean }) => s.enRetiro).map((s: { dias: number }) => s.dias)).toEqual([15, 20]);
    expect(e1.recomendacion).toMatch(/^No se puede vender hasta el 14\/01\/2027 \(en retiro por Ivermectina\)/);
    expect(e1.mejor.dias).toBeGreaterThanOrEqual(25);
    expect(b).toMatchObject({ estado: 'retiro_sin_dato', recomendacion: 'No se puede vender hasta saber los días de retiro de Vitamina AD3' });
    expect(r.texto).toMatch(/\| 15 días · en retiro \|/);
    expect(r.texto).toMatch(/\| 25 días \(sale de retiro\) \|/);
    expect(r.texto).toMatch(/\| Contra venderlo el 14\/01\/2027 \|/);
    expect(r.texto).toMatch(/\| 15 días · en retiro \| 395,0 kg \| 301–400 kg \| ₡1\s500 \| ₡571\s763 \| ₡7\s500 \| no se puede \|/);
    expect(r.texto).toMatch(/\| 60 días \| 440,0 kg \| 401–600 kg \| ₡1\s350 \| ₡573\s210 \| ₡30\s000 \| \+₡28\s096 \|/);
    expect(r.texto).toMatch(/Los que están en retiro no se pueden vender antes del día en que salen/);
  });

  it('una zona con más de 3 animales sale en tabla, con el total; con más de 30, solo los 30 más pesados y «y N más»', async () => {
    await db.transaccion((tx) => guardarPreciosSubasta(tx, IDS.biv, [p(301, 400, 1500), p(401, 600, 1350)]));
    for (let i = 1; i <= 35; i++) await sembrarAnimal(db, { arete: `P${i}`, zona: 'Bajo 1', fecha: '2026-11-01', pesoKg: 300 + i });
    const r = await llamar('admin', 'vender_o_engordar', { zona: 'Bajo 1' });
    expect(r.datos).toMatchObject({ total: 35, noMostrados: 5 });
    expect(r.datos.animales).toHaveLength(30);
    expect(r.datos.animales[0].arete).toBe('P35');
    expect(r.datos.animales.map((a: { arete: string }) => a.arete)).not.toContain('P5');
    expect(r.texto).toMatch(/^Bajo 1: 35 animales: 35 sin datos para comparar\./);
    expect(r.texto).toMatch(/…y 5 más que no salen en la tabla \(los más livianos\)/);
    expect(r.texto).toMatch(/\| Arete \| Zona \| Peso hoy \(estimado\) \|/);

    // Con 4 ya sale en tabla (no cada plazo de cada uno).
    const cuatro = await llamar('admin', 'vender_o_engordar', { aretes: ['P1', 'P2', 'P3', 'P4'] });
    expect(cuatro.datos).toMatchObject({ total: 4, noMostrados: 0 });
    expect(cuatro.texto).toMatch(/^Los aretes pedidos: 4 animales:/);
    expect(cuatro.texto).not.toMatch(/\*\*P1\*\*/);
  });

  it('el precio fijado a mano gana; el ₡/kg preguntado gana sobre todo', async () => {
    await escenario();
    await llamar('admin', 'fijar_precio_mercado', { alcance: 'tipo', tipo: 'Toro', precioKg: 1400, fecha: '2026-12-18' });
    let e1 = (await llamar('dueno', 'vender_o_engordar', { aretes: ['E1'] })).datos.animales[0];
    expect(e1).toMatchObject({ fuentePrecio: 'fijado', salto: null });
    expect(e1.hoy.precioKg).toBe(1400);
    expect(e1.notaPrecio).toMatch(/no se ve si el kilo cambia al pasar de rango de peso/);
    const r = await llamar('dueno', 'vender_o_engordar', { aretes: ['E1'], precioKg: 1600, dias: [10] });
    e1 = r.datos.animales[0];
    expect(e1.fuentePrecio).toBe('consulta');
    expect(e1.escenarios.map((s: { dias: number }) => s.dias)).toEqual([10]);
    expect(r.texto).toMatch(/Con ₡1\s600\/kg para todos los pesos/);
  });

  it('un precio fijado a mano viejo no apaga los rangos de subasta', async () => {
    await escenario();
    await llamar('admin', 'fijar_precio_mercado', { alcance: 'global', precioKg: 1600, fecha: '2026-11-01' });
    const r = await llamar('dueno', 'vender_o_engordar', { aretes: ['E1'] });
    const [e1] = r.datos.animales;
    expect(e1).toMatchObject({ fuentePrecio: 'subasta', estado: 'seguir' });
    expect(e1.hoy.precioKg).toBe(1500);
    expect(e1.salto).toMatchObject({ dias: 21, cambioKg: -150 });
    expect(r.texto).toMatch(/₡\/kg: el precio fijado a mano es del 01\/11\/2026, de hace más de 21 días: se usan los rangos de subasta de su categoría\./);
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
      { zona: 'Bajo 1', cabezas: 2, venderYa: 0, seguir: 0, daIgual: 0, sinCosto: 1, enRetiro: 0, sinDatos: 1, dejaDeMas: 0 },
      { zona: 'Estabulado', cabezas: 2, venderYa: 0, seguir: 1, daIgual: 0, sinCosto: 0, enRetiro: 0, sinDatos: 1, dejaDeMas: expect.any(Number) },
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

describe('vender_o_engordar: punto de partida del ritmo (segunda revisión)', () => {
  const ENERO = '2027-01-23';

  it('un animal de cargar_inventario con fecha de ingreso vieja: el ritmo se mide desde el día en que se cargó', async () => {
    // Entró el 01/09/2026, se cargó el 24/12/2026 con 401 kg, pesó 433 kg el 22/01/2027: 1,1 kg/día, no 0,22 desde el ingreso.
    await llamarEn(db, 'admin', 'cargar_inventario', {
      zona: 'Estabulado', fechaIngreso: '2026-09-01', animales: [{ arete: 'C1', tipo: 'Novillo', pesoKg: 401 }],
    }, ENERO);
    await guardadoEl(db, 'C1', '2026-12-24');
    const c1 = (await db.transaccion((tx) => tx.query<{ id: string }>(`select id from animales where arete = 'C1'`))).rows[0].id;
    await pesar(c1, [['2027-01-22', 433]]);

    // En el estabulado a ₡600 por día y ₡1.500/kg: seguir 60 días más deja ₡59.535 más (desde el ingreso diría «vender ya»).
    const r = await llamarEn(db, 'dueno', 'vender_o_engordar', { aretes: ['C1'], costoDia: 600, precioKg: 1500 }, ENERO);
    expect(r.error).toBe(false);
    const [a] = r.datos.animales;
    expect(a).toMatchObject({ arete: 'C1', kgDia: 1.1, pesoHoyKg: 434.1, estado: 'seguir', confianza: 'baja' });
    expect(a.mejor).toMatchObject({ dias: 60 });
    expect(a.ganaEsperar).toBeCloseTo(59_535, -1);
    expect(r.texto).toMatch(/\*\*C1\*\*.*Le conviene seguir 60 días más/);
  });
});
