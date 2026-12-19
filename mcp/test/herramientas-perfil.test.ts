import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, sembrar } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}) => llamarEn(db, u, h, args, '2026-11-24');

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('perfil de la finca', () => {
  it('el peón ve el perfil con sus zonas y sin montos', async () => {
    const r = await llamar('peon', 'ver_perfil_empresa');
    expect(r.error).toBe(false);
    expect(r.datos).toMatchObject({ nombre: 'BIV', region: 'pacifico_norte', canton: 'Cañas' });
    expect(r.datos.zonas).toHaveLength(12);
    expect(r.datos.zonas.find((z: { nombre: string }) => z.nombre === 'Estabulado')).toMatchObject({ tipo: 'estabulado' });
    expect(r.texto).not.toMatch(/₡/);
  });

  it('el dueño actualiza el perfil; el administrador no recibe esa herramienta', async () => {
    const r = await llamar('dueno', 'actualizar_perfil_empresa', { canton: 'Bagaces', perfil: 'Engorde de novillos; compra en Cañas y Upala.' });
    expect(r.error).toBe(false);
    expect((await llamar('peon', 'ver_perfil_empresa')).datos).toMatchObject({ canton: 'Bagaces', perfil: 'Engorde de novillos; compra en Cañas y Upala.' });
    // La base solo deja al dueño (empresas_editar): si el administrador la recibiera, su cambio se perdería.
    expect(await herramientasDe(db, 'admin')).not.toContain('actualizar_perfil_empresa');
    expect(await herramientasDe(db, 'contador')).not.toContain('actualizar_perfil_empresa');
    expect(await herramientasDe(db, 'dueno')).toContain('actualizar_perfil_empresa');
  });

  it('crear una zona nueva la deja en el estado de zonas', async () => {
    const r = await llamar('admin', 'crear_zona', { nombre: 'Potrero Nuevo', tipo: 'potrero', hectareas: 4.5, pasto: 'Brachiaria', descansoSecaDias: 40 });
    expect(r.error).toBe(false);
    const zonas = (await llamar('peon', 'estado_zonas')).datos.zonas;
    expect(zonas.find((z: { zona: string }) => z.zona === 'Potrero Nuevo')).toMatchObject({ tipo: 'potrero' });
    expect(await herramientasDe(db, 'peon')).not.toContain('crear_zona');
  });

  it('una zona con un nombre que ya existe (sin importar tildes ni mayúsculas): error', async () => {
    const r = await llamar('admin', 'crear_zona', { nombre: 'bajo 1', tipo: 'potrero' });
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/Ya existe la zona Bajo 1/);
    expect((await llamar('admin', 'crear_zona', { nombre: 'panama afuera', tipo: 'potrero' })).texto).toMatch(/Ya existe la zona Panamá Afuera/);
  });
});
