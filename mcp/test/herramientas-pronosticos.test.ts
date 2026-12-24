import { beforeEach, describe, expect, it } from 'vitest';
import { ejecutarTareasDiarias } from '../src/dominio/tareas.js';
import { migrarBiv, type RespaldoGbiv } from '../src/migracion/biv.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, guardadoEl, IDS, moverEnBase, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);

/** Anota pesas en la base (superusuario), una por fecha. */
async function pesar(animalId: string, pesas: [string, number][]): Promise<void> {
  await db.transaccion(async (tx) => {
    for (const [fecha, peso] of pesas) {
      const p = (await tx.query<{ id: string }>(`insert into pesajes (empresa_id, fecha) values ($1, $2) returning id`, [IDS.biv, fecha])).rows[0].id;
      await tx.query(`insert into pesaje_lineas (empresa_id, pesaje_id, animal_id, peso_kg) values ($1, $2, $3, $4)`, [IDS.biv, p, animalId, peso]);
    }
  });
}

/**
 * Estabulado: E1 ya pasó los 450 kg; E2 engorda 1 kg/día y llega el 30/12 (2 pesas: confianza baja).
 * Bajo 1: N1 novilla sin pesar todavía; B2 bajó de peso. V1 se vendió (no cuenta).
 */
async function escenario() {
  const e1 = await sembrarAnimal(db, { arete: 'E1', zona: 'Estabulado', fecha: '2026-10-01', pesoKg: 380 });
  await pesar(e1, [['2026-10-31', 410], ['2026-11-30', 440]]);
  const e2 = await sembrarAnimal(db, { arete: 'E2', zona: 'Estabulado', fecha: '2026-11-20', pesoKg: 410 });
  await pesar(e2, [['2026-12-10', 430]]);
  await sembrarAnimal(db, { arete: 'N1', zona: 'Bajo 1', tipo: 'Novilla', fecha: '2026-12-01', pesoKg: 300 });
  const b2 = await sembrarAnimal(db, { arete: 'B2', zona: 'Bajo 1', fecha: '2026-10-01', pesoKg: 300 });
  await pesar(b2, [['2026-11-30', 290]]);
  const v1 = await sembrarAnimal(db, { arete: 'V1', zona: 'Bajo 1', fecha: '2026-10-01', pesoKg: 400 });
  await moverEnBase(db, v1, null, '2026-12-05');
  await db.transaccion((tx) => tx.query(`update animales set estado = 'vendido' where id = $1`, [v1]));
}

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('peso de venta', () => {
  it('sin peso de venta, el pronóstico lo pide en vez de inventar', async () => {
    await escenario();
    const r = await llamar('peon', 'pronostico_venta');
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/todavía no tiene peso de venta/);
    expect(r.datos).toEqual({ faltaPesoVenta: true });
  });

  it('lo configuran el dueño y el administrador; el peón y el contador no reciben la herramienta', async () => {
    for (const u of ['dueno', 'admin'] as const) expect(await herramientasDe(db, u)).toContain('configurar_peso_venta');
    for (const u of ['peon', 'contador'] as const) expect(await herramientasDe(db, u)).not.toContain('configurar_peso_venta');
    for (const u of ['dueno', 'admin', 'contador', 'peon'] as const) expect(await herramientasDe(db, u)).toContain('pronostico_venta');
  });

  it('uno para la finca y otro por tipo; volver a ponerlo lo cambia y guarda los días de aviso', async () => {
    await escenario();
    expect((await llamar('dueno', 'configurar_peso_venta', { pesoKg: 450, avisoDias: 20 })).texto).toMatch(/Listo: la finca vende a 450,0 kg.*20 días antes/);
    const n = await llamar('admin', 'configurar_peso_venta', { pesoKg: 380, tipo: 'novillas ' });
    expect(n.error).toBe(false);
    expect(n.texto).toMatch(/tipo Novilla se venden a 380,0 kg/);
    const otra = await llamar('dueno', 'configurar_peso_venta', { pesoKg: 460 });
    expect(otra.datos).toEqual({ tipo: null, pesoKg: 460, avisoDias: 20 });
    expect((await llamar('peon', 'ver_perfil_empresa')).texto).toMatch(/Peso de venta: toda la finca 460,0 kg \(aviso 20 días antes\); Novilla 380,0 kg/);
  });

  it('un tipo que no hay en la finca: error y no guarda nada', async () => {
    await escenario();
    const r = await llamar('dueno', 'configurar_peso_venta', { pesoKg: 500, tipo: 'Búfalo' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No hay animales de tipo Búfalo, así que no guardé nada\. Tipos en la finca: Toro, Novilla/);
    expect((await llamar('dueno', 'pronostico_venta')).datos).toEqual({ faltaPesoVenta: true });
  });
});

describe('pronóstico de venta', () => {
  beforeEach(async () => {
    await escenario();
    await llamar('dueno', 'configurar_peso_venta', { pesoKg: 450 });
  });

  it('el resumen por zona cuenta los que ya están, los que llegan y los que hay que revisar', async () => {
    const r = await llamar('peon', 'pronostico_venta');
    expect(r.error).toBe(false);
    expect(r.datos.zonas).toEqual([
      { zona: 'Bajo 1', cabezas: 2, listos: 0, pronto: 0, sinRitmo: 1, noEngordan: 1, mitad: null, ultimo: null, kgDia: { promedio: -0.17, minimo: -0.17, maximo: -0.17 } },
      { zona: 'Estabulado', cabezas: 2, listos: 1, pronto: 1, sinRitmo: 0, noEngordan: 0, mitad: HOY, ultimo: '2026-12-30', kgDia: { promedio: 1, minimo: 1, maximo: 1 } },
    ]);
    expect(r.datos.proximos.map((a: { arete: string }) => a.arete)).toEqual(['E2']);
    expect(r.texto).toMatch(/Llegan en 15 días/);
    expect(r.texto).toMatch(/\| Estabulado \| 2 \| 1 \(de 1 a 1\) \|/);
    expect(r.texto).toMatch(/30\/12\/2026 \(en 10 días\)/);
  });

  it('animal por animal en una zona: primero los que ya están; cada uno con su confianza', async () => {
    const r = await llamar('admin', 'pronostico_venta', { zona: 'estabulado' });
    const [e1, e2] = r.datos.animales;
    expect([e1.arete, e1.estado, e1.fecha]).toEqual(['E1', 'listo', HOY]);
    expect(e2).toMatchObject({ arete: 'E2', estado: 'en_camino', pesoHoyKg: 440, dias: 10, fecha: '2026-12-30' });
    expect(e2.tendencia).toMatchObject({ kgDia: 1, confianza: 'baja', motivo: 'solo 2 pesas' });
    expect(r.texto).toMatch(/baja: solo 2 pesas/);
  });

  it('por aretes: el que bajó de peso no lleva fecha; el vendido no sale', async () => {
    const r = await llamar('admin', 'pronostico_venta', { aretes: ['B2', 'N1', 'V1', 'X99'] });
    expect(r.datos.animales.map((a: { arete: string; estado: string }) => [a.arete, a.estado])).toEqual([['B2', 'no_engorda'], ['N1', 'sin_ritmo']]);
    expect(r.datos.noSalen).toEqual(['V1 ya no está en la finca', 'No encontré el animal X99']);
    expect(r.texto).toMatch(/no engorda: revisarlo/);
  });

  it('un tipo con su propio peso usa ese peso', async () => {
    await llamar('dueno', 'configurar_peso_venta', { pesoKg: 380, tipo: 'Novilla' });
    const r = await llamar('admin', 'pronostico_venta', { aretes: ['N1'] });
    expect(r.datos.animales[0].pesoVentaKg).toBe(380);
  });

  it('el costo de alimentar hasta la venta lo ve quien ve plata; el peón no', async () => {
    // 2 pacas a ₡3.600 por día entre 2 cabezas = ₡3.600 por cabeza al día; a E2 le faltan 10 días.
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 300, costoUnitario: 3600 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-01', lineas: [{ insumo: 'Paca', cantidadDiaria: 2 }] });
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: HOY });
    for (const u of ['dueno', 'contador'] as const) {
      const r = await llamar(u, 'pronostico_venta');
      expect(r.datos.zonas.find((z: { zona: string }) => z.zona === 'Estabulado').alimentoHastaVenta).toBe(36000);
      expect(r.texto).toMatch(/₡3\s600 por cabeza al día/);
    }
    for (const args of [{}, { zona: 'Estabulado' }, { aretes: ['E2'] }]) {
      const r = await llamar('peon', 'pronostico_venta', args);
      expect(r.texto).not.toMatch(/₡|Alimento/);
      expect(JSON.stringify(r.datos)).not.toMatch(/alimento/i);
    }
  });

  it('una zona que no existe: error con las zonas que hay', async () => {
    const r = await llamar('peon', 'pronostico_venta', { zona: 'Potrero Lejano' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No encontré la zona Potrero Lejano/);
  });
});

describe('aviso de las 6 a. m.: llegan al peso', () => {
  const avisosDe = async (u: keyof typeof IDS) => (await db.transaccion((tx) => tx.query<{ tipo: string; texto: string }>(
    `select tipo, texto from notificaciones where usuario_id = $1 and tipo = 'llega_al_peso'`, [IDS[u]]))).rows;

  it('le llega al dueño y al administrador, una vez por semana y por zona', async () => {
    await escenario();
    await llamar('dueno', 'configurar_peso_venta', { pesoKg: 450 });
    await ejecutarTareasDiarias(db, HOY);
    await ejecutarTareasDiarias(db, HOY);
    const esperado = [{ tipo: 'llega_al_peso', texto: 'Estabulado: E1 ya está en el peso de venta; E2 llega al peso el 30/12/2026.' }];
    expect(await avisosDe('dueno')).toEqual(esperado);
    expect(await avisosDe('admin')).toEqual(esperado);
    expect(await avisosDe('peon')).toEqual([]);
    expect(await avisosDe('contador')).toEqual([]);
  });

  it('sin peso de venta no hay aviso', async () => {
    await escenario();
    await ejecutarTareasDiarias(db, HOY);
    expect(await avisosDe('dueno')).toEqual([]);
  });
});

describe('días de inventario de los insumos', () => {
  it('con receta del mixer: gasta lo de la receta de hoy aunque haya cambiado a mitad del período', async () => {
    await escenario();
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 300, costoUnitario: 3600 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-01', lineas: [{ insumo: 'Paca', cantidadDiaria: 2 }] });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-15', lineas: [{ insumo: 'Paca', cantidadDiaria: 4 }] });
    await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: HOY });
    const r = await llamar('peon', 'existencias_insumos');
    // 14 días a 2 y 6 a 4: quedan 248. El promedio de 14 días daría 2,86 al día; la receta de hoy dice 4.
    expect(r.datos.insumos[0]).toMatchObject({ insumo: 'Paca', existencia: 248, consumoDiario: 4, fuente: 'receta', diasQueAlcanza: 62, seAcaba: '2027-02-20' });
    expect(r.datos.insumos[0].promedio14).toBeCloseTo(2.86, 2);
    expect(r.texto).toMatch(/4 \(receta del mixer\)/);
    expect(r.texto).toMatch(/62 días \(hasta el 20\/02\/2027\)/);
  });

  it('el umbral del aviso de cada insumo se puede cambiar', async () => {
    // Sal: 20 kg y salen 14 en los últimos 14 días → 1 kg al día, quedan 6: alcanza 6 días (menos de 7: avisa).
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Sal', unidad: 'kg', fecha: '2026-12-01', cantidad: 20, costoUnitario: 500 });
    await llamar('admin', 'registrar_salida_insumo', { insumo: 'Sal', fecha: '2026-12-10', cantidad: 14 });
    const bajo = async () => (await llamar('admin', 'avisos')).datos.avisos.filter((a: { tipo: string }) => a.tipo === 'insumo_bajo').length;
    expect(await bajo()).toBe(1);
    const r = await llamar('admin', 'configurar_aviso_insumo', { avisoDias: 5, insumo: 'sal' });
    expect(r.texto).toMatch(/cuando Sal alcance para menos de 5 días/);
    expect(await bajo()).toBe(0);
    expect((await llamar('peon', 'ver_perfil_empresa')).texto).toMatch(/Aviso de insumos: menos de 5 días/);
    expect(await herramientasDe(db, 'peon')).not.toContain('configurar_aviso_insumo');
  });

  it('un insumo que no existe: error y no cambia nada', async () => {
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Sal', unidad: 'kg', fecha: '2026-12-01', cantidad: 20 });
    const r = await llamar('dueno', 'configurar_aviso_insumo', { avisoDias: 3, insumo: 'Melaza' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No encontré el insumo Melaza, así que no guardé nada\. Insumos: Sal/);
  });
});

describe('punto de partida del ritmo (segunda revisión)', () => {
  const ENERO = '2027-01-23';

  it('un animal de cargar_inventario con fecha de ingreso vieja: el ritmo se mide desde el día en que se cargó', async () => {
    // Entró a la finca el 01/09/2026, se cargó el 24/12/2026 con 401 kg y se pesó 433 kg el 22/01/2027: 32 kg en 29 días.
    // Desde el ingreso daría 0,22 kg/día y llegaría a los 450 kg en más de dos meses.
    const carga = await llamar('admin', 'cargar_inventario', {
      zona: 'Estabulado', fechaIngreso: '2026-09-01', animales: [{ arete: 'C1', tipo: 'Novillo', pesoKg: 401 }],
    }, ENERO);
    expect(carga.error).toBe(false);
    await guardadoEl(db, 'C1', '2026-12-24');
    const c1 = (await db.transaccion((tx) => tx.query<{ id: string }>(`select id from animales where arete = 'C1'`))).rows[0].id;
    await pesar(c1, [['2027-01-22', 433]]);
    await llamar('dueno', 'configurar_peso_venta', { pesoKg: 450, avisoDias: 20 }, ENERO);

    const r = await llamar('admin', 'pronostico_venta', { aretes: ['C1'] }, ENERO);
    const [a] = r.datos.animales;
    expect(a.tendencia).toMatchObject({ kgDia: 1.1, pesas: 2, confianza: 'baja', motivo: 'solo 2 pesas' });
    expect(a).toMatchObject({ estado: 'en_camino', pesoHoyKg: 434.1, dias: 15, fecha: '2027-02-07' });

    // El aviso de las 6 a. m. sale porque llega en menos de 20 días (desde el ingreso no saldría).
    await ejecutarTareasDiarias(db, ENERO);
    expect((await db.transaccion((tx) => tx.query<{ texto: string }>(
      `select texto from notificaciones where usuario_id = $1 and tipo = 'llega_al_peso'`, [IDS.dueno]))).rows)
      .toEqual([{ texto: 'Estabulado: C1 llega al peso el 07/02/2027.' }]);
  });

  it('cargado el mismo día que entró: cuenta desde el ingreso, como siempre', async () => {
    await llamar('admin', 'cargar_inventario', { zona: 'Estabulado', fechaIngreso: '2026-11-20', animales: [{ arete: 'C2', tipo: 'Novillo', pesoKg: 400 }] });
    await guardadoEl(db, 'C2', '2026-11-20');
    const c2 = (await db.transaccion((tx) => tx.query<{ id: string }>(`select id from animales where arete = 'C2'`))).rows[0].id;
    await pesar(c2, [['2026-12-20', 430]]);
    await llamar('dueno', 'configurar_peso_venta', { pesoKg: 450 });
    const [a] = (await llamar('admin', 'pronostico_venta', { aretes: ['C2'] })).datos.animales;
    expect(a.tendencia).toMatchObject({ kgDia: 1, pesas: 2 });
  });

  it('migrados de la app vieja: el peso de su compra, o desde la pesa igual al peso de la ficha', async () => {
    // M1: la ficha trae 380 kg, pero se compró en 300 kg (₡300.000 a ₡1.000/kg) el 01/10/2026; pesa 380 el 15/11: 80 kg en 45 días.
    // M2: la ficha trae su última pesa (350 kg el 15/11); antes pesó 320 el 16/10: 30 kg en 30 días.
    const respaldo: RespaldoGbiv = {
      animales: [
        { id: 'm1', fecha: '2026-10-01', arete: 'M1', tipo: 'Toro', peso: 380, precioKg: 1000, flete: 5000, totalCompra: 305_000 },
        { id: 'm2', fecha: '2026-10-01', arete: 'M2', tipo: 'Toro', peso: 350, precioKg: 1000, totalCompra: 350_000 },
      ],
      ventas: [], gastos: [], defunciones: [],
      pesajes: [
        { id: 'p1', animalId: 'm1', fecha: '2026-11-15', peso: 380 },
        { id: 'p2', animalId: 'm2', fecha: '2026-10-16', peso: 320 },
        { id: 'p3', animalId: 'm2', fecha: '2026-11-15', peso: 350 },
      ],
      ubicaciones: [{ zoneId: 'bajo1', animals: ['m1', 'm2'] }],
    };
    await db.transaccion((tx) => migrarBiv(tx, IDS.biv, respaldo));
    await llamar('dueno', 'configurar_peso_venta', { pesoKg: 500 });
    const r = await llamar('admin', 'pronostico_venta', { aretes: ['M1', 'M2'] });
    const de = (arete: string) => r.datos.animales.find((a: { arete: string }) => a.arete === arete);
    expect(de('M1').tendencia).toMatchObject({ kgDia: 1.78, pesas: 2 }); // desde la ficha: 0 kg/día, «no engorda»
    expect(de('M1').estado).toBe('en_camino');
    expect(de('M2').tendencia).toMatchObject({ kgDia: 1, pesas: 2 }); // sin el ingreso de 350 kg del 01/10
    expect(de('M2').estado).toBe('en_camino');
  });
});
