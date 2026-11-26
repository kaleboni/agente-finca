import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import { almacenDisco, type Almacen } from '../src/documentos/almacen.js';
import { hojasDe } from '../src/documentos/exportaciones.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
import { clienteComo, HOY, type Usuario } from './ayuda/mcp.js';

let db: Db;
let almacen: Almacen;

async function llamar(u: Usuario, h: string, a: Record<string, unknown> = {}) {
  const c = await clienteComo(db, u, HOY, almacen);
  try {
    const r = await c.callTool({ name: h, arguments: a });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { texto: (r.content as { text?: string }[]).map((x) => x.text ?? '').join('\n'), datos: r.structuredContent as any, error: r.isError === true };
  } finally {
    await c.close();
  }
}
const hojas = (tipo: Parameters<typeof hojasDe>[2]) =>
  comoUsuario(db, { usuarioId: IDS.dueno, canal: 'prueba' }, (tx) => hojasDe(tx, IDS.biv, tipo, HOY));
const generados = () => db.transaccion(async (tx) => (await tx.query<{ nombre: string; dinero: boolean; mime: string }>(
  `select nombre, dinero, mime from documentos where origen = 'generado' order by nombre`)).rows);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  almacen = almacenDisco(await mkdtemp(join(tmpdir(), 'export-')));
});

async function sembrarHistoria() {
  await sembrarAnimal(db, { arete: 'T1', zona: 'Bajo 1', precioKg: 1500, pesoKg: 300, fecha: '2026-10-01' });
  await sembrarAnimal(db, { arete: 'T2', zona: 'Bajo 1', precioKg: 1500, pesoKg: 320, fecha: '2026-10-01' });
  await sembrarAnimal(db, { arete: 'V1', zona: 'Bajo 1', precioKg: 1400, pesoKg: 300, fecha: '2026-09-01' });
  await sembrarAnimal(db, { arete: 'M1', zona: 'Bajo 1', precioKg: 1400, pesoKg: 280, fecha: '2026-09-01' });
  await llamar('admin', 'registrar_gasto', { fecha: '2026-11-01', categoria: 'paca', monto: 10000, asignacion: 'general' });
  await llamar('admin', 'crear_lote_venta', { fecha: '2026-11-15', subasta: 'Cañas', comisionPct: 3.5, nLiquidacion: 'L-1', animales: [{ arete: 'V1', pesoKg: 400, precioKg: 1500 }] });
  await llamar('admin', 'registrar_liquidacion_venta', { lote: 'L-1' });
  await llamar('admin', 'registrar_muerte', { arete: 'M1', fecha: '2026-11-20', lugar: 'Bajo 1', motivo: 'Picadura' });
}

describe('hojas de la app vieja', () => {
  it('ingreso: una fila por animal en finca y totales de compra', async () => {
    await sembrarHistoria();
    const [h] = await hojas('ingreso');
    expect(h.nombre).toBe('Registro Ingreso');
    expect(h.encabezados).toEqual(['Fecha Compra', 'Subasta', 'ID', 'Tipo', 'Color', 'Peso (kg)', '₡/Kg', 'Monto Animal', 'Flete', 'Total Compra', 'CD', 'IV', 'Observaciones', 'Estado']);
    expect(h.filas.map((f) => f[2])).toEqual(['T1', 'T2']);
    const totalCompra = await db.transaccion(async (tx) => Number((await tx.query<{ t: string }>(
      `select sum(cl.total_compra) as t from compra_lineas cl join animales a on a.id = cl.animal_id where a.estado = 'en_finca'`)).rows[0].t));
    expect(h.totales![9]).toBe(totalCompra);
    expect(h.filas[0][13]).toBe('En Finca');
  });

  it('ventas: la ganancia neta de cada fila es la del historial de ventas', async () => {
    await sembrarHistoria();
    const [h] = await hojas('ventas');
    expect(h.encabezados.at(-2)).toBe('Ganancia Neta');
    const historial = (await llamar('dueno', 'historial_ventas', { texto: 'V1', agrupar: 'animal' })).datos.ventas[0];
    expect(h.filas[0][2]).toBe('V1');
    expect(h.filas[0][18]).toBe(historial.ganancia);
    expect(h.filas[0][17]).toBe(historial.costos);
  });

  it('gastos: la paca va en su columna y hay resumen por animal', async () => {
    await sembrarHistoria();
    await llamar('admin', 'registrar_gasto', { fecha: '2026-11-02', categoria: 'veterinario', monto: 2000, asignacion: 'animales', aretes: ['T1', 'T2'] });
    const [h] = await hojas('gastos');
    expect(h.filas[1]).toEqual(['02/11/2026', 'T1, T2', 'Veterinario', 0, 0, 0, 2000, 2000]);
    expect(h.filas.filter((f) => f[1] === 'T1' && f[7] === 1000)).toHaveLength(1);
    expect(h.encabezados).toEqual(['Fecha', 'Asignado a', 'Categoría', 'Paca (₡)', 'Alimento (₡)', 'Empleado (₡)', 'Otros (₡)', 'Total (₡)']);
    expect(h.filas[0]).toEqual(['01/11/2026', 'General', 'Paca', 10000, 0, 0, 0, 10000]);
    expect(h.filas.some((f) => f[0] === 'RESUMEN POR ANIMAL')).toBe(true);
  });

  it('defunciones y salidas', async () => {
    await sembrarHistoria();
    const [d] = await hojas('defunciones');
    expect(d.filas.map((f) => f[1])).toEqual(['M1']);
    expect(d.filas[0][9]).toBe('Picadura');
    const [s] = await hojas('salidas');
    expect(s.filas.map((f) => f[4])).toEqual(['V1']);
  });

  it('todo: las cinco hojas, aunque alguna esté vacía', async () => {
    expect((await hojas('todo')).map((h) => h.nombre)).toEqual(['Registro Ingreso', 'Gastos Finca', 'Registro Ventas', 'Registro Salidas', 'Defunciones']);
  });
});

describe('generar_documento', () => {
  it('el dueño saca el Excel completo y queda en Generados', async () => {
    await sembrarHistoria();
    const r = await llamar('dueno', 'generar_documento', { tipo: 'excel_todo' });
    expect(r.error).toBe(false);
    expect(r.datos).toMatchObject({ nombre: 'biv_completo_20261123.xlsx' });
    expect(r.texto).toBe('Listo: biv_completo_20261123.xlsx. Está en Generados.');
    const g = await generados();
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ dinero: true, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const bytes = await almacen.leer(`${IDS.biv}/${r.datos.documentoId}`);
    expect(Array.from(bytes.subarray(0, 2))).toEqual([0x50, 0x4b]);
  });

  it('el peón no saca Excel de ventas', async () => {
    const r = await llamar('peon', 'generar_documento', { tipo: 'excel_ventas' });
    expect(r.error).toBe(true);
    expect(r.texto).toBe('No tiene permiso para ese documento.');
    expect(await generados()).toEqual([]);
  });

  it('sin ventas: lo dice y no guarda nada', async () => {
    const r = await llamar('dueno', 'generar_documento', { tipo: 'excel_ventas' });
    expect(r.texto).toBe('No hay ventas para exportar.');
    expect(await generados()).toEqual([]);
  });
});
