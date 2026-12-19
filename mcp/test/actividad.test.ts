import { beforeEach, describe, expect, it } from 'vitest';
import { actividadPorPersona, textoActividadSemanal, textoHecho, textoHechos, type FilaActividad, type PersonaFinca } from '../src/calculos/actividad.js';
import { comoUsuario } from '../src/db/sesion.js';
import { ejecutarResumenSemanal } from '../src/dominio/tareas.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

// Una acción = las filas de una misma transacción (misma persona, mismo momento).
const accion = (usuarioId: string, en: string, ...filas: [string, FilaActividad['accion'], number][]): FilaActividad[] =>
  filas.map(([tabla, a, n]) => ({ usuarioId, en, dia: en.slice(0, 10), tabla, accion: a, filas: n }));
const PERSONAS: PersonaFinca[] = [
  { usuarioId: 'd', rol: 'dueno', email: 'd@finca.cr' },
  { usuarioId: 'a', rol: 'administrador', email: 'a@finca.cr' },
  { usuarioId: 'p', rol: 'peon', email: 'p@finca.cr' },
];

describe('cálculo de la actividad por persona', () => {
  it('una acción cuenta una vez, por lo principal: la muerte (no el animal que cambió ni el movimiento)', () => {
    const [a] = actividadPorPersona(accion('a', '2026-11-18 10:00', ['defunciones', 'INSERT', 1], ['animales', 'UPDATE', 1], ['movimientos', 'INSERT', 1]), PERSONAS);
    expect(a).toMatchObject({ usuarioId: 'a', acciones: 1, ultimoDia: '2026-11-18' });
    expect(textoHechos(a)).toBe('1 muerte');
  });

  it('el tratamiento manda sobre el medicamento que se guardó en la lista; al cambiar solo los días, manda el medicamento', () => {
    const lista = actividadPorPersona([
      ...accion('a', '2026-11-16 09:00', ['medicamentos', 'INSERT', 1], ['tratamientos', 'INSERT', 3]),
      ...accion('d', '2026-11-17 09:00', ['medicamentos', 'UPDATE', 1], ['tratamientos', 'UPDATE', 2]),
    ], PERSONAS);
    expect(textoHechos(lista.find((x) => x.usuarioId === 'a')!)).toBe('3 tratamientos');
    expect(textoHechos(lista.find((x) => x.usuarioId === 'd')!)).toBe('cambió 1 medicamento');
  });

  it('al borrar un animal, lo que se borró con él no cuenta aparte', () => {
    const [a] = actividadPorPersona(accion('a', '2026-11-18 10:00',
      ['tratamientos', 'DELETE', 2], ['pesaje_lineas', 'DELETE', 3], ['defunciones', 'DELETE', 1], ['animales', 'DELETE', 1]), PERSONAS);
    expect(textoHechos(a)).toBe('borró 1 animal');
  });

  it('borrar una venta es «borró 1 venta» (no el movimiento que la devuelve a la zona); rehacer la receta del día es cambiarla', () => {
    const lista = actividadPorPersona([
      ...accion('a', '2026-11-18 10:00', ['movimientos', 'DELETE', 1], ['ventas', 'DELETE', 1], ['animales', 'UPDATE', 1]),
      ...accion('d', '2026-11-18 11:00', ['receta_lineas', 'DELETE', 3], ['receta_lineas', 'INSERT', 4], ['mezclas', 'UPDATE', 2]),
      ...accion('d', '2026-11-18 12:00', ['recetas', 'INSERT', 1], ['receta_lineas', 'INSERT', 4]),
    ], PERSONAS);
    expect(textoHechos(lista.find((x) => x.usuarioId === 'a')!)).toBe('borró 1 venta');
    expect(textoHechos(lista.find((x) => x.usuarioId === 'd')!)).toBe('1 receta del mixer, cambió 1 receta del mixer');
  });

  it('pesas, compras y lotes de venta dicen cuántos animales llevaban', () => {
    const [a] = actividadPorPersona([
      ...accion('a', '2026-11-15 07:00', ['pesajes', 'INSERT', 1], ['pesaje_lineas', 'INSERT', 12]),
      ...accion('a', '2026-11-16 07:00', ['pesajes', 'INSERT', 1], ['pesaje_lineas', 'INSERT', 8]),
      ...accion('a', '2026-11-17 07:00', ['compras', 'INSERT', 1], ['compra_lineas', 'INSERT', 1], ['animales', 'INSERT', 1], ['movimientos', 'INSERT', 1]),
    ], PERSONAS);
    expect(a.acciones).toBe(3);
    expect(textoHechos(a)).toBe('2 pesas (20 animales), 1 compra de ganado (1 animal)');
  });

  it('salen todos los miembros, aunque no hayan hecho nada, y quien ya no está; primero los que más hicieron', () => {
    const lista = actividadPorPersona([
      ...accion('x', '2026-11-15 07:00', ['gastos', 'INSERT', 1]),
      ...accion('a', '2026-11-15 08:00', ['gastos', 'INSERT', 1]),
      ...accion('a', '2026-11-16 08:00', ['notas', 'INSERT', 1]),
    ], PERSONAS);
    expect(lista.map((p) => [p.usuarioId, p.rol, p.acciones])).toEqual([['a', 'administrador', 2], ['x', null, 1], ['d', 'dueno', 0], ['p', 'peon', 0]]);
    expect(textoHechos(lista[3])).toBe('nada anotado');
  });

  it('el resumen corto dice «y N cosas más» y nombra a cada persona por su puesto y correo', () => {
    const lista = actividadPorPersona([
      ...accion('a', '1', ['gastos', 'INSERT', 3]), ...accion('a', '2', ['notas', 'INSERT', 2]), ...accion('a', '3', ['zonas', 'INSERT', 1]),
      ...accion('a', '4', ['tratamientos', 'INSERT', 1]), ...accion('a', '5', ['hallazgos', 'INSERT', 1]), ...accion('a', '6', ['gastos', 'UPDATE', 1]),
    ].map((f) => ({ ...f, dia: '2026-11-16' })), PERSONAS.slice(0, 2));
    expect(textoActividadSemanal(lista, '2026-11-16', '2026-11-22')).toBe(
      'Quién anotó qué del 16/11/2026 al 22/11/2026: Administrador (a@finca.cr): 3 gastos, 2 notas, 1 hallazgo, 1 tratamiento y 2 cosas más. '
      + 'Dueño (d@finca.cr): nada anotado.');
    expect(textoHecho({ tabla: 'tabla_nueva', accion: 'UPDATE', veces: 1, registros: 2, animales: 0 })).toBe('cambió 2 tabla nueva');
    expect(textoHecho({ tabla: 'documentos', accion: 'INSERT', veces: 11, registros: 11, animales: 0 })).toBe('11 fotos o documentos');
  });
});

let db: Db;
const HOY = '2026-11-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
const filas = async <T>(sql: string, params: unknown[] = []) => db.transaccion(async (tx) => (await tx.query<T>(sql, params)).rows);
/**
 * La auditoría guarda la hora real (now()). Para probar por días, lo recién hecho (todo lo posterior a diciembre de 2026)
 * pasa al día que diga la prueba, con su misma hora del día: cada acción sigue siendo un momento distinto.
 */
const alDia = (dia: string) => filas(
  `update auditoria set en = ($1::date + (en at time zone 'America/Costa_Rica')::time) at time zone 'America/Costa_Rica'
    where en > timestamptz '2026-12-01 00:00-06'`, [dia]);

describe('actividad en la finca', () => {
  beforeEach(async () => {
    db = await crearDbPrueba();
    await sembrar(db);
    await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-01', subasta: 'Kiko Alfaro', numeroFactura: 'KA-1', zona: 'Bajo 1',
      animales: ['5560', '5561', '5562'].map((arete) => ({ arete, tipo: 'Toro', pesoKg: 300, precioKg: 1500 })),
    }, '2026-11-01');
    await alDia('2026-11-14');
    await llamar('admin', 'registrar_pesa', { fecha: '2026-11-15', pesos: [{ arete: '5560', pesoKg: 320 }, { arete: '5561', pesoKg: 310 }, { arete: '5562', pesoKg: 305 }] }, '2026-11-15');
    await alDia('2026-11-15');
    await llamar('admin', 'registrar_tratamiento', {
      fecha: '2026-11-16', aplicaciones: [{ aretes: ['5560', '5561'], productos: [{ producto: 'Ivermectina', cantidad: 6, retiroDias: 35 }] }] }, '2026-11-16');
    await llamar('admin', 'registrar_gasto', { fecha: '2026-11-16', categoria: 'veterinario', monto: 15000, asignacion: 'general' }, '2026-11-16');
    await alDia('2026-11-16');
    await llamar('dueno2', 'registrar_gasto', { fecha: '2026-11-17', categoria: 'combustible', monto: 9000, asignacion: 'general' }, '2026-11-17');
    await alDia('2026-11-17');
    await llamar('admin', 'registrar_muerte', { arete: '5562', fecha: '2026-11-18', motivo: 'Picadura' }, '2026-11-18');
    await alDia('2026-11-18');
    await llamar('dueno', 'configurar_medicamento', { producto: 'Ivermectina', retiroDias: 40 }, '2026-11-19');
    await alDia('2026-11-19');
  });

  it('el dueño ve qué hizo cada uno en los últimos 7 días, también quien no anotó nada', async () => {
    const r = await llamar('dueno', 'actividad_usuarios');
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/^Actividad del 14\/11\/2026 al 20\/11\/2026:/);
    const personas = r.datos.personas as { email: string; rol: string; acciones: number; ultimoDia: string | null }[];
    expect(personas.map((p) => [p.email, p.acciones, p.ultimoDia])).toEqual([
      ['admin@prueba.cr', 4, '2026-11-18'], ['dueno@prueba.cr', 2, '2026-11-19'], ['contador@prueba.cr', 0, null], ['peon@prueba.cr', 0, null]]);
    expect(r.texto).toContain('| Administrador (admin@prueba.cr) | 4 | 2 tratamientos, 1 muerte, 1 gasto, 1 pesa (3 animales) | 18/11/2026 |');
    expect(r.texto).toContain('| Usted (dueno@prueba.cr) | 2 | 1 compra de ganado (3 animales), cambió 1 medicamento | 19/11/2026 |');
    expect(r.texto).toContain('| Peón (peon@prueba.cr) | 0 | nada anotado | — |');
    // Lo de la otra finca no aparece.
    expect(r.texto).not.toMatch(/dueno2/);
  });

  it('se puede pedir otro período; las fechas al revés o más de un año no', async () => {
    const r = await llamar('dueno', 'actividad_usuarios', { desde: '2026-11-16', hasta: '2026-11-16' });
    expect(r.texto).toContain('| Administrador (admin@prueba.cr) | 2 | 2 tratamientos, 1 gasto | 16/11/2026 |');
    expect(r.texto).toContain('| Usted (dueno@prueba.cr) | 0 | nada anotado | — |');
    const alReves = await llamar('dueno', 'actividad_usuarios', { desde: '2026-11-20', hasta: '2026-11-10' });
    expect(alReves).toMatchObject({ error: true, texto: expect.stringMatching(/Revise las fechas: el 20\/11\/2026 es después del 10\/11\/2026/) });
    expect((await llamar('dueno', 'actividad_usuarios', { desde: '2025-01-01' })).texto).toMatch(/como máximo un año/);
  });

  it('solo el dueño la tiene; la auditoría no la lee nadie más ni directo en la base', async () => {
    expect(await herramientasDe(db, 'dueno')).toContain('actividad_usuarios');
    for (const u of ['admin', 'contador', 'peon'] as const) expect(await herramientasDe(db, u)).not.toContain('actividad_usuarios');
    const vistas = await comoUsuario(db, { usuarioId: IDS.admin, canal: 'app' }, async (tx) => (await tx.query(`select 1 from auditoria`)).rows.length);
    expect(vistas).toBe(0);
  });

  it('los días son de Costa Rica: lo de las 11:30 p. m. cuenta para ese día, no para el siguiente', async () => {
    // El cambio del medicamento (dueño) pasa a las 23:30 del 19/11 en Costa Rica, que ya es el 20/11 en UTC.
    // Se mueve la transacción entera (el medicamento y los tratamientos que ajustó): es una sola acción.
    await filas(`update auditoria set en = timestamptz '2026-11-19 23:30:00-06'
                  where en = (select en from auditoria where tabla = 'medicamentos' and accion = 'UPDATE')`);
    const dia19 = await llamar('dueno', 'actividad_usuarios', { desde: '2026-11-19', hasta: '2026-11-19' });
    expect(dia19.texto).toContain('| Usted (dueno@prueba.cr) | 1 | cambió 1 medicamento | 19/11/2026 |');
    const dia20 = await llamar('dueno', 'actividad_usuarios', { desde: '2026-11-20', hasta: '2026-11-20' });
    expect(dia20.texto).toContain('| Usted (dueno@prueba.cr) | 0 | nada anotado | — |');
  });

  it('quien ya no está en la finca sigue saliendo con lo que hizo', async () => {
    await filas(`delete from miembros where usuario_id = $1`, [IDS.admin]);
    const r = await llamar('dueno', 'actividad_usuarios');
    expect(r.texto).toContain('| Ya no está en la finca (admin@prueba.cr) | 4 |');
  });

  it('el resumen del lunes le dice al dueño quién anotó qué en la semana anterior (sin contar hoy)', async () => {
    await llamar('peon', 'buscar_animales', {}, '2026-11-23');
    await ejecutarResumenSemanal(db, '2026-11-23');
    const notis = await filas<{ usuario_id: string; texto: string }>(`select usuario_id, texto from notificaciones where tipo = 'resumen_semanal'`);
    const biv = notis.find((n) => n.usuario_id === IDS.dueno)!;
    expect(biv.texto).toContain('Quién anotó qué del 16/11/2026 al 22/11/2026: Administrador (admin@prueba.cr): 2 tratamientos, 1 muerte, 1 gasto. '
      + 'Dueño (dueno@prueba.cr): cambió 1 medicamento. Contador (contador@prueba.cr): nada anotado. Peón (peon@prueba.cr): nada anotado.');
    // La pesa (15/11) y la compra (14/11) quedaron fuera de la semana. Solo los dueños lo reciben, cada uno lo de su finca.
    expect(biv.texto).not.toMatch(/pesa \(|compra de ganado/);
    expect(notis.map((n) => n.usuario_id).sort()).toEqual([IDS.dueno, IDS.dueno2].sort());
    expect(notis.find((n) => n.usuario_id === IDS.dueno2)!.texto).toContain('Dueño (dueno2@prueba.cr): 1 gasto.');
  });
});
