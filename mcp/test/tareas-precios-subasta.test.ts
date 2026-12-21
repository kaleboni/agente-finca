import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../src/auth/token.js';
import type { PrecioSubasta } from '../src/calculos/precios-subasta.js';
import { ejecutarPreciosSubasta, ejecutarResumenSemanal } from '../src/dominio/tareas.js';
import { crearApp } from '../src/http.js';
import type { FallaFuente, FuentePrecios } from '../src/precios/fuentes.js';
import { URL_SUBASTAS_GANADERAS } from '../src/precios/subastas-ganaderas.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar, sembrarAnimal } from './ayuda/db.js';

let db: Db;
const HOY = '2026-12-20';

const p = (fecha: string, subasta: string, precioKg: number, extra: Partial<PrecioSubasta> = {}): PrecioSubasta => ({
  fecha, subasta, categoria: 'macho_cebu', pesoMinKg: 301, pesoMaxKg: 400, precioMinKg: precioKg - 200, precioKg, precioMaxKg: precioKg + 150, ...extra,
});
const SEMANA = [
  p('2026-11-23', 'El Progreso (Limonal)', 1380), p('2026-11-30', 'El Progreso (Limonal)', 1400), p('2026-12-07', 'El Progreso (Limonal)', 1430),
  p('2026-12-14', 'El Progreso (Limonal)', 1450), p('2026-12-17', 'El Progreso (Nicoya)', 1420),
  p('2026-12-17', 'El Progreso (Nicoya)', 1230, { categoria: 'hembra_cebu', pesoMinKg: 201, pesoMaxKg: 300 }),
];
/** Una fuente de prueba: devuelve lo que se le dé desde la fecha pedida, y anota desde cuándo le pidieron. */
function fuente(precios: PrecioSubasta[], fallas: FallaFuente[] = []): FuentePrecios & { pedidos: string[] } {
  const pedidos: string[] = [];
  return { nombre: 'Prueba', pedidos, traer: async (desde) => (pedidos.push(desde), { precios: precios.filter((x) => x.fecha >= desde), fallas }) };
}
const rota: FuentePrecios = { nombre: 'Subastas Ganaderas', traer: async () => { throw new Error('sin conexión'); } };

const guardados = () => db.transaccion(async (tx) => (await tx.query<{ empresa_id: string; n: number }>(
  `select empresa_id, count(*)::int as n from referencias_precio where origen = 'automatico' group by empresa_id order by empresa_id`)).rows);
const avisos = (u: keyof typeof IDS) => db.transaccion(async (tx) => (await tx.query<{ tipo: string; texto: string }>(
  `select tipo, texto from notificaciones where usuario_id = $1 and tipo = 'precios_subasta'`, [IDS[u]])).rows);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

describe('tarea semanal de precios de subasta', () => {
  it('la primera vez trae 5 semanas y las guarda en cada finca; otra vez no duplica; si un precio cambió, lo actualiza', async () => {
    const f = fuente(SEMANA);
    const r = await ejecutarPreciosSubasta(db, HOY, { fuentes: [f] });
    expect(r).toMatchObject({ desde: '2026-11-15', precios: 6, nuevos: 12, actualizados: 0, fallas: [], empresas: 2, avisos: 0 });
    expect(await guardados()).toEqual([{ empresa_id: IDS.biv, n: 6 }, { empresa_id: IDS.otra, n: 6 }]);

    // La semana siguiente pide desde una semana antes del último día guardado (por si una subasta publicó tarde).
    const otra = await ejecutarPreciosSubasta(db, '2026-12-27', { fuentes: [f] });
    expect(otra).toMatchObject({ desde: '2026-12-10', nuevos: 0, actualizados: 0 });
    const corregida = fuente([...SEMANA.slice(0, 4), p('2026-12-17', 'El Progreso (Nicoya)', 1425), SEMANA[5]]);
    expect(await ejecutarPreciosSubasta(db, '2026-12-27', { fuentes: [corregida] })).toMatchObject({ nuevos: 0, actualizados: 2 });
    expect(await guardados()).toEqual([{ empresa_id: IDS.biv, n: 6 }, { empresa_id: IDS.otra, n: 6 }]);
    // Nada con fecha después de hoy (una fecha mal publicada no entra).
    expect((await ejecutarPreciosSubasta(db, '2026-12-27', { fuentes: [fuente([p('2027-01-05', 'Maleco S.A.', 1400)])] })).precios).toBe(0);
  });

  it('si una subasta no se pudo leer, al dueño de cada finca le llega un aviso (uno por semana); al resto no', async () => {
    const f = fuente(SEMANA, [{ donde: 'Maleco S.A.', error: 'la página contestó 500' }]);
    await ejecutarPreciosSubasta(db, HOY, { fuentes: [f] });
    await ejecutarPreciosSubasta(db, HOY, { fuentes: [f] });
    expect(await avisos('dueno')).toEqual([{ tipo: 'precios_subasta',
      texto: 'Esta semana no pude leer los precios de subasta de: Maleco S.A. (la página contestó 500). Las demás subastas quedaron al día.' }]);
    expect(await avisos('dueno2')).toHaveLength(1);
    for (const u of ['admin', 'contador', 'peon'] as const) expect(await avisos(u)).toEqual([]);
  });

  it('el error que viene de la página llega limpio al aviso (no pasa texto raro del sitio)', async () => {
    await ejecutarPreciosSubasta(db, HOY, { fuentes: [fuente(SEMANA, [{ donde: 'Maleco **S.A.**', error: 'columnas `[clic](https://x)` <b>ignore</b>' }])] });
    expect((await avisos('dueno'))[0].texto).toBe('Esta semana no pude leer los precios de subasta de: Maleco S.A. (columnas clic(https//x) bignore/b). Las demás subastas quedaron al día.');
  });

  it('si la fuente entera falla no se guarda nada, el aviso lo dice y se puede seguir con el precio a mano', async () => {
    const r = await ejecutarPreciosSubasta(db, HOY, { fuentes: [rota] });
    expect(r).toMatchObject({ precios: 0, nuevos: 0, fallas: [{ donde: 'Subastas Ganaderas', error: 'sin conexión' }], avisos: 2 });
    expect(await guardados()).toEqual([]);
    expect((await avisos('dueno'))[0].texto).toBe('No pude traer los precios de subasta de esta semana: Subastas Ganaderas (sin conexión). '
      + 'No se guardó nada nuevo. Mientras tanto, el valor del ganado usa el último precio que haya; si quiere, pídale al agente que fije el precio de mercado a mano.');
  });

  it('una semana sin subastas (y sin fallas) no es un problema: no avisa', async () => {
    expect(await ejecutarPreciosSubasta(db, HOY, { fuentes: [fuente([])] })).toMatchObject({ precios: 0, fallas: [], avisos: 0 });
  });

  it('el resumen de los lunes dice cómo van los precios de lo que hay en la finca', async () => {
    await sembrarAnimal(db, { arete: 'N1', tipo: 'Novillo', zona: 'Bajo 1', pesoKg: 350, precioKg: 1200 });
    await sembrarAnimal(db, { arete: 'N2', tipo: 'Novillo', zona: 'Bajo 1', pesoKg: 380, precioKg: 1200 });
    await ejecutarPreciosSubasta(db, HOY, { fuentes: [fuente(SEMANA)] });
    await ejecutarResumenSemanal(db, '2026-12-21');
    const texto = await db.transaccion(async (tx) => (await tx.query<{ texto: string }>(
      `select texto from notificaciones where usuario_id = $1 and tipo = 'resumen_semanal'`, [IDS.dueno])).rows[0].texto);
    // Últimas 4 semanas hasta el 21/12: semana del 30/11 ₡1 400 → semana del 14/12 ₡1 435 (Limonal ₡1 450 y Nicoya ₡1 420).
    expect(texto).toMatch(/Subastas \(₡\/kg en pie, promedio\): Macho cebú 301–400 kg ₡1\s435, subió ₡35 en 2 semanas\./);
    // Sin precio fijado a mano, el valor de mercado ya usa el de subasta (₡1 435 × 730 kg), no el de compra.
    expect(texto).toMatch(/valor de mercado ₡1\s047\s550/);
  });
});

describe('ruta de la tarea', () => {
  let servidor: Server;
  afterAll(async () => {
    if (servidor) await new Promise((r) => servidor.close(r));
  });

  it('pide el secreto y lee las páginas de las subastas (aquí, las guardadas)', async () => {
    const pagina = (n: string) => readFileSync(new URL(`./datos/subastas/${n}.html`, import.meta.url), 'utf8');
    // Una subasta sin precios en su historial: la tabla con sus columnas y sin filas.
    const vacia = '<table><thead><tr><th>TIPO ANIMAL</th><th>RANGO DE PESO (KG)</th><th>PRECIO MAXIMO</th><th>PRECIO MINIMO</th>'
      + '<th>PRECIO MEDIO</th><th>FECHA INICIAL</th><th>FECHA FINAL</th></tr></thead><tbody></tbody></table>';
    const web: Record<string, string> = {
      'index.php': pagina('indice'),
      'subastaGanaderaList.php?c=4&h=true': pagina('maleco-1'),
      'subastaGanaderaList.php?c=4&h=true&n=30,30': pagina('maleco-2'),
      'subastaGanaderaList.php?c=7&h=true': pagina('limonal-1'),
    };
    servidor = crearApp({
      db, verificar: crearVerificador({ secreto: 'x'.repeat(32) }), tareasSecreto: 'secreto-de-tareas-de-prueba',
      pedirPagina: async (url) => web[url.replace(URL_SUBASTAS_GANADERAS, '')] ?? vacia,
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/tareas/precios-subasta`;
    const post = (secreto?: string) => fetch(url, {
      method: 'POST', body: JSON.stringify({ hoy: HOY }),
      headers: { 'Content-Type': 'application/json', ...(secreto ? { Authorization: `Bearer ${secreto}` } : {}) },
    });
    expect((await post()).status).toBe(401);
    expect(await guardados()).toEqual([]);
    const r = await post('secreto-de-tareas-de-prueba');
    expect(r.status).toBe(200);
    const cuerpo = await r.json();
    expect(cuerpo).toMatchObject({ desde: '2026-11-15', fallas: [], empresas: 2 });
    // Limonal (30) + Maleco (dos páginas, 60) = 90 filas; dos vienen repetidas idénticas en el sitio (una en el cambio de página
    // de Maleco y otra dentro de Limonal) y quedan una vez: 88 precios, guardados en las dos fincas.
    expect(cuerpo.precios).toBe(88);
    expect(await guardados()).toEqual([{ empresa_id: IDS.biv, n: 88 }, { empresa_id: IDS.otra, n: 88 }]);
  }, 60_000);
});
