import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, moverEnBase, sembrar, sembrarAnimal } from './ayuda/db.js';
import { llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-28';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);

const BASE = [['Maíz', 47.34], ['Coquito', 14.03], ['Soya', 10.52]] as const;
const SABADO = '2026-12-26';

async function existencias(): Promise<Record<string, number>> {
  const r = await llamar('dueno', 'existencias_insumos');
  return Object.fromEntries(r.datos.insumos.map((i: { insumo: string; existencia: number }) => [i.insumo, i.existencia]));
}

/** Lo del sábado 26: 200 kg de cada insumo y la dieta base, sin ningún animal en un estabulado. */
async function escenario() {
  for (const [insumo] of BASE) {
    await llamar('dueno', 'registrar_entrada_insumo', { insumo, unidad: 'kg', fecha: SABADO, cantidad: 200, costoUnitario: 100 });
  }
  const r = await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: SABADO, nota: 'Dieta base', lineas: BASE.map(([insumo, cantidadDiaria]) => ({ insumo, cantidadDiaria })) });
  expect(r.error).toBe(false);
}
const tandaDe3 = BASE.map(([insumo, c]) => ({ insumo, cantidad: Math.round(c * 300) / 100 }));

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await escenario();
});

describe('la tanda del mixer', () => {
  it('calcular no guarda nada y dice cuánto queda y qué falta', async () => {
    const r = await llamar('dueno', 'calcular_tanda', { dias: 5, cabezas: 26 });
    expect(r.error).toBe(false);
    expect(r.datos).toMatchObject({ kgPorDia: 71.89, kgNecesarios: 359.45, alcanza: false });
    expect(r.datos.lineas[0]).toMatchObject({ insumo: 'Maíz', cantidad: 236.7, hay: 200, falta: 36.7 });
    // El agente no recibe el texto, solo los datos: el aviso tiene que ir ahí (y sin repetir la tabla).
    expect(r.mensaje).toContain('Todavía no se ha rebajado nada');
    expect(r.mensaje).toContain('falta 36,7 kg de Maíz');
    expect(r.mensaje).not.toContain('|');
    expect(await existencias()).toEqual({ Maíz: 200, Coquito: 200, Soya: 200 });
  });

  it('registrarla rebaja todo de una vez y dice cuánto queda, aunque no haya estabulado', async () => {
    const r = await llamar('dueno', 'registrar_tanda_mixer', { fecha: SABADO, dias: 3, cabezas: 26, lineas: tandaDe3 });
    expect(r.error).toBe(false);
    expect(await existencias()).toEqual({ Maíz: 57.98, Coquito: 157.91, Soya: 168.44 });
    expect(r.datos.lineas.map((l: { queda: number }) => l.queda)).toEqual([57.98, 157.91, 168.44]);
  });

  it('lo que queda se empieza a gastar cuando la tanda se termine', async () => {
    await llamar('dueno', 'registrar_tanda_mixer', { fecha: HOY, dias: 3, lineas: tandaDe3 });
    // Quedan 57,98 kg de maíz: alcanzan para el 31 (la tanda llega al 30), no se acaban mañana.
    const r = await llamar('dueno', 'existencias_insumos');
    expect(r.datos.insumos.find((i: { insumo: string }) => i.insumo === 'Maíz')).toMatchObject({ consumoDiario: 47.34, diasQueAlcanza: 3, seAcaba: '2026-12-31' });
  });

  it('si un insumo no existe no se guarda ninguno', async () => {
    const r = await llamar('dueno', 'registrar_tanda_mixer', { fecha: SABADO, dias: 3, lineas: [...tandaDe3, { insumo: 'Gallinaza', cantidad: 5 }] });
    expect(r.error).toBe(true);
    expect(await existencias()).toEqual({ Maíz: 200, Coquito: 200, Soya: 200 });
  });

  it('no la rebaja dos veces, salvo que digan que fue otra', async () => {
    await llamar('dueno', 'registrar_tanda_mixer', { fecha: SABADO, dias: 3, lineas: tandaDe3 });
    const otra = await llamar('dueno', 'registrar_tanda_mixer', { fecha: SABADO, dias: 3, lineas: tandaDe3 });
    expect(otra.error).toBe(true);
    expect((await existencias()).Maíz).toBe(57.98);
    expect((await llamar('dueno', 'registrar_tanda_mixer', { fecha: SABADO, dias: 1, lineas: [{ insumo: 'Maíz', cantidad: 142.02 }], esOtraTanda: true })).error).toBe(false);
    expect((await existencias()).Maíz).toBe(-84.04);
  });

  it('tampoco si las mismas salidas ya se habían anotado sueltas', async () => {
    for (const l of tandaDe3) await llamar('dueno', 'registrar_salida_insumo', { ...l, fecha: SABADO });
    expect((await llamar('dueno', 'registrar_tanda_mixer', { fecha: SABADO, dias: 3, lineas: tandaDe3 })).error).toBe(true);
  });

  it('borrar la tanda devuelve todo a bodega; una sola línea no se borra', async () => {
    const { datos } = await llamar('dueno', 'registrar_tanda_mixer', { fecha: SABADO, dias: 3, lineas: tandaDe3 });
    const mov = await db.transaccion(async (tx) => (await tx.query<{ id: string }>(`select id from insumo_movimientos where tanda_id = $1 limit 1`, [datos.tandaId])).rows[0].id);
    const suelta = await llamar('dueno', 'eliminar_registro', { tabla: 'insumo_movimientos', id: mov, descripcion: 'Salida de maíz del 26 de diciembre' });
    expect(suelta.error).toBe(true);
    expect(suelta.texto).toContain(datos.tandaId);
    const borrada = await llamar('dueno', 'eliminar_registro', { tabla: 'tandas', id: datos.tandaId, descripcion: 'Tanda del 26 de diciembre para 3 días' });
    expect(borrada.error).toBe(false);
    expect(await existencias()).toEqual({ Maíz: 200, Coquito: 200, Soya: 200 });
    // Dice cuánto quedó, para no mandar a la persona a revisarlo.
    expect(borrada.texto).toMatch(/En bodega quedan?.*200 kg de Maíz/);
    expect(borrada.datos.enBodega).toEqual(expect.arrayContaining([{ insumo: 'Maíz', unidad: 'kg', queda: 200 }]));
  });

  it('borrar una salida suelta también dice cuánto queda en bodega', async () => {
    await llamar('dueno', 'registrar_salida_insumo', { insumo: 'Maíz', cantidad: 50, fecha: SABADO });
    const mov = await db.transaccion(async (tx) => (await tx.query<{ id: string }>(`select id from insumo_movimientos where tipo = 'salida' order by fecha desc limit 1`)).rows[0].id);
    const r = await llamar('dueno', 'eliminar_registro', { tabla: 'insumo_movimientos', id: mov, descripcion: 'Salida de 50 kg de maíz del 26 de diciembre' });
    expect(r.error).toBe(false);
    expect(r.datos.enBodega).toEqual([{ insumo: 'Maíz', unidad: 'kg', queda: 200 }]);
  });

  it('con animales en el estabulado no descuenta otra vez los días de la tanda, y reparte su costo', async () => {
    for (const arete of ['E1', 'E2']) await moverEnBase(db, await sembrarAnimal(db, { arete, zona: 'Bajo 1', fecha: '2026-11-01' }), 'Estabulado', SABADO);
    // Los días 26 al 28 ya se habían descontado solos; al anotar la tanda se rehacen.
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: HOY });
    expect((await existencias()).Maíz).toBe(57.98);
    const r = await llamar('dueno', 'registrar_tanda_mixer', { fecha: SABADO, dias: 3, lineas: tandaDe3 });
    expect(r.error).toBe(false);
    expect((await existencias()).Maíz).toBe(57.98);
    // El 29 ya no hay tanda: vuelve a descontar la receta.
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-29' }, '2026-12-29');
    const c = await llamar('dueno', 'costo_estabulado', { desde: SABADO, hasta: '2026-12-29' }, '2026-12-29');
    expect(c.datos.dias.map((d: { costoTotal: number }) => Math.round(d.costoTotal))).toEqual([7189, 7189, 7189, 7189]);
  });

  it('una tanda sin dieta guardada también rebaja y reparte su costo entre los del estabulado', async () => {
    await db.transaccion((tx) => tx.query('delete from recetas'));
    await moverEnBase(db, await sembrarAnimal(db, { arete: 'E1', zona: 'Bajo 1', fecha: '2026-11-01' }), 'Estabulado', SABADO);
    const r = await llamar('dueno', 'registrar_tanda_mixer', { fecha: SABADO, dias: 3, lineas: tandaDe3 });
    expect(r.error).toBe(false);
    const p = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-29' }, '2026-12-29');
    expect(p.error).toBe(false);
    expect(await existencias()).toEqual({ Maíz: 57.98, Coquito: 157.91, Soya: 168.44 });
    const c = await llamar('dueno', 'costo_estabulado', { desde: SABADO, hasta: '2026-12-29' }, '2026-12-29');
    expect(c.datos.dias.map((d: { costoTotal: number }) => Math.round(d.costoTotal))).toEqual([7189, 7189, 7189]);
  });

  it('el peón la calcula pero no la registra', async () => {
    expect((await llamar('peon', 'calcular_tanda', { dias: 1 })).error).toBe(false);
    await expect(llamar('peon', 'registrar_tanda_mixer', { fecha: SABADO, dias: 1, lineas: tandaDe3 }).then((r) => { if (r.error) throw new Error('no'); })).rejects.toThrow();
  });
});

describe('la dieta por porcentaje', () => {
  const subir = (a: Record<string, unknown> = {}) => llamar('dueno', 'ajustar_receta_mixer',
    { porcentaje: 10, kgPorDiaAntes: 71.89, kgPorDiaDespues: 79.08, vigenteDesde: SABADO, ...a });

  it('sube cada insumo y guarda la de antes', async () => {
    const r = await subir();
    expect(r.error).toBe(false);
    expect(r.datos.lineas.map((l: { cantidad: number }) => l.cantidad)).toEqual([52.07, 15.43, 11.57]);
    const v = await llamar('dueno', 'receta_mixer');
    expect(v.datos.kgPorDia).toBe(79.07);
    expect(v.datos.nota).toBe('10 % más que la dieta anterior');
    expect(v.datos.deAntes).toHaveLength(1);
    expect(v.datos.deAntes[0]).toMatchObject({ kgPorDia: 71.89, nota: 'Dieta base' });
    expect(v.texto).toContain('10 % más');
  });

  it('no aplica el 10 % dos veces: los kilos de la tarjeta tienen que cuadrar', async () => {
    await subir();
    const otra = await subir();
    expect(otra.error).toBe(true);
    expect((await llamar('dueno', 'receta_mixer')).datos.kgPorDia).toBe(79.07);
  });

  it('desde otro día queda como receta aparte', async () => {
    await subir({ vigenteDesde: HOY });
    const v = await llamar('dueno', 'receta_mixer');
    expect(v.datos.vigenteDesde).toBe(HOY);
    expect(v.datos.deAntes[0]).toMatchObject({ desde: SABADO, kgPorDia: 71.89 });
  });
});

describe('la salida suelta', () => {
  it('se guarda aunque la zona no exista', async () => {
    const r = await llamar('dueno', 'registrar_salida_insumo', { insumo: 'Maíz', cantidad: 50, fecha: SABADO, zona: 'Los 26' });
    expect(r.error).toBe(false);
    expect(r.texto).toContain('Los 26');
    expect((await existencias()).Maíz).toBe(150);
  });
});
