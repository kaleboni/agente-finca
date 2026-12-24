import { readFile } from 'node:fs/promises';
import { inject } from 'vitest';
import type { Db } from '../../src/tipos.js';
import { crearDbPglite } from '../../src/db/pglite.js';

// La base se migra una sola vez antes de todas las pruebas (test/ayuda/plantilla-global.ts);
// cada prueba arranca de una copia de esa base.
let plantilla: Promise<Blob> | undefined;

export async function crearDbPrueba(): Promise<Db> {
  plantilla ??= readFile(inject('plantillaDb')).then((b) => new Blob([b]));
  return crearDbPglite(undefined, { plantilla: await plantilla });
}

/** Ids fijos de las pruebas. */
export const IDS = {
  biv: '00000000-0000-0000-0000-0000000000e1',
  otra: '00000000-0000-0000-0000-0000000000e2',
  dueno: '00000000-0000-0000-0000-0000000000a1',
  admin: '00000000-0000-0000-0000-0000000000a2',
  contador: '00000000-0000-0000-0000-0000000000a3',
  peon: '00000000-0000-0000-0000-0000000000a4',
  dueno2: '00000000-0000-0000-0000-0000000000b1',
} as const;

/** BIV con los cuatro puestos y OTRA con su dueño. Corre como superusuario. */
export async function sembrar(db: Db): Promise<void> {
  await db.transaccion(async (tx) => {
    await tx.query(`insert into empresas (id, nombre, region, canton) values ($1, 'BIV', 'pacifico_norte', 'Cañas'), ($2, 'OTRA', 'valle_central', null)`,
      [IDS.biv, IDS.otra]);
    for (const [clave, id] of Object.entries(IDS)) {
      if (clave === 'biv' || clave === 'otra') continue;
      await tx.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${clave}@prueba.cr`]);
    }
    await tx.query(
      `insert into miembros (empresa_id, usuario_id, rol) values
         ($1, $2, 'dueno'), ($1, $3, 'administrador'), ($1, $4, 'contador'), ($1, $5, 'peon'), ($6, $7, 'dueno')`,
      [IDS.biv, IDS.dueno, IDS.admin, IDS.contador, IDS.peon, IDS.otra, IDS.dueno2]);
    for (const [nombre, tipo] of ZONAS_BIV) {
      await tx.query(`insert into zonas (empresa_id, nombre, tipo) values ($1, $2, $3)`, [IDS.biv, nombre, tipo]);
    }
    await tx.query(`insert into zonas (empresa_id, nombre, tipo) values ($1, 'Potrero Uno', 'potrero')`, [IDS.otra]);
  });
}

/** Las zonas de la app vieja de BIV, más el estabulado. */
export const ZONAS_BIV: [string, string][] = [
  ['Chiquero', 'corral'], ['Centro', 'corral'], ['Chilimate', 'corral'], ['Corral Pequeño', 'corral'],
  ['Romana', 'corral'], ['Corralón', 'corral'], ['Embudo', 'corral'],
  ['Panamá Afuera', 'potrero'], ['Panamá Adentro', 'potrero'], ['Bajo 1', 'potrero'], ['Bajo 2', 'potrero'],
  ['Estabulado', 'estabulado'],
];

export interface AnimalSembrado {
  arete: string;
  zona?: string | null;
  tipo?: string;
  pesoKg?: number;
  precioKg?: number;
  flete?: number;
  fecha?: string;
  empresa?: string;
  cd?: boolean;
  iv?: boolean;
}

/** Siembra un animal comprado (con su línea de compra) y su ingreso a la zona. Corre como superusuario. */
export async function sembrarAnimal(db: Db, a: AnimalSembrado): Promise<string> {
  const empresa = a.empresa ?? IDS.biv;
  const zona = a.zona ? await zonaId(db, empresa, a.zona) : null;
  return db.transaccion(async (tx) => {
    const peso = a.pesoKg ?? 300;
    const fecha = a.fecha ?? '2026-11-01';
    const id = (await tx.query<{ id: string }>(
      `insert into animales (empresa_id, arete, tipo, fecha_ingreso, peso_ingreso_kg, cd, iv) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [empresa, a.arete, a.tipo ?? 'Toro', fecha, peso, a.cd ?? true, a.iv ?? true])).rows[0].id;
    if (a.precioKg != null) {
      const monto = Math.round(peso * a.precioKg);
      await tx.query(
        `insert into compra_lineas (empresa_id, animal_id, precio_kg, monto, flete, total_compra) values ($1, $2, $3, $4, $5, $6)`,
        [empresa, id, a.precioKg, monto, a.flete ?? 0, monto + (a.flete ?? 0)]);
    }
    await tx.query(
      `insert into movimientos (empresa_id, animal_id, fecha, zona_destino_id, motivo) values ($1, $2, $3, $4, 'ingreso')`,
      [empresa, id, fecha, zona]);
    return id;
  });
}

/**
 * Como si el animal se hubiera guardado ese día (a mediodía en Costa Rica), por ejemplo cargado con cargar_inventario.
 * La base pone la hora de verdad y no deja cambiarla (sellar()), así que se apagan los disparadores solo en esta transacción.
 */
export async function guardadoEl(db: Db, arete: string, dia: string, empresa: string = IDS.biv): Promise<void> {
  await db.transaccion(async (tx) => {
    await tx.query(`set local session_replication_role = replica`);
    await tx.query(`update animales set creado_en = $3::timestamptz where empresa_id = $1 and arete = $2`, [empresa, arete, `${dia}T12:00:00-06:00`]);
  });
}

/** Traslada en la base (superusuario) un animal sembrado. `zona` nula = sale de la finca. */
export async function moverEnBase(db: Db, animalId: string, zona: string | null, fecha: string, empresa: string = IDS.biv): Promise<void> {
  const destino = zona ? await zonaId(db, empresa, zona) : null;
  await db.transaccion(async (tx) => {
    const origen = (await tx.query<{ z: string | null }>(
      `select zona_destino_id as z from movimientos where animal_id = $1 order by fecha desc, creado_en desc limit 1`, [animalId])).rows[0]?.z ?? null;
    await tx.query(
      `insert into movimientos (empresa_id, animal_id, fecha, zona_origen_id, zona_destino_id, motivo) values ($1, $2, $3, $4, $5, $6)`,
      [empresa, animalId, fecha, origen, destino, destino ? 'traslado' : 'venta']);
  });
}

export async function zonaId(db: Db, empresa: string, nombre: string): Promise<string> {
  return db.transaccion(async (tx) => {
    const f = (await tx.query<{ id: string }>(`select id from zonas where empresa_id = $1 and nombre = $2`, [empresa, nombre])).rows[0];
    if (!f) throw new Error(`zona ${nombre} no existe`);
    return f.id;
  });
}
