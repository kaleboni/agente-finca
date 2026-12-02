import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import { almacenDisco, type Almacen } from '../src/documentos/almacen.js';
import { armarPdf, paraPdf } from '../src/documentos/pdf.js';
import { pdfCompra, pdfEstadoFinca } from '../src/documentos/reportes.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { clienteComo, HOY, type Usuario } from './ayuda/mcp.js';

let db: Db;
let almacen: Almacen;

/** El texto visible de un PDF sin comprimir: pdfkit escribe cada trozo como <hex> dentro de TJ. */
function textoDe(pdf: Uint8Array): string {
  // Sin el /ID del trailer: es aleatorio y a veces trae el byte A2, que en latin1 es «¢».
  const crudo = Buffer.from(pdf).toString('latin1').replace(/\/ID\s*\[[^\]]*\]/g, '');
  return [...crudo.matchAll(/<([0-9a-f]+)>/gi)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')).join('');
}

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

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  almacen = almacenDisco(await mkdtemp(join(tmpdir(), 'pdf-')));
});

describe('PDF', () => {
  it('el colón se escribe ¢ (la fuente estándar no trae ₡); tildes y eñes quedan', () => {
    expect(paraPdf('₡1.500 ñ á')).toBe('¢1.500 ñ á');
    expect(paraPdf('vaca 🐄 ok')).toBe('vaca  ok');
  });

  it('un PDF de verdad, y una tabla larga ocupa más de una página', async () => {
    const filas = Array.from({ length: 80 }, (_, i) => [`A${i}`, i * 10]);
    const pdf = await armarPdf({ titulo: 'Prueba', subtitulo: 'BIV', secciones: [{ titulo: 'Tabla', columnas: ['Arete', 'Kg'], filas }] }, { comprimir: false });
    const s = Buffer.from(pdf).toString('latin1');
    expect(s.startsWith('%PDF-')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s.match(/\/Type \/Page\b(?!s)/g)!.length).toBeGreaterThanOrEqual(2);
    expect(textoDe(pdf)).toContain('A79');
  });

  it('la compra trae el número de factura y los aretes', async () => {
    await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-23', subasta: 'Cañas', numeroFactura: 'F-100', zona: 'Bajo 1',
      animales: [{ arete: 'T1', tipo: 'Toro', pesoKg: 300, precioKg: 1500, flete: 5000 }, { arete: 'T2', tipo: 'Toro', pesoKg: 320, precioKg: 1500 }],
    });
    const r = await comoUsuario(db, { usuarioId: IDS.dueno, canal: 'prueba' }, (tx) => pdfCompra(tx, IDS.biv, 'F-100', { comprimir: false }));
    const t = textoDe(r.bytes);
    expect(t).toContain('F-100');
    expect(t).toContain('T1');
    expect(t).toContain('T2');
    expect(t).toContain('¢');
    expect(r.nombre).toBe('biv_compra_F-100.pdf');
  });

  it('el estado de la finca sin plata no trae montos', async () => {
    const r = await comoUsuario(db, { usuarioId: IDS.peon, canal: 'prueba' }, (tx) => pdfEstadoFinca(tx, IDS.biv, HOY, false, { comprimir: false }));
    expect(textoDe(r.bytes)).not.toContain('¢');
    expect(r.dinero).toBe(false);
  });

  it('el peón saca el inventario (sin plata) y queda en sus Generados', async () => {
    const r = await llamar('peon', 'generar_documento', { tipo: 'pdf_inventario' });
    expect(r.error).toBe(false);
    expect(r.datos.nombre).toBe('biv_inventario_20261123.pdf');
    const doc = await db.transaccion(async (tx) => (await tx.query<{ dinero: boolean; mime: string }>(
      `select dinero, mime from documentos where id = $1`, [r.datos.documentoId])).rows[0]);
    expect(doc).toEqual({ dinero: false, mime: 'application/pdf' });
  });

  it('el peón no saca el PDF de una compra', async () => {
    const r = await llamar('peon', 'generar_documento', { tipo: 'pdf_compra', numeroFactura: 'F-100' });
    expect(r.texto).toBe('No tiene permiso para ese documento.');
  });
});
