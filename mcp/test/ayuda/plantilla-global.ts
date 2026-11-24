import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { exportarPlantillaPglite } from '../../src/db/pglite.js';

declare module 'vitest' {
  export interface ProvidedContext {
    plantillaDb: string;
  }
}

/** Antes de todas las pruebas: migra una base una sola vez y la deja en un archivo que cada proceso copia. */
export default async function setup(project: TestProject) {
  const ruta = join(tmpdir(), `finca-plantilla-${process.pid}.tar`);
  const copia = await exportarPlantillaPglite();
  await writeFile(ruta, Buffer.from(await copia.arrayBuffer()));
  project.provide('plantillaDb', ruta);
  return async () => {
    await rm(ruta, { force: true });
  };
}
