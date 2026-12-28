import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';
import { llamar as llamarEn } from './ayuda/mcp.js';

// Lo que le pasó o le podía pasar al administrador al escribirle al agente (auditoría del 27-dic-2026).
let db: Db;
const HOY = '2026-12-20';
const llamar = (h: string, args: Record<string, unknown> = {}) => llamarEn(db, 'dueno', h, args, HOY);
const animal = (arete: string, extra: Record<string, unknown> = {}) => ({ arete, tipo: 'Novillo', pesoKg: 250, ...extra });
const cuantos = async () => (await llamar('buscar_animales')).datos.animales.length;

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('receta del mixer', () => {
  const receta = (cantidadDiaria: number, nota?: string) =>
    llamar('cambiar_receta_mixer', { vigenteDesde: HOY, lineas: [{ insumo: 'Coquito', cantidadDiaria }], ...(nota ? { nota } : {}) });
  beforeEach(() => llamar('registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: HOY, cantidad: 500 }));

  it('al corregir la receta del mismo día, la nota vieja no queda pegada a las cantidades nuevas', async () => {
    await receta(91, '26 animales × 3,5 kg = 91 kg');
    await receta(100.1);
    expect((await llamar('receta_mixer')).datos.nota).toBeNull();
    await receta(105, '30 animales × 3,5 kg');
    expect((await llamar('receta_mixer')).datos.nota).toBe('30 animales × 3,5 kg');
  });

  it('avisa que no va a descontar si el estabulado no tiene animales, y calla si los tiene', async () => {
    expect((await receta(91)).texto).toMatch(/no hay animales en el estabulado.*no se descuenta/i);
    await sembrarAnimal(db, { arete: 'E1', zona: 'Estabulado', fecha: '2026-12-01' });
    expect((await receta(91)).texto).not.toMatch(/no se descuenta/i);
  });

  it('si la finca no tiene ninguna zona de tipo estabulado, lo dice', async () => {
    await db.transaccion((tx) => tx.query(`update zonas set tipo = 'corral' where empresa_id = $1 and tipo = 'estabulado'`, [IDS.biv]));
    expect((await receta(91)).texto).toMatch(/ninguna zona.*estabulado/i);
    expect((await llamar('receta_mixer')).texto).toMatch(/ninguna zona.*estabulado/i);
  });
});

describe('fechas', () => {
  it.each([
    ['registrar_compra', { fecha: '2027-01-03', subasta: 'Cañas', zona: 'Bajo 1', animales: [animal('F1', { precioKg: 1500 })] }],
    ['cargar_inventario', { zona: 'Bajo 1', fechaIngreso: '2027-01-03', animales: [animal('F1')] }],
    ['cargar_inventario', { zona: 'Bajo 1', fechaIngreso: HOY, animales: [animal('F1', { fechaIngreso: '2027-01-03' })] }],
    ['registrar_gasto', { fecha: '2026-12-30', categoria: 'combustible', monto: 5000, asignacion: 'general' }],
    ['registrar_entrada_insumo', { insumo: 'Miel', unidad: 'litro', fecha: '2026-12-30', cantidad: 5 }],
  ])('%s no acepta una fecha que no ha llegado', async (h, args) => {
    const r = await llamar(h as string, args as Record<string, unknown>);
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/todavía no ha llegado/);
  });

  it('editar tampoco pone una fecha futura', async () => {
    const id = await sembrarAnimal(db, { arete: 'G1', zona: 'Bajo 1', fecha: '2026-12-01' });
    const r = await llamar('editar_registro', { tabla: 'animales', id, cambios: { fecha_ingreso: '2027-02-01' } });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/todavía no ha llegado/);
  });

  it('una fecha que no existe se dice en español', async () => {
    const r = await llamar('registrar_gasto', { fecha: '2026-11-31', categoria: 'combustible', monto: 5000, asignacion: 'general' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/no existe/);
  });
});

describe('insumos: singular y plural son el mismo', () => {
  it('«Paca» y «Pacas», «Saco de sal» y «sacos de sal» no se duplican', async () => {
    await llamar('registrar_entrada_insumo', { insumo: 'Pacas', unidad: 'paca', fecha: HOY, cantidad: 10 });
    await llamar('registrar_entrada_insumo', { insumo: 'paca', unidad: 'paca', fecha: HOY, cantidad: 5 });
    await llamar('registrar_entrada_insumo', { insumo: 'Mineral', unidad: 'kg', fecha: HOY, cantidad: 10 });
    await llamar('registrar_entrada_insumo', { insumo: 'minerales', unidad: 'kg', fecha: HOY, cantidad: 5 });
    const { insumos } = (await llamar('existencias_insumos')).datos;
    expect(insumos.map((i: { insumo: string; existencia: number }) => [i.insumo, i.existencia])).toEqual([['Mineral', 15], ['Pacas', 15]]);
  });
});

describe('pesos que no pueden ser', () => {
  it.each([2500, 3])('%s kg no se guarda: pide revisar', async (pesoKg) => {
    const antes = await cuantos();
    for (const r of [
      await llamar('cargar_inventario', { zona: 'Bajo 1', fechaIngreso: HOY, animales: [animal('P1'), animal('P2', { pesoKg })] }),
      await llamar('registrar_compra', { fecha: HOY, subasta: 'Cañas', zona: 'Bajo 1', animales: [animal('P2', { pesoKg, precioKg: 1500 })] }),
    ]) {
      expect(r.error).toBe(true);
      expect(r.texto).toMatch(/P2.*kg/);
    }
    expect(await cuantos()).toBe(antes);
    await sembrarAnimal(db, { arete: 'P3', zona: 'Bajo 1', fecha: '2026-12-01' });
    expect((await llamar('registrar_pesa', { fecha: HOY, pesos: [{ arete: 'P3', pesoKg }] })).error).toBe(true);
  });
});

describe('corregir y borrar', () => {
  it('no deja poner un arete que ya tiene otro animal en finca', async () => {
    const id = await sembrarAnimal(db, { arete: 'H1', zona: 'Bajo 1', fecha: '2026-12-01' });
    await sembrarAnimal(db, { arete: '188000360332', zona: 'Bajo 1', fecha: '2026-12-01' });
    const r = await llamar('editar_registro', { tabla: 'animales', id, cambios: { arete: '188000360332' } });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/ya/);
  });

  it('un valor que la base no acepta no sale en inglés', async () => {
    const id = await sembrarAnimal(db, { arete: 'H2', zona: 'Bajo 1', fecha: '2026-12-01' });
    for (const cambios of [{ peso_ingreso_kg: 'doscientos' }, { fecha_ingreso: 'ayer' }, { tipo: null }]) {
      const r = await llamar('editar_registro', { tabla: 'animales', id, cambios });
      expect(r.error).toBe(true);
      expect(r.texto).not.toMatch(/invalid|syntax|violates|column|constraint/i);
    }
  });

  it('no crea «Sal (saco de 46 kg)» por saco: pide llevarla en kilos', async () => {
    const mal = await llamar('registrar_entrada_insumo', { insumo: 'Sal blanca (saco de 46 kg)', unidad: 'saco', fecha: HOY, cantidad: 2, costoUnitario: 12000 });
    expect(mal.error).toBe(true);
    expect(mal.texto).toContain('«Sal blanca» en kg');
    expect((await llamar('registrar_entrada_insumo', { insumo: 'Sal blanca', unidad: 'kg', fecha: HOY, cantidad: 92, sacos: 2, costoUnitario: 260.87 })).error).toBe(false);
  });

  it('borrar un gasto exige que el monto de la tarjeta sea el de ese gasto', async () => {
    const g = await llamar('registrar_gasto', { fecha: HOY, categoria: 'combustible', monto: 25000, asignacion: 'general' });
    const id = (await db.transaccion((tx) => tx.query<{ id: string }>('select id from gastos where monto = 25000'))).rows[0].id;
    expect(g.error).toBe(false);
    expect((await llamar('eliminar_registro', { tabla: 'gastos', id, descripcion: 'clavos ₡5.000 del 20/12/2026' })).error).toBe(true);
    expect((await llamar('eliminar_registro', { tabla: 'gastos', id })).error).toBe(true);
    expect((await llamar('eliminar_registro', { tabla: 'gastos', id, descripcion: 'clavos ₡5.000, no los ₡25.000' })).error).toBe(true);
    expect((await llamar('eliminar_registro', { tabla: 'gastos', id, descripcion: 'diésel ₡25.000 del 20/12/2026' })).error).toBe(false);
  });

  it('borrar un animal exige que la descripción de la tarjeta sea de ese animal', async () => {
    const id = await sembrarAnimal(db, { arete: 'H3', zona: 'Bajo 1', fecha: '2026-12-01' });
    const otro = await llamar('eliminar_registro', { tabla: 'animales', id, descripcion: 'H9, novillo gris' });
    expect(otro.error).toBe(true);
    expect(otro.texto).toMatch(/H3/);
    for (const descripcion of ['H31, novillo gris', 'H9, novillo (no el H3)', undefined]) {
      expect((await llamar('eliminar_registro', { tabla: 'animales', id, ...(descripcion ? { descripcion } : {}) })).error).toBe(true);
    }
    const bien = await llamar('eliminar_registro', { tabla: 'animales', id, descripcion: 'H3, novillo gris' });
    expect(bien.error).toBe(false);
  });
});
