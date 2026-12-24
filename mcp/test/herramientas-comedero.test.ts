import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, moverEnBase, sembrar, sembrarAnimal } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
const anotar = (u: Usuario, fecha: string, lecturas: Record<string, unknown>[]) => llamar(u, 'anotar_lectura_comedero', { fecha, lecturas });

/** Receta 2 pacas + 50 kg de coquito desde el 1 de diciembre y 4 animales en el Estabulado. */
async function conReceta() {
  await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 300, costoUnitario: 3600 });
  await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-12-01', cantidad: 1000, costoUnitario: 250 });
  expect((await llamar('dueno', 'cambiar_receta_mixer', {
    vigenteDesde: '2026-12-01', lineas: [{ insumo: 'Paca', cantidadDiaria: 2 }, { insumo: 'Coquito', cantidadDiaria: 50 }] })).error).toBe(false);
  for (const arete of ['E1', 'E2', 'E3', 'E4']) {
    const id = await sembrarAnimal(db, { arete, zona: 'Bajo 1', fecha: '2026-11-01' });
    await moverEnBase(db, id, 'Estabulado', '2026-12-01');
  }
}

/** Receta de 50 kg de coquito desde el 1 de diciembre para `cuantos` animales en el Estabulado; devuelve sus ids. */
async function conAnimales(cuantos: number, desde = '2026-12-01'): Promise<string[]> {
  await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: '2026-12-01', cantidad: 3000, costoUnitario: 250 });
  expect((await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-01', lineas: [{ insumo: 'Coquito', cantidadDiaria: 50 }] })).error).toBe(false);
  return entran(cuantos, desde);
}
async function entran(cuantos: number, fecha: string, primero = 1): Promise<string[]> {
  const ids: string[] = [];
  for (let i = primero; i < primero + cuantos; i++) {
    const id = await sembrarAnimal(db, { arete: `C${i}`, zona: 'Bajo 1', fecha: '2026-11-01' });
    await moverEnBase(db, id, 'Estabulado', fecha);
    ids.push(id);
  }
  return ids;
}

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('lectura de comedero', () => {
  it('la anotan el dueño y el administrador; el contador y el peón solo la ven', async () => {
    for (const u of ['dueno', 'admin'] as const) expect(await herramientasDe(db, u)).toEqual(expect.arrayContaining(['anotar_lectura_comedero', 'lecturas_comedero']));
    for (const u of ['contador', 'peon'] as const) {
      const suyas = await herramientasDe(db, u);
      expect(suyas).toContain('lecturas_comedero');
      expect(suyas).not.toContain('anotar_lectura_comedero');
    }
  });

  it('vacío 3 días seguidos: sugiere subir 5 % con la cantidad de cada insumo, sin cambiar la receta', async () => {
    await conReceta();
    await anotar('admin', '2026-12-18', [{ lectura: 'vacio' }]);
    await anotar('admin', '2026-12-19', [{ lectura: 'vacio' }]);
    const r = await anotar('admin', HOY, [{ zona: 'estabulado', lectura: 'vacio', nota: 'lamido' }]);
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/Comedero del 20\/12\/2026/);
    expect(r.texto).toMatch(/Sugerencia: subir la receta del mixer 5 %/);
    expect(r.texto).toMatch(/\| Coquito \| 50 kg \| 52,5 kg \| \+2,5 kg \|/);
    expect(r.texto).toMatch(/\| Paca \| 2 paca \| 2,1 paca \| \+0,1 paca \|/);
    expect(r.datos.sugerencia).toMatchObject({ estado: 'listo', cabezas: 4, sugerencia: { tipo: 'subir', pct: 5 } });
    // La receta sigue igual.
    const receta = await llamar('dueno', 'receta_mixer');
    expect(receta.datos.lineas.map((l: { cantidadDiaria: number }) => l.cantidadDiaria)).toEqual([50, 2]);
  });

  it('el peón ve las lecturas y la sugerencia, sin plata', async () => {
    await conReceta();
    await anotar('dueno', '2026-12-19', [{ lectura: 'sobra', sobraPct: 20 }]);
    await anotar('dueno', HOY, [{ lectura: 'sobra', sobraPct: 30 }]);
    const r = await llamar('peon', 'lecturas_comedero');
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/\| 20\/12\/2026 \| con sobra \(30 %\) \|/);
    expect(r.texto).toMatch(/Sugerencia: bajar la receta del mixer 10 %/);
    expect(r.texto).toMatch(/45 kg/);
    expect(r.texto).not.toMatch(/₡|CRC|colones/);
  });

  it('una por zona y por día: la segunda del mismo día reemplaza a la primera y lo dice', async () => {
    await conReceta();
    await anotar('admin', HOY, [{ lectura: 'sobra', sobraPct: 25 }]);
    const r = await anotar('dueno', HOY, [{ lectura: 'justo' }]);
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/Reemplacé la lectura que ya había de ese día: Estabulado \(antes: con sobra \(25 %\)\)/);
    expect(r.datos.reemplazadas).toBe(1);
    const filas = await db.transaccion(async (tx) => (await tx.query<{ lectura: string; sobra_pct: number | null }>(
      `select lectura, sobra_pct from lecturas_comedero`)).rows);
    expect(filas).toEqual([{ lectura: 'justo', sobra_pct: null }]);
    const huella = await db.transaccion(async (tx) => (await tx.query<{ accion: string }>(
      `select accion from auditoria where tabla = 'lecturas_comedero' order by id`)).rows.map((f) => f.accion));
    expect(huella).toEqual(['INSERT', 'UPDATE']);
  });

  it('rechaza: fecha futura, zona que no es del estabulado, zona repetida, vacío con sobra', async () => {
    await conReceta();
    expect((await anotar('admin', '2026-12-21', [{ lectura: 'vacio' }])).texto).toMatch(/fecha es futura/);
    expect((await anotar('admin', HOY, [{ zona: 'Bajo 1', lectura: 'vacio' }])).texto).toMatch(/Bajo 1 no es del estabulado/);
    expect((await anotar('admin', HOY, [{ zona: 'Lejos', lectura: 'vacio' }])).texto).toMatch(/No encontré la zona Lejos/);
    expect((await anotar('admin', HOY, [{ lectura: 'vacio' }, { zona: 'Estabulado', lectura: 'justo' }])).texto).toMatch(/viene dos veces/);
    expect((await anotar('admin', HOY, [{ lectura: 'vacio', sobraPct: 10 }])).texto).toMatch(/quedó vacío, no sobró nada/);
    expect(await db.transaccion(async (tx) => (await tx.query(`select 1 from lecturas_comedero`)).rows.length)).toBe(0);
  });

  it('con varias zonas de estabulado hay que decir cuál, y se anotan juntas en una tarjeta', async () => {
    await conReceta();
    await db.transaccion((tx) => tx.query(`insert into zonas (empresa_id, nombre, tipo) values ($1, 'Estabulado Sur', 'estabulado')`, [IDS.biv]));
    expect((await anotar('admin', HOY, [{ lectura: 'vacio' }])).texto).toMatch(/Hay 2 zonas de estabulado \(Estabulado, Estabulado Sur\)/);
    const r = await anotar('admin', HOY, [{ zona: 'Estabulado', lectura: 'vacio' }, { zona: 'estabulado sur', lectura: 'sobra' }]);
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/no quedaron igual/);
    const l = await llamar('contador', 'lecturas_comedero');
    expect(l.texto).toMatch(/\| Fecha \| Estabulado \| Estabulado Sur \|/);
    expect(l.texto).toMatch(/\| 20\/12\/2026 \| vacío \| con sobra \|/);
  });

  it('sin receta o sin animales lo dice en vez de sugerir; sin estabulado, también', async () => {
    let r = await anotar('admin', HOY, [{ lectura: 'vacio' }]);
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/No hay receta del mixer vigente/);
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-12-01', cantidad: 300 });
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: '2026-12-01', lineas: [{ insumo: 'Paca', cantidadDiaria: 2 }] });
    r = await llamar('peon', 'lecturas_comedero');
    expect(r.texto).toMatch(/no hay animales en el estabulado/);
    expect(r.texto).toMatch(/\| 20\/12\/2026 \| vacío \|/);
    await db.transaccion((tx) => tx.query(`update zonas set tipo = 'corral' where empresa_id = $1 and nombre = 'Estabulado'`, [IDS.biv]));
    expect((await llamar('peon', 'lecturas_comedero')).texto).toMatch(/no tiene zonas de estabulado/);
    expect((await anotar('admin', HOY, [{ lectura: 'vacio' }])).texto).toMatch(/no tiene zonas de estabulado/);
  });

  it('sin lecturas recientes pide la de hoy', async () => {
    await conReceta();
    await anotar('admin', '2026-12-15', [{ lectura: 'vacio' }]);
    const r = await llamar('dueno', 'lecturas_comedero', { dias: 4 });
    expect(r.texto).toMatch(/No hay lecturas del comedero en los últimos 4 días/);
    expect(r.texto).toMatch(/La última lectura es del 15\/12\/2026: anote la de hoy/);
  });

  it('entran animales a mitad de la receta: primero sugiere ajustar por cabeza (10 → 20), no 5 %', async () => {
    await conAnimales(10);
    await entran(10, '2026-12-17', 11);
    for (const f of ['2026-12-18', '2026-12-19']) await anotar('admin', f, [{ lectura: 'vacio' }]);
    const r = await anotar('admin', HOY, [{ lectura: 'vacio' }]);
    expect(r.texto).toMatch(/Sugerencia: subir la receta del mixer por cabeza, de 10 a 20 cabezas/);
    expect(r.texto).toMatch(/empezó con 10 cabezas y hoy hay 20/);
    expect(r.texto).toMatch(/\| Coquito \| 50 kg \| 100 kg \| \+50 kg \|/);
    expect(r.datos.sugerencia).toMatchObject({ cabezas: 20, cabezasReceta: 10, sugerencia: { tipo: 'por_cabeza', factor: 2 } });
    // Con la receta ajustada (desde hoy), vuelve a contar el comedero desde ahí.
    await llamar('dueno', 'cambiar_receta_mixer', { vigenteDesde: HOY, lineas: [{ insumo: 'Coquito', cantidadDiaria: 100 }] });
    const despues = await llamar('dueno', 'lecturas_comedero');
    expect(despues.texto).toMatch(/Mantener la receta\.\*\* La receta empezó el 20\/12\/2026/);
  });

  it('se venden animales: sugiere bajar por cabeza (20 → 10)', async () => {
    const ids = await conAnimales(20);
    for (const id of ids.slice(0, 10)) await moverEnBase(db, id, null, '2026-12-15');
    await anotar('admin', '2026-12-19', [{ lectura: 'sobra', sobraPct: 30 }]);
    const r = await anotar('admin', HOY, [{ lectura: 'sobra', sobraPct: 30 }]);
    expect(r.texto).toMatch(/Sugerencia: bajar la receta del mixer por cabeza, de 20 a 10 cabezas/);
    expect(r.texto).toMatch(/\| Coquito \| 50 kg \| 25 kg \| -25 kg \|/);
  });

  it('sale un animal (50 → 49) y el comedero sigue vacío: sugiere subir 5 %, no bajar por cabeza', async () => {
    const ids = await conAnimales(50);
    await moverEnBase(db, ids[0], null, '2026-12-15');
    for (const f of ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']) await anotar('admin', f, [{ lectura: 'vacio' }]);
    const r = await anotar('admin', HOY, [{ lectura: 'vacio' }]);
    expect(r.datos.sugerencia).toMatchObject({ cabezas: 49, cabezasReceta: 50, sugerencia: { tipo: 'subir', pct: 5, diasSeguidos: 5 } });
    expect(r.texto).toMatch(/Sugerencia: subir la receta del mixer 5 %/);
    expect(r.texto).toMatch(/hoy hay 49 \(2 % menos\); es menos de 5 %/);
    expect(r.texto).toMatch(/\| Coquito \| 50 kg \| 52,5 kg \| \+2,5 kg \|/);
  });

  it('la racha se corta el día en que cambia el número de cabezas', async () => {
    // La receta empezó con 4 y hoy hay 4, pero el 18 hubo 6 (dos se fueron el 19): la lectura del 19 midió a 6.
    await conReceta();
    const [a, b] = await entran(2, '2026-12-18', 50);
    for (const id of [a, b]) await moverEnBase(db, id, null, '2026-12-19');
    for (const f of ['2026-12-17', '2026-12-18', '2026-12-19']) await anotar('admin', f, [{ lectura: 'vacio' }]);
    const r = await anotar('admin', HOY, [{ lectura: 'vacio' }]);
    expect(r.datos.sugerencia.sugerencia).toMatchObject({ tipo: 'mantener', diasSeguidos: 1 });
    expect(r.texto).toMatch(/desde que cambió el número de animales/);
  });

  it('un día con la mezcla anulada no cuenta como vacío', async () => {
    await conReceta();
    expect((await llamar('dueno', 'aplicar_recetas_pendientes')).error).toBe(false);
    expect((await llamar('dueno', 'anular_mezcla', { fecha: '2026-12-19' })).error).toBe(false);
    for (const f of ['2026-12-17', '2026-12-18', '2026-12-19']) await anotar('admin', f, [{ lectura: 'vacio' }]);
    const r = await anotar('admin', HOY, [{ lectura: 'vacio' }]);
    expect(r.texto).toMatch(/La mezcla del 19\/12\/2026 está anulada: la lectura del 20\/12\/2026 no dice cómo comen/);
    expect(r.texto).not.toMatch(/Sugerencia: subir/);
  });

  it('sobra con menos de 5 % es «justo»: no se acepta', async () => {
    await conReceta();
    const r = await anotar('admin', HOY, [{ lectura: 'sobra', sobraPct: 2 }]);
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/sobró menos de 5 %: eso es «justo»/);
    expect((await anotar('admin', HOY, [{ lectura: 'sobra', sobraPct: 5 }])).error).toBe(false);
  });

  it('un estabulado inactivo no cuenta, igual que en el teléfono', async () => {
    await conReceta();
    await db.transaccion((tx) => tx.query(`insert into zonas (empresa_id, nombre, tipo, activa) values ($1, 'Estabulado Viejo', 'estabulado', false)`, [IDS.biv]));
    // Con una sola activa no hace falta decir cuál.
    expect((await anotar('admin', HOY, [{ lectura: 'justo' }])).error).toBe(false);
    expect((await anotar('admin', HOY, [{ zona: 'Estabulado Viejo', lectura: 'vacio' }])).texto).toMatch(/Estabulado Viejo está inactiva/);
    await db.transaccion((tx) => tx.query(`update zonas set activa = false where empresa_id = $1 and nombre = 'Estabulado'`, [IDS.biv]));
    expect((await llamar('peon', 'lecturas_comedero')).texto).toMatch(/no tiene zonas de estabulado/);
  });

  it('con editar_registro, los valores que la herramienta no acepta salen en español; pasar a vacío borra lo que sobró', async () => {
    await conReceta();
    await anotar('admin', HOY, [{ lectura: 'sobra', sobraPct: 25 }]);
    const id = await db.transaccion(async (tx) => (await tx.query<{ id: string }>(`select id from lecturas_comedero`)).rows[0].id);
    const editar = (cambios: Record<string, unknown>) => llamar('admin', 'editar_registro', { tabla: 'lecturas_comedero', id, cambios });
    let r = await editar({ lectura: 'vacio', sobra_pct: 20 });
    expect(r.error).toBe(true);
    expect(r.texto).toBe('Si el comedero quedó vacío, no sobró nada: revise la lectura. No se guardó nada.');
    r = await editar({ fecha: '2026-12-25' });
    expect(r.texto).toBe('La fecha de la lectura es futura. No se guardó nada.');
    r = await editar({ sobra_pct: 2 });
    expect(r.texto).toBe('Si sobró menos de 5 %, eso es «justo» (migajas o una capa delgada), no sobra. No se guardó nada.');
    r = await editar({ lectura: 'vacio' });
    expect(r.error).toBe(false);
    expect(await db.transaccion(async (tx) => (await tx.query(`select lectura, sobra_pct from lecturas_comedero`)).rows)).toEqual([{ lectura: 'vacio', sobra_pct: null }]);
  });

  it('sin la migración (la tabla no existe), el error sale en español y no se guarda nada', async () => {
    await conReceta();
    await db.transaccion((tx) => tx.query(`drop table lecturas_comedero cascade`));
    const r = await anotar('admin', HOY, [{ lectura: 'vacio' }]);
    expect(r.error).toBe(true);
    expect(r.texto).toBe('Esto todavía no está listo en el servidor: falta actualizar la base de datos. No se guardó nada.');
  });

  it('se corrige y se borra con editar_registro y eliminar_registro, y cuenta en quién anotó qué', async () => {
    await conReceta();
    const r = await anotar('admin', HOY, [{ lectura: 'sobra' }]);
    const id = await db.transaccion(async (tx) => (await tx.query<{ id: string }>(`select id from lecturas_comedero`)).rows[0].id);
    expect((await llamar('admin', 'editar_registro', { tabla: 'lecturas_comedero', id, cambios: { lectura: 'justo' } })).error).toBe(false);
    // La auditoría lleva la hora real: se corre al día de la prueba, guardando la distancia entre las dos acciones.
    await db.transaccion((tx) => tx.query(`update auditoria set en = '2026-12-20T15:00:00Z'::timestamptz
      + (en - (select min(en) from auditoria where tabla = 'lecturas_comedero')) where tabla = 'lecturas_comedero'`));
    const act = await llamar('dueno', 'actividad_usuarios');
    expect(act.texto).toContain('| Administrador (admin@prueba.cr) | 2 | 1 lectura de comedero, cambió 1 lectura de comedero | 20/12/2026 |');
    expect((await llamar('admin', 'eliminar_registro', { tabla: 'lecturas_comedero', id })).error).toBe(false);
    expect(r.error).toBe(false);
    expect(await db.transaccion(async (tx) => (await tx.query(`select 1 from lecturas_comedero`)).rows.length)).toBe(0);
  });
});
