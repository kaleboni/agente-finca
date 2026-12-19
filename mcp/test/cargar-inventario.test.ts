import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, sembrar } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-03';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}) => llamarEn(db, u, h, args, HOY);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

const DIEZ = Array.from({ length: 10 }, (_, i) => ({ arete: `00158940${i}`, tipo: i < 6 ? 'Torete' : 'Novilla', color: 'gris', pesoKg: 250 + i * 10 }));

describe('el administrador carga el ganado que ya está en la finca', () => {
  it('carga los 10 sin factura y quedan en finca, en su zona', async () => {
    const r = await llamar('admin', 'cargar_inventario', { zona: 'Bajo 1', fechaIngreso: HOY, animales: DIEZ });
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/10 animales cargados en Bajo 1/);
    const g = await llamar('peon', 'identificar_animal', { sexo: 'hembra', pesoKg: 300 });
    expect(g.texto).toMatch(/00-158-9405|00-158-9406/);
    expect((await llamar('admin', 'buscar_animales', { zona: 'Bajo 1', texto: '00-158-94' })).texto).toMatch(/^10 animales/);
  });

  it('no repite un arete que ya está', async () => {
    await llamar('admin', 'cargar_inventario', { zona: 'Bajo 1', fechaIngreso: HOY, animales: DIEZ.slice(0, 1) });
    const r = await llamar('admin', 'cargar_inventario', { zona: 'Bajo 1', fechaIngreso: HOY, animales: [{ ...DIEZ[0], arete: '00 158 9400' }] });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/00-158-9400 ya está en finca/);
  });

  it('el perfil de la finca lo guarda el dueño: al administrador no se le ofrece (la base no le guardaría nada)', async () => {
    expect(await herramientasDe(db, 'admin')).not.toContain('actualizar_perfil_empresa');
    const r = await llamar('dueno', 'actualizar_perfil_empresa', { perfil: 'Engorde; compra en Limonal.' });
    expect(r.error, r.texto).toBe(false);
    expect((await llamar('admin', 'ver_perfil_empresa')).texto).toMatch(/Perfil: Engorde; compra en Limonal\./);
  });

  it('el administrador puede; el peón y el contador no', async () => {
    expect(await herramientasDe(db, 'admin')).toContain('cargar_inventario');
    expect(await herramientasDe(db, 'peon')).not.toContain('cargar_inventario');
    expect(await herramientasDe(db, 'contador')).not.toContain('cargar_inventario');
  });
});
