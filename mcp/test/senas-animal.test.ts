import { beforeEach, describe, expect, it } from 'vitest';
import { palabras, raiz } from '../src/calculos/senas.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, sembrar } from './ayuda/db.js';
import { llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-05';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}) => llamarEn(db, u, h, args, HOY);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await llamar('admin', 'registrar_compra', {
    fecha: '2026-11-30', subasta: 'Limonal', zona: 'Bajo 1',
    animales: [
      { arete: '001589413', tipo: 'Torete', color: 'gris', obs: 'orejas rojas', pesoKg: 300, precioKg: 1500 },
      { arete: '001589414', tipo: 'Torete', sexo: 'Macho', raza: 'Brahman', color: 'gris', obs: 'renco de la pata trasera', pesoKg: 310, precioKg: 1500 },
      { arete: '001589415', tipo: 'Torete', color: 'negro', pesoKg: 295, precioKg: 1500 },
      { arete: '001589416', tipo: 'Novilla', sexo: 'Hembra', color: 'hosca', obs: 'preñada, le falta un dedo', pesoKg: 280, precioKg: 1400 },
    ],
  });
  await llamar('admin', 'registrar_compra', {
    fecha: '2026-11-20', subasta: 'Cañas', zona: 'Bajo 1',
    animales: [{ arete: '001589500', tipo: 'Torete', color: 'gris', obs: 'orejas rojas', pesoKg: 420, precioKg: 1500 }],
  });
});

describe('identificar un animal por sus señas', () => {
  it('raíces: rojas, roja y rojo coinciden; se ignoran las palabras vacías', () => {
    expect(raiz('rojas')).toBe(raiz('rojo'));
    expect(palabras('la que tiene las orejas rojas')).toEqual(['orejas', 'rojas']);
  });

  it('filtra como el administrador: subasta y peso, después color, después señas', async () => {
    const amplio = await llamar('peon', 'identificar_animal', { sexo: 'macho', subasta: 'limonal', pesoKg: 300 });
    expect(amplio.texto).toMatch(/3 animales coinciden/);
    expect(amplio.texto).toMatch(/lo que más ayuda es el color: 2 gris, 1 negro/);

    const gris = await llamar('peon', 'identificar_animal', { sexo: 'macho', subasta: 'limonal', descripcion: 'gris' });
    expect(gris.texto).toMatch(/2 animales coinciden/);

    const uno = await llamar('peon', 'identificar_animal', { subasta: 'limonal', descripcion: 'el gris de orejas rojas' });
    expect(uno.texto).toMatch(/Es este: 00-158-9413/);
  });

  it('por la seña sola y por fecha de compra', async () => {
    expect((await llamar('peon', 'identificar_animal', { descripcion: 'aquella que le falta un dedo' })).texto).toMatch(/Es este: 00-158-9416/);
    const r = await llamar('peon', 'identificar_animal', { descripcion: 'gris orejas rojas', compradoHasta: '2026-11-25' });
    expect(r.texto).toMatch(/Es este: 00-158-9500/);
  });

  it('con las observaciones de la factura y el peso de la subasta', async () => {
    expect((await llamar('peon', 'identificar_animal', { sexo: 'macho', descripcion: 'el renco' })).texto).toMatch(/Es este: 00-158-9414/);
    expect((await llamar('peon', 'identificar_animal', { descripcion: 'la preñada' })).texto).toMatch(/Es este: 00-158-9416/);
    // Ya ganó peso desde la subasta: el dueño se acuerda de los 420 de la factura.
    await llamar('admin', 'registrar_pesa', { fecha: '2026-12-04', zona: 'Bajo 1', pesos: [{ arete: '001589500', pesoKg: 520 }] });
    expect((await llamar('peon', 'identificar_animal', { pesoKg: 420 })).texto).toMatch(/Es este: 00-158-9500/);
  });

  it('si nada coincide no inventa', async () => {
    expect((await llamar('peon', 'identificar_animal', { subasta: 'Upala' })).texto).toMatch(/Ningún animal coincide/);
  });

  it('los datos de la factura salen en la historia del animal', async () => {
    expect((await llamar('peon', 'historial_animal', { arete: '9416' })).texto).toMatch(/Cómo es: Hembra · hosca · preñada, le falta un dedo/);
  });
});
