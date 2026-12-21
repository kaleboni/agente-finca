import { beforeEach, describe, expect, it } from 'vitest';
import { avisoSinArete, esAreteSenasa, faltaFinca, faltaParaGuia, sexoParaGuia } from '../src/calculos/trazabilidad.js';
import type { RetiroAnimal } from '../src/calculos/retiro.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, sembrar, sembrarAnimal } from './ayuda/db.js';
import { clienteComo, herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-20';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
const LIBRE: RetiroAnimal = { estado: 'libre', libreDesde: null, producto: null, aplicado: null, faltanDias: null, sinDato: [] };

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('cálculos de trazabilidad', () => {
  it('el arete de SENASA es el de 9 dígitos guardado como 00-158-9413', () => {
    expect(esAreteSenasa('00-158-9413')).toBe(true);
    for (const a of ['D09', '', '1589413', '188000001589413', '00-158-941']) expect(esAreteSenasa(a), a).toBe(false);
  });

  it('el aviso solo sale si hay animales sin arete, y corta la lista larga', () => {
    expect(avisoSinArete([])).toBeNull();
    expect(avisoSinArete(['D09', ''])).toMatch(/^Sin arete de SENASA: D09, \(sin arete\)\. .*Decreto 44336, art\. 7/);
    expect(avisoSinArete(Array.from({ length: 12 }, (_, i) => `X${i}`))).toMatch(/X9 \(y 2 más\)/);
  });

  it('lo que le falta a un animal para la guía', () => {
    expect(faltaParaGuia({ arete: '00-158-9413', sexo: null, tipo: 'Novillo', estado: 'en_finca', retiro: LIBRE })).toEqual([]);
    expect(faltaParaGuia({ arete: 'D09', sexo: null, tipo: 'Bovino', estado: 'en_finca', retiro: LIBRE })).toEqual(['arete que no es de SENASA', 'sexo']);
    expect(faltaParaGuia({ arete: '', sexo: 'hembra', tipo: 'Bovino', estado: 'en_finca', retiro: LIBRE })).toEqual(['sin arete']);
    const enRetiro: RetiroAnimal = { ...LIBRE, estado: 'en_retiro', libreDesde: '2027-01-14', producto: 'Ivermectina', aplicado: '2026-12-10', faltanDias: 25 };
    expect(faltaParaGuia({ arete: '00-158-9413', sexo: 'macho', tipo: 'Toro', estado: 'vendido', retiro: enRetiro }, true))
      .toEqual(['ya no está en finca', 'en retiro hasta el 14/01/2027 (Ivermectina)']);
    expect(sexoParaGuia({ sexo: null, tipo: 'Novilla' })).toBe('Hembra');
    expect(sexoParaGuia({ sexo: null, tipo: 'Bovino' })).toBeNull();
    expect(faltaFinca({ cue: null, cvo: '123', marcaGanado: null })).toEqual(['código del establecimiento (CUE)', 'marca de ganado (fierro)']);
  });
});

describe('aviso al vender sin arete de SENASA', () => {
  it('el lote se crea igual y avisa cuáles no tienen arete oficial', async () => {
    await sembrarAnimal(db, { arete: '001589413', zona: 'Bajo 1', precioKg: 1500 });
    await sembrarAnimal(db, { arete: 'D09', zona: 'Bajo 1', precioKg: 1500 });
    const r = await llamar('admin', 'crear_lote_venta', {
      fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 3.5,
      animales: [{ arete: '9413', pesoKg: 400, precioKg: 1600 }, { arete: 'D09', pesoKg: 400, precioKg: 1600 }],
    });
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/Sin arete de SENASA: D09\./);
    expect(r.texto).not.toMatch(/00-158-9413\. Sin identificación/);
    expect(r.datos.sinAreteSenasa).toEqual(['D09']);
  });

  it('con todos los aretes de SENASA no hay aviso', async () => {
    await sembrarAnimal(db, { arete: '00-158-9413', zona: 'Bajo 1', precioKg: 1500 });
    const r = await llamar('admin', 'crear_lote_venta', { fecha: '2026-12-15', subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: '00-158-9413', pesoKg: 400, precioKg: 1600 }] });
    expect(r.error).toBe(false);
    expect(r.texto).not.toMatch(/Sin arete de SENASA/);
    expect(r.datos.sinAreteSenasa).toEqual([]);
  });

  it('mover entre zonas de la misma finca no avisa nada de SENASA', async () => {
    await sembrarAnimal(db, { arete: 'D09', zona: 'Bajo 1' });
    const r = await llamar('admin', 'mover_animales', { aretes: ['D09'], zona: 'Bajo 2', fecha: HOY });
    expect(r.error).toBe(false);
    expect(r.texto).not.toMatch(/SENASA/);
  });
});

describe('guia_movilizacion', () => {
  /** Bajo 1: un novillo listo, un animal sin arete oficial ni sexo, y uno en retiro. Bajo 2: otro. */
  async function escenario() {
    await sembrarAnimal(db, { arete: '00-158-9413', zona: 'Bajo 1', tipo: 'Novillo', fecha: '2026-10-01', pesoKg: 350, precioKg: 1500 });
    await sembrarAnimal(db, { arete: 'D09', zona: 'Bajo 1', tipo: 'Bovino', fecha: '2026-10-01', pesoKg: 300, precioKg: 1500 });
    await sembrarAnimal(db, { arete: '00-158-9515', zona: 'Bajo 1', tipo: 'Novilla', fecha: '2026-10-01', pesoKg: 320, precioKg: 1500 });
    await sembrarAnimal(db, { arete: '00-200-1111', zona: 'Bajo 2', tipo: 'Toro', fecha: '2026-10-01', pesoKg: 400, precioKg: 1500 });
    const t = await llamar('admin', 'registrar_tratamiento', {
      fecha: '2026-12-10', aplicaciones: [{ aretes: ['9515'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }],
    });
    expect(t.error).toBe(false);
  }

  it('la reciben los cuatro puestos, de solo lectura', async () => {
    for (const u of ['dueno', 'admin', 'contador', 'peon'] as const) expect(await herramientasDe(db, u)).toContain('guia_movilizacion');
    const c = await clienteComo(db, 'peon');
    expect((await c.listTools()).tools.find((x) => x.name === 'guia_movilizacion')?.annotations?.readOnlyHint).toBe(true);
    await c.close();
  });

  it('por zona: cada animal con lo que le falta, sin montos', async () => {
    await escenario();
    const r = await llamar('peon', 'guia_movilizacion', { zona: 'bajo 1', destino: 'Subasta Maleco' });
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/animales de Bajo 1, salida el 20\/12\/2026/);
    expect(r.texto).toMatch(/Destino: Subasta Maleco/);
    expect(r.texto).toMatch(/3 animales: 1 macho, 1 hembra, 1 sin sexo anotado/);
    expect(r.texto).toMatch(/Listos para la guía: 1 de 3/);
    expect(r.texto).toMatch(/CUE \(falta\) · CVO \(falta\) · marca \(falta\)/);
    expect(r.texto).toMatch(/Lo llena usted en Trazar-Agro: nombre y cédula del dueño/);
    expect(r.texto).toMatch(/guía digital vence en 24 horas/);
    expect(r.texto).toMatch(/Esto no se manda a SENASA/);
    expect(r.texto).not.toMatch(/₡/);
    const por = Object.fromEntries(r.datos.animales.map((a: { arete: string; falta: string[] }) => [a.arete, a.falta]));
    expect(por).toEqual({
      '00-158-9413': [],
      D09: ['arete que no es de SENASA', 'sexo'],
      '00-158-9515': ['en retiro hasta el 14/01/2027 (Ivermectina)'],
    });
    expect(r.datos.animales.find((a: { arete: string }) => a.arete === '00-158-9413')).toMatchObject({ sexo: 'Macho', tipo: 'Novillo', pesoKg: 350, zona: 'Bajo 1' });
    expect(r.datos.origen.falta).toEqual(['código del establecimiento (CUE)', 'número de CVO', 'marca de ganado (fierro)']);
    expect(r.datos.animales[0]).not.toHaveProperty('totalCompra');
  });

  it('el retiro se revisa el día de salida', async () => {
    await escenario();
    const r = await llamar('admin', 'guia_movilizacion', { aretes: ['9515'], fecha: '2027-01-14' });
    expect(r.datos.animales[0].falta).toEqual([]);
    expect(r.texto).toMatch(/El animal está listo para la guía\./);
  });

  it('por aretes: acepta el final del arete y pide el completo si hay dos iguales', async () => {
    await escenario();
    const r = await llamar('admin', 'guia_movilizacion', { aretes: ['9413', '00-200-1111', '001589413'] });
    expect(r.error).toBe(false);
    expect(r.datos.animales.map((a: { arete: string }) => a.arete)).toEqual(['00-158-9413', '00-200-1111']);
    await sembrarAnimal(db, { arete: '00-300-9413', zona: 'Bajo 2', tipo: 'Toro' });
    const doble = await llamar('admin', 'guia_movilizacion', { aretes: ['9413'] });
    expect(doble.error).toBe(true);
    expect(doble.texto).toMatch(/Diga el arete completo/);
    const nada = await llamar('admin', 'guia_movilizacion', { aretes: ['7777'] });
    expect(nada.error).toBe(true);
    expect(nada.texto).toMatch(/No pude armar los datos de la guía: No encontré el animal 7777/);
  });

  it('un lote de venta ya creado: lo arma quien ve plata, con la fecha y la subasta del lote', async () => {
    await escenario();
    const lote = await llamar('admin', 'crear_lote_venta', {
      fecha: '2026-12-18', subasta: 'Cañas', comisionPct: 3.5, nLiquidacion: 'L-77',
      animales: [{ arete: '9413', pesoKg: 400, precioKg: 1600 }, { arete: 'D09', pesoKg: 350, precioKg: 1500 }],
    });
    expect(lote.error).toBe(false);
    for (const ref of ['2026-12-18', 'l-77', lote.datos.loteId]) {
      const r = await llamar('contador', 'guia_movilizacion', { lote: ref });
      expect(r.error, ref).toBe(false);
      expect(r.texto).toMatch(/lote del 18\/12\/2026 \(Cañas\), salida el 18\/12\/2026/);
      expect(r.texto).toMatch(/Destino: Cañas/);
      // Ya figuran vendidos, pero eso no es un faltante: salen con ese lote.
      expect(r.datos.conFalta).toEqual([{ arete: 'D09', falta: ['arete que no es de SENASA', 'sexo'] }]);
    }
    const peon = await llamar('peon', 'guia_movilizacion', { lote: '2026-12-18' });
    expect(peon.error).toBe(true);
    expect(peon.texto).toMatch(/Los lotes de venta los ve quien ve plata/);
    // Pedido por arete después de la venta: sí dice que ya no está en finca.
    const vendido = await llamar('admin', 'guia_movilizacion', { aretes: ['00-158-9413'] });
    expect(vendido.datos.animales[0].falta).toEqual(['ya no está en finca']);
  });

  it('pide una sola forma de escoger los animales', async () => {
    for (const args of [{}, { zona: 'Bajo 1', aretes: ['9413'] }]) {
      const r = await llamar('admin', 'guia_movilizacion', args);
      expect(r.error).toBe(true);
      expect(r.texto).toMatch(/unos aretes, una zona o un lote de venta/);
    }
    const vacia = await llamar('admin', 'guia_movilizacion', { zona: 'Romana' });
    expect(vacia.texto).toMatch(/No hay animales en Romana/);
  });

  it('con el CUE, el CVO y la marca en el perfil, la guía ya no los pide', async () => {
    await escenario();
    const p = await llamar('dueno', 'actualizar_perfil_empresa', { cue: ' 05-01-0123 ', cvo: 'CVO-4567', marcaGanado: 'BIV con media luna' });
    expect(p.error).toBe(false);
    expect(p.texto).toMatch(/actualicé el CUE, el CVO, la marca de ganado/);
    expect((await llamar('peon', 'ver_perfil_empresa')).texto).toMatch(/SENASA: CUE 05-01-0123 · CVO CVO-4567 · marca BIV con media luna/);
    const r = await llamar('peon', 'guia_movilizacion', { aretes: ['9413'] });
    expect(r.texto).toMatch(/CUE 05-01-0123 · CVO CVO-4567 · marca BIV con media luna/);
    expect(r.texto).not.toMatch(/De la finca falta/);
    expect(r.datos.origen.falta).toEqual([]);
  });

  it('sin los datos de SENASA, el perfil lo dice', async () => {
    expect((await llamar('admin', 'ver_perfil_empresa')).texto).toMatch(/SENASA: CUE \(sin anotar\) · CVO \(sin anotar\) · marca \(sin anotar\)/);
  });
});
