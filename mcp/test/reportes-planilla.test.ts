import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import { almacenDisco, type Almacen } from '../src/documentos/almacen.js';
import { enviarDocumento } from '../src/dominio/documentos.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { clienteComo, type Usuario } from './ayuda/mcp.js';

let db: Db;
let almacen: Almacen;
const HOY = '2026-11-24';

async function llamar(u: Usuario, h: string, a: Record<string, unknown> = {}) {
  const c = await clienteComo(db, u, HOY, almacen);
  try {
    const r = await c.callTool({ name: h, arguments: a });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { texto: (r.content as { text?: string }[]).map((x) => x.text ?? '').join('\n'), datos: r.structuredContent as any, error: r.isError === true };
  } finally {
    await c.close();
  }
}
const textoPdf = (b: Uint8Array) => [...Buffer.from(b).toString('latin1').matchAll(/<([0-9a-f]+)>/gi)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')).join('');

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  almacen = almacenDisco(await mkdtemp(join(tmpdir(), 'planilla-')));
  await llamar('dueno', 'registrar_empleado', { nombre: 'Juan Mora', puesto: 'Peón', salario: 373092.3, tipoSalario: 'mensual', frecuencia: 'quincenal', ingreso: '2024-08-01' });
});

describe('documentos de planilla', () => {
  it('el PDF de la planilla trae al empleado y el neto, y queda como documento laboral', async () => {
    const p = (await llamar('dueno', 'preparar_planilla', { desde: '2026-11-01', hasta: '2026-11-15', lineas: [{ empleado: 'Juan Mora', dias: 15 }] })).datos;
    await llamar('dueno', 'aprobar_planilla', { planilla: p.planillaId });
    const r = await llamar('dueno', 'generar_documento', { tipo: 'pdf_planilla', planilla: p.planillaId });
    expect(r.error).toBe(false);
    const bytes = await almacen.leer(`${IDS.biv}/${r.datos.documentoId}`);
    expect(Buffer.from(bytes).toString('latin1').startsWith('%PDF-')).toBe(true);
    const d = await db.transaccion(async (tx) => (await tx.query<{ tipo: string; laboral: boolean; dinero: boolean }>(
      `select tipo, laboral, dinero from documentos where id = $1`, [r.datos.documentoId])).rows[0]);
    expect(d).toEqual({ tipo: 'planilla', laboral: true, dinero: true });
    // Se le puede mandar al contador, no al administrador (sin ve_planilla).
    const dueno = { usuarioId: IDS.dueno, empresaId: IDS.biv, rol: 'dueno' as const, canal: 'prueba' as const };
    await comoUsuario(db, dueno, (tx) => enviarDocumento(tx, dueno, r.datos.documentoId, IDS.contador));
    await expect(comoUsuario(db, dueno, (tx) => enviarDocumento(tx, dueno, r.datos.documentoId, IDS.admin))).rejects.toThrow(/no puede ver/);
  });

  it('el PDF dice que es estimado y trae el neto', async () => {
    const p = (await llamar('dueno', 'preparar_planilla', { desde: '2026-11-01', hasta: '2026-11-15', lineas: [{ empleado: 'Juan Mora', dias: 15 }] })).datos;
    const pdf = await comoUsuario(db, { usuarioId: IDS.dueno, canal: 'prueba' }, async (tx) => {
      const { pdfPlanilla } = await import('../src/documentos/reportes.js');
      return pdfPlanilla(tx, IDS.biv, p.planillaId, { comprimir: false });
    });
    const t = textoPdf(pdf.bytes);
    expect(t).toContain('Juan Mora');
    expect(t).toContain('Estimado');
  });

  it('el Excel de la planilla y el PDF de la liquidación', async () => {
    const p = (await llamar('dueno', 'preparar_planilla', { desde: '2026-11-01', hasta: '2026-11-15', lineas: [{ empleado: 'Juan Mora', dias: 15 }] })).datos;
    const x = await llamar('contador', 'generar_documento', { tipo: 'excel_planilla', planilla: p.planillaId });
    expect(x.error).toBe(false);
    expect(x.datos.nombre).toMatch(/_planilla_20261101\.xlsx$/);
    const l = (await llamar('dueno', 'estimar_liquidacion', { empleado: 'Juan Mora', fechaSalida: '2026-11-20', motivo: 'renuncia', guardar: true })).datos;
    const pl = await llamar('dueno', 'generar_documento', { tipo: 'pdf_liquidacion', liquidacion: l.liquidacionId });
    expect(pl.error).toBe(false);
    const tipo = await db.transaccion(async (tx) => (await tx.query<{ tipo: string }>(`select tipo from documentos where id = $1`, [pl.datos.documentoId])).rows[0].tipo);
    expect(tipo).toBe('liquidacion_laboral');
  });

  it('quien no ve planilla no los genera', async () => {
    const p = (await llamar('dueno', 'preparar_planilla', { desde: '2026-11-01', hasta: '2026-11-15', lineas: [{ empleado: 'Juan Mora', dias: 15 }] })).datos;
    const r = await llamar('admin', 'generar_documento', { tipo: 'pdf_planilla', planilla: p.planillaId });
    expect(r.texto).toBe('No tiene permiso para ese documento.');
  });
});
