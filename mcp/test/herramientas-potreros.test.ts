import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, moverEnBase, sembrar, sembrarAnimal, zonaId } from './ayuda/db.js';
import { herramientasDe, llamar } from './ayuda/mcp.js';
import { potreroDePrueba } from './ayuda/satelite.js';

let db: Db;
const HOY = '2026-12-21';

async function conLecturas(nombre: string, letra: 'A' | 'B' | 'C', lecturas: [string, number | null][]) {
  const id = await zonaId(db, IDS.biv, nombre);
  await db.transaccion(async (tx) => {
    await tx.query(`update zonas set geometria = $1 where id = $2`, [JSON.stringify(potreroDePrueba(letra)), id]);
    for (const [fecha, ndvi] of lecturas) {
      await tx.query(`insert into ndvi_zonas (empresa_id, zona_id, fecha, escena, ndvi, pct_valido, pixeles, estado) values ($1, $2, $3, $4, $5, $6, 100, $7)`,
        [IDS.biv, id, fecha, `S2_${fecha}`, ndvi, ndvi === null ? 30 : 95, ndvi === null ? 'sin_dato' : 'ok']);
    }
  });
  return id;
}
const HISTORIA: [string, number | null][] = [['2026-10-20', 0.7], ['2026-11-01', 0.72], ['2026-11-15', 0.68], ['2026-12-01', 0.7]];

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('ndvi_potreros', () => {
  it('la tienen todos los puestos (no tiene montos), también el peón', async () => {
    for (const u of ['dueno', 'admin', 'contador', 'peon'] as const) expect(await herramientasDe(db, u)).toContain('ndvi_potreros');
  });

  it('sin zonas dibujadas, explica cómo se dibujan', async () => {
    const r = await llamar(db, 'peon', 'ndvi_potreros', {}, HOY);
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/^Todavía no hay zonas dibujadas en el mapa.*menú → Mapa de potreros/);
    expect(r.datos).toMatchObject({ zonas: [], sinDibujo: 4, epoca: { epoca: 'seca', momento: 'entrada de la seca' } });
  });

  it('por potrero: el último verde, contra su promedio, la última imagen aunque sea nublada, y la época de la región', async () => {
    await conLecturas('Bajo 1', 'A', [...HISTORIA, ['2026-12-13', 0.45], ['2026-12-20', null]]);
    await conLecturas('Bajo 2', 'B', [...HISTORIA, ['2026-12-20', 0.71]]);
    const r = await llamar(db, 'dueno', 'ndvi_potreros', {}, HOY);
    expect(r.texto).toContain('| Bajo 1 | 1 | 0,45 regular | 13/12/2026 | -0,25 (mucho menos verde que de costumbre) | 20/12/2026 sin dato (nubes) |');
    expect(r.texto).toContain('| Bajo 2 | 1 | 0,71 muy verde | 20/12/2026 | +0,01 (como siempre) | 20/12/2026 |');
    expect(r.texto).toContain('2 potreros no están dibujados todavía.');
    expect(r.texto).toMatch(/Pacífico Norte está entrando la seca/);
    expect(r.texto).toMatch(/no quiere decir pasto malo/);
    expect(r.datos.zonas[0]).toMatchObject({ zona: 'Bajo 1', ultima: { ndvi: 0.45 }, promedio: 0.7, comparado: 'mucho_menos_verde', ultimaImagen: { estado: 'sin_dato' } });
  });

  it('con un potrero, trae su historia; si no está dibujado, lo dice; si no existe, nombra los que hay', async () => {
    await conLecturas('Bajo 1', 'A', [...HISTORIA, ['2026-12-20', null]]);
    const r = await llamar(db, 'peon', 'ndvi_potreros', { zona: 'bajo 1', dias: 30 }, HOY);
    expect(r.texto).toMatch(/^Bajo 1 · 1 ha dibujadas · época: entrada de la seca\nÚltimo verde: 0,70 \(muy verde\) el 01\/12\/2026\./);
    expect(r.texto).toContain('| 20/12/2026 | — | 30 % | sin dato (nubes) |');
    expect(r.texto).toContain('| 01/12/2026 | 0,70 | 95 % | ok |');
    expect(r.texto).not.toContain('15/11/2026');
    expect((await llamar(db, 'peon', 'ndvi_potreros', { zona: 'Panamá Afuera' }, HOY)).texto).toMatch(/todavía no está dibujado en el mapa/);
    const no = await llamar(db, 'peon', 'ndvi_potreros', { zona: 'Luna' }, HOY);
    expect(no.error).toBe(true);
    expect(no.texto).toMatch(/^No encontré la zona Luna\./);
  });
});

describe('estado_zonas con el verde', () => {
  it('junta los días de descanso con el verde para decir si el potrero está listo', async () => {
    const bajo1 = await conLecturas('Bajo 1', 'A', [...HISTORIA, ['2026-12-18', 0.45]]);
    await conLecturas('Bajo 2', 'B', [...HISTORIA, ['2026-12-18', 0.71]]);
    // Los dos llevan 60 días de descanso (la seca pide 45).
    for (const zona of ['Bajo 1', 'Bajo 2']) {
      const a = await sembrarAnimal(db, { arete: `X-${zona}`, zona, fecha: '2026-10-01' });
      await moverEnBase(db, a, 'Chiquero', '2026-10-22');
    }
    const r = await llamar(db, 'peon', 'estado_zonas', {}, HOY);
    expect(r.texto).toContain('| Bajo 1 | potrero | 0 | descanso 60 de 45 días | 0,45 (18/12/2026) | no: cumplió el descanso pero el verde (0,45) sigue bajo su promedio (0,70) |');
    expect(r.texto).toContain('| Bajo 2 | potrero | 0 | descanso 60 de 45 días | 0,71 (18/12/2026) | sí: cumplió el descanso y el verde está como de costumbre |');
    const z = r.datos.zonas.find((x: { id: string }) => x.id === bajo1);
    expect(z).toMatchObject({ verde: { ndvi: 0.45, promedio: 0.7, comparado: 'mucho_menos_verde' }, paraEntrar: { listo: false } });
    // Un corral no lleva "listo"; una zona sin dibujo no lleva verde.
    expect(r.datos.zonas.find((x: { zona: string }) => x.zona === 'Chiquero')).toMatchObject({ verde: null });
    expect(r.datos.zonas.find((x: { zona: string }) => x.zona === 'Chiquero').paraEntrar).toBeUndefined();
  });
});
