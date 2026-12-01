import { beforeEach, describe, expect, it } from 'vitest';
import { crearFinca, TOPE_IA_POR_DEFECTO } from '../src/dominio/alta-finca.js';
import { ZONAS_VIEJAS } from '../src/migracion/biv.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

let db: Db;
beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
});

const ZONAS = ZONAS_VIEJAS.map(([, nombre, tipo]) => ({ nombre, tipo }));
const crear = (o: Partial<Parameters<typeof crearFinca>[1]> = {}) => db.transaccion((tx) => crearFinca(tx, {
  nombre: 'BIV Real', region: 'pacifico_norte', zonas: ZONAS,
  miembros: [{ correo: 'dueno@prueba.cr', rol: 'dueno' }, { correo: 'admin@prueba.cr', rol: 'dueno' }, { correo: 'peon@prueba.cr', rol: 'peon' }],
  ...o,
}));
const filas = <T>(sql: string, p: unknown[]) => db.transaccion(async (tx) => (await tx.query<T>(sql, p)).rows);

describe('crear una finca vacía', () => {
  it('con sus 11 zonas, dos dueños y un peón, y sin animales', async () => {
    const id = await crear();
    const empresa = (await filas<{ nombre: string; region: string }>(`select nombre, region from empresas where id = $1`, [id]))[0];
    expect(empresa).toEqual({ nombre: 'BIV Real', region: 'pacifico_norte' });
    const zonas = await filas<{ nombre: string; tipo: string }>(`select nombre, tipo from zonas where empresa_id = $1 order by nombre`, [id]);
    expect(zonas).toHaveLength(11);
    expect(zonas).toContainEqual({ nombre: 'Panamá Afuera', tipo: 'potrero' });
    expect(zonas).toContainEqual({ nombre: 'Chiquero', tipo: 'corral' });
    const miembros = await filas<{ usuario_id: string; rol: string }>(`select usuario_id, rol from miembros where empresa_id = $1 order by rol, usuario_id`, [id]);
    expect(miembros).toEqual([
      { usuario_id: IDS.dueno, rol: 'dueno' }, { usuario_id: IDS.admin, rol: 'dueno' }, { usuario_id: IDS.peon, rol: 'peon' },
    ].sort((a, b) => a.rol.localeCompare(b.rol) || a.usuario_id.localeCompare(b.usuario_id)));
    expect((await filas<{ n: number }>(`select count(*)::int as n from animales where empresa_id = $1`, [id]))[0].n).toBe(0);
  });

  it('nace con el tope de IA por defecto (sin tope, el gasto no tendría límite)', async () => {
    const id = await crear();
    const [e] = await filas<{ tope: string }>(`select tope_ia_usd::text as tope from empresas where id = $1`, [id]);
    expect(Number(e.tope)).toBe(TOPE_IA_POR_DEFECTO);
  });

  it('acepta otro tope de IA, pero no uno vacío o negativo', async () => {
    const id = await crear({ topeIaUsd: 50 });
    const [e] = await filas<{ tope: string }>(`select tope_ia_usd::text as tope from empresas where id = $1`, [id]);
    expect(Number(e.tope)).toBe(50);
    await expect(crear({ nombre: 'Otra', topeIaUsd: 0 })).rejects.toThrow('El tope de IA tiene que ser mayor que cero');
    await expect(crear({ nombre: 'Otra', topeIaUsd: Number.NaN })).rejects.toThrow('El tope de IA tiene que ser mayor que cero');
  });

  it('un correo sin cuenta: no crea nada y dice cuál falta', async () => {
    await expect(crear({ miembros: [{ correo: 'dueno@prueba.cr', rol: 'dueno' }, { correo: 'papa@nadie.cr', rol: 'dueno' }] }))
      .rejects.toThrow('Estos correos no tienen cuenta todavía: papa@nadie.cr');
    expect(await filas(`select 1 from empresas where nombre = 'BIV Real'`, [])).toEqual([]);
  });

  it('el nombre ya existe: no crea otra', async () => {
    await crear();
    await expect(crear()).rejects.toThrow('Ya existe una finca llamada BIV Real');
  });

  it('sin ningún dueño: no la crea (nadie podría administrarla)', async () => {
    await expect(crear({ miembros: [{ correo: 'peon@prueba.cr', rol: 'peon' }] })).rejects.toThrow('Hace falta al menos un dueño');
  });
});
