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
