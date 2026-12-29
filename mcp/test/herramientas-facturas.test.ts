import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/sesion.js';
import { almacenDisco, type Almacen } from '../src/documentos/almacen.js';
import { guardarDocumento } from '../src/dominio/documentos.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { claveDe, xmlFactura, xmlRespuesta, type FacturaPrueba } from './ayuda/hacienda.js';
import { clienteComo, herramientasDe, HOY, type Resultado, type Usuario } from './ayuda/mcp.js';

let db: Db;
let almacen: Almacen;

const FECHA = '2026-11-20T09:15:00-06:00';
const factura = (f: FacturaPrueba = {}) => xmlFactura({ fecha: FECHA, ...f });

async function llamar(u: Usuario, herramienta: string, args: Record<string, unknown> = {}): Promise<Resultado> {
  const c = await clienteComo(db, u, HOY, almacen);
  try {
    const r = await c.callTool({ name: herramienta, arguments: args });
    const contenido = r.content as { type: string; text?: string }[];
    const { mensaje, ...datos } = (r.structuredContent ?? {}) as { mensaje?: string };
    return { texto: contenido.map((x) => x.text ?? '').join('\n'), datos: r.structuredContent && datos, mensaje: mensaje ?? '', error: r.isError === true };
  } finally {
    await c.close();
  }
}

/** Sube un XML al catálogo como lo hace la ruta (fila + bytes en el almacén). */
const subir = (texto: string, u: Usuario = 'dueno', nombre = 'factura.xml') => comoUsuario(db, { usuarioId: IDS[u], canal: 'prueba' }, async (tx) =>
  (await guardarDocumento(tx, almacen, {
    empresaId: u === 'dueno2' ? IDS.otra : IDS.biv, origen: 'subido', tipo: 'factura_gasto', nombre, bytes: new TextEncoder().encode(texto),
    mime: 'application/xml', dinero: false,
  })).id);

const consulta = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.transaccion((tx) => tx.query<T>(sql, params))).rows;

/** Lo que el agente manda para la factura de siempre (10 sacos de concentrado y un desparasitante). */
const registroDeSiempre = (documentoId: string, extra: Record<string, unknown> = {}) => ({
  documentoId, proveedor: 'Agroveterinaria La Prueba S.A.', totalCrc: 176360,
  lineas: [
    { linea: 1, descripcion: 'Concentrado para ganado 46 kg', montoCrc: 151500, destino: 'insumo', insumo: 'Concentrado', unidad: 'saco' },
    { linea: 2, descripcion: 'Desparasitante inyectable 500 ml', montoCrc: 24860, destino: 'gasto', categoria: 'veterinario' },
  ],
  ...extra,
});

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  almacen = almacenDisco(await mkdtemp(join(tmpdir(), 'facturas-')));
});

describe('quién lee y quién registra facturas electrónicas', () => {
  it('el dueño y el administrador las leen y registran; el contador solo las lee; el peón nada', async () => {
    for (const u of ['dueno', 'admin'] as const) {
      expect(await herramientasDe(db, u)).toEqual(expect.arrayContaining(['leer_factura_electronica', 'registrar_factura_electronica']));
    }
    const contador = await herramientasDe(db, 'contador');
    expect(contador).toContain('leer_factura_electronica');
    expect(contador).not.toContain('registrar_factura_electronica');
    const peon = await herramientasDe(db, 'peon');
    expect(peon).not.toContain('leer_factura_electronica');
    expect(peon).not.toContain('registrar_factura_electronica');
  });
});

describe('leer una factura electrónica', () => {
  it('trae los datos exactos y, la primera vez, sin sugerencias', async () => {
    const id = await subir(factura(), 'contador');
    const r = await llamar('contador', 'leer_factura_electronica', { documentoId: id });
    expect(r.error).toBe(false);
    expect(r.texto).toContain('Factura electrónica 00100001010000000123 de Agroveterinaria La Prueba S.A. (cédula 3101999999), del 20/11/2026. Versión 4.4.');
    expect(r.texto).toContain('Concentrado para ganado 46 kg');
    expect(r.texto).toMatch(/Total: ₡176\s360\.$/);
    expect(r.datos.lineas.map((l: { totalCrc: number; sugerencia: unknown }) => [l.totalCrc, l.sugerencia])).toEqual([[151500, null], [24860, null]]);
    expect(r.datos.registrada).toBeNull();
  });

  it('una foto o un PDF no se leen como XML; un documento de otra finca no existe', async () => {
    const pdf = await comoUsuario(db, { usuarioId: IDS.dueno, canal: 'prueba' }, async (tx) => (await tx.query<{ id: string }>(
      `insert into documentos (empresa_id, origen, tipo, nombre, mime, tamano, ruta) values ($1, 'subido', 'otro', 'f.pdf', 'application/pdf', 1, 'x') returning id`,
      [IDS.biv])).rows[0].id);
    expect((await llamar('dueno', 'leer_factura_electronica', { documentoId: pdf })).texto).toBe('f.pdf no es un XML de Hacienda (es una foto o un PDF): léalo como siempre.');
    const ajeno = await subir(factura(), 'dueno2');
    expect((await llamar('dueno', 'leer_factura_electronica', { documentoId: ajeno })).texto).toBe('No encontré ese documento.');
  });

  it('una nota de crédito dice si la factura que corrige está registrada', async () => {
    const nc = await subir(factura({ tipo: 'nota_credito', numero: 7, referencia: claveDe({ fecha: FECHA }) }), 'dueno', 'nc.xml');
    const r = await llamar('dueno', 'leer_factura_electronica', { documentoId: nc });
    expect(r.texto).toContain('Nota de crédito 00100001030000000007');
    expect(r.texto).toContain('La factura que corrige NO está registrada aquí');
  });

  it('avisa si ya hay una entrada anotada a mano con el mismo número de factura', async () => {
    await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Concentrado', unidad: 'saco', fecha: '2026-11-20', cantidad: 10, costoUnitario: 15150, numeroFactura: '123' });
    const r = await llamar('dueno', 'leer_factura_electronica', { documentoId: await subir(factura()) });
    expect(r.texto).toContain('Ojo: ya hay una entrada de Concentrado del 20/11/2026 con la factura 123');
  });
});

describe('registrar una factura electrónica en una sola tarjeta', () => {
  it('cada línea a su registro, la factura guardada, el documento vinculado y lo aprendido', async () => {
    const id = await subir(factura(), 'admin');
    const r = await llamar('admin', 'registrar_factura_electronica', registroDeSiempre(id));
    expect(r.error).toBe(false);
    expect(r.texto).toContain('Factura electrónica 00100001010000000123 de Agroveterinaria La Prueba S.A. (20/11/2026)');
    expect(r.texto).toContain('10 saco de Concentrado');
    expect(r.texto).toContain('gasto de veterinario');
    expect(r.texto).toContain('La próxima factura de Agroveterinaria La Prueba S.A. llega con estas líneas ya clasificadas.');

    const [entrada] = await consulta<{ cantidad: number; costo: number; proveedor: string; numero: string; doc: string }>(
      `select m.cantidad::float8 as cantidad, c.costo_unitario::float8 as costo, c.proveedor, c.numero_factura as numero, c.documento_id as doc
         from insumo_movimientos m join insumo_compras c on c.movimiento_id = m.id`);
    expect(entrada).toEqual({ cantidad: 10, costo: 15150, proveedor: 'Agroveterinaria La Prueba S.A.', numero: '00100001010000000123', doc: id });
    const [gasto] = await consulta<{ monto: number; categoria: string; doc: string; descripcion: string; fecha: string }>(
      `select monto::float8 as monto, categoria, documento_id as doc, descripcion, to_char(fecha, 'YYYY-MM-DD') as fecha from gastos`);
    expect(gasto).toMatchObject({ monto: 24860, categoria: 'veterinario', doc: id, fecha: '2026-11-20' });
    expect(gasto.descripcion).toBe('Desparasitante inyectable 500 ml (Agroveterinaria La Prueba S.A., factura 123)');
    expect(await consulta(`select tipo, consecutivo, moneda, total::float8 as total, documento_id::text as doc from facturas_electronicas`))
      .toEqual([{ tipo: 'factura', consecutivo: '00100001010000000123', moneda: 'CRC', total: 176360, doc: id }]);
    expect(await consulta(`select linea, destino, registro_tabla as tabla, monto::float8 as monto from facturas_lineas order by linea`)).toEqual([
      { linea: 1, destino: 'insumo', tabla: 'insumo_movimientos', monto: 151500 }, { linea: 2, destino: 'gasto', tabla: 'gastos', monto: 24860 },
    ]);
    expect(await consulta(`select tipo, vinculado, dinero from documentos where id = $1`, [id])).toEqual([{ tipo: 'factura_gasto', vinculado: true, dinero: true }]);
    expect((await consulta(`select destino from clasificacion_proveedor order by destino`)).map((f) => f.destino)).toEqual(['gasto', 'insumo']);
    // La auditoría queda a nombre de quien registró.
    expect((await consulta(`select distinct usuario_id::text as u from auditoria where tabla = 'facturas_electronicas'`)).map((f) => f.u)).toEqual([IDS.admin]);
  });

  it('la misma factura dos veces: lo dice y no guarda nada', async () => {
    await llamar('admin', 'registrar_factura_electronica', registroDeSiempre(await subir(factura(), 'admin')));
    // El mismo XML reenviado por WhatsApp o subido de nuevo es otro documento con la misma clave.
    const otra = await subir(factura(), 'dueno', 'reenviada.xml');
    const r = await llamar('dueno', 'registrar_factura_electronica', registroDeSiempre(otra));
    expect(r.error).toBe(true);
    expect(r.texto).toBe('Factura electrónica 00100001010000000123 de Agroveterinaria La Prueba S.A. ya se registró el '
      + `${(await consulta<{ d: string }>(`select to_char(now() at time zone 'America/Costa_Rica', 'DD/MM/YYYY') as d`))[0].d} (1 entrada de insumo y 1 gasto). No se guardó nada.`);
    expect(await consulta(`select count(*)::int as n from gastos`)).toEqual([{ n: 1 }]);
    const leida = await llamar('dueno', 'leer_factura_electronica', { documentoId: otra });
    expect(leida.texto).toContain('YA SE REGISTRÓ');
  });

  it('la segunda factura del mismo proveedor llega clasificada', async () => {
    await llamar('admin', 'registrar_factura_electronica', registroDeSiempre(await subir(factura(), 'admin')));
    const r = await llamar('dueno', 'leer_factura_electronica', { documentoId: await subir(factura({ numero: 124 })) });
    expect(r.datos.lineas.map((l: { sugerencia: unknown }) => l.sugerencia)).toEqual([
      { destino: 'insumo', insumo: 'Concentrado', unidad: 'saco', categoria: null, por: 'proveedor' },
      { destino: 'gasto', insumo: null, unidad: null, categoria: 'veterinario', por: 'proveedor' },
    ]);
    expect(r.texto).toContain('insumo Concentrado');
    // Otro proveedor con el mismo CABYS: también sugiere, avisando que fue de otro proveedor.
    const otro = await llamar('dueno', 'leer_factura_electronica', { documentoId: await subir(factura({ numero: 5, cedula: '3101777777', emisor: 'Otra Agro S.A.' })) });
    expect(otro.datos.lineas[0].sugerencia).toMatchObject({ insumo: 'Concentrado', por: 'otro_proveedor' });
    expect(otro.texto).toContain('(otro proveedor)');
  });

  it('cantidad en otra unidad, gasto repartido por zona y línea omitida', async () => {
    await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-01', subasta: 'Cañas', zona: 'Bajo 1', animales: [{ arete: 'A1', tipo: 'Novillo', pesoKg: 300, precioKg: 1000 }, { arete: 'A2', tipo: 'Novillo', pesoKg: 300, precioKg: 1000 }],
    });
    const id = await subir(factura({ otrosCargos: [{ detalle: 'Bolsa', monto: 100 }] }));
    const r = await llamar('dueno', 'registrar_factura_electronica', {
      documentoId: id, proveedor: 'Agro', totalCrc: 176460, fecha: '2026-11-21',
      lineas: [
        { linea: 1, descripcion: 'Concentrado', montoCrc: 151500, destino: 'insumo', insumo: 'Concentrado kg', unidad: 'kg', cantidad: 460 },
        { linea: 2, descripcion: 'Desparasitante', montoCrc: 24860, destino: 'gasto', categoria: 'veterinario', asignacion: 'zona', zona: 'Bajo 1' },
        { linea: 3, descripcion: 'Bolsa', montoCrc: 100, destino: 'omitir' },
      ],
    });
    expect(r.error).toBe(false);
    expect(r.texto).toContain('Registrado: ₡');
    expect(await consulta(`select m.cantidad::float8 as cantidad, c.costo_unitario::float8 as costo from insumo_movimientos m join insumo_compras c on c.movimiento_id = m.id`))
      .toEqual([{ cantidad: 460, costo: 329.35 }]);
    expect(await consulta(`select monto::float8 as monto from costos_animal order by monto`)).toEqual([{ monto: 12430 }, { monto: 12430 }]);
    expect(await consulta(`select linea, destino from facturas_lineas where destino = 'omitida'`)).toEqual([{ linea: 3, destino: 'omitida' }]);
  });

  it('en dólares: se registra en colones con el tipo de cambio de la factura', async () => {
    const id = await subir(factura({ moneda: 'USD', tipoCambio: 506.25, lineas: [{ detalle: 'Bomba de mochila', cabys: '8424810000100', cantidad: 1, precio: 100, iva: 13 }] }));
    const leida = await llamar('dueno', 'leer_factura_electronica', { documentoId: id });
    expect(leida.texto).toContain('En USD, tipo de cambio 506.25');
    expect(leida.datos.totalCrc).toBe(57206.25);
    const r = await llamar('dueno', 'registrar_factura_electronica', {
      documentoId: id, proveedor: 'Agro', totalCrc: 57206.25,
      lineas: [{ linea: 1, descripcion: 'Bomba de mochila', montoCrc: 57206.25, destino: 'gasto', categoria: 'mantenimiento' }],
    });
    expect(r.error).toBe(false);
    expect(await consulta(`select monto::float8 as monto from gastos`)).toEqual([{ monto: 57206.25 }]);
    expect(await consulta(`select moneda, tipo_cambio::float8 as tc, total::float8 as total from facturas_electronicas`)).toEqual([{ moneda: 'USD', tc: 506.25, total: 113 }]);
  });

  it('si la tarjeta no cuadra con el XML (montos, líneas, total), no guarda nada', async () => {
    const id = await subir(factura());
    const base = registroDeSiempre(id);
    const casos: [Record<string, unknown>, string][] = [
      [{ ...base, totalCrc: 170000 }, 'El total no cuadra: la factura dice'],
      [{ ...base, lineas: [{ ...base.lineas[0], montoCrc: 150000 }, base.lineas[1]] }, 'La línea 1 (Concentrado para ganado 46 kg) no cuadra'],
      [{ ...base, lineas: [base.lineas[0]] }, 'Faltan la línea 2: diga a dónde va cada una (o omítala). No se guardó nada.'],
      [{ ...base, lineas: [base.lineas[0], base.lineas[0], base.lineas[1]] }, 'La línea 1 viene dos veces.'],
      [{ ...base, lineas: [...base.lineas, { ...base.lineas[1], linea: 9 }] }, 'La factura no tiene línea 9.'],
      [{ ...base, lineas: [{ ...base.lineas[0], insumo: undefined }, base.lineas[1]] }, 'Diga a qué insumo va la línea 1'],
      [{ ...base, lineas: [base.lineas[0], { ...base.lineas[1], categoria: undefined }] }, 'Diga la categoría del gasto de la línea 2'],
      [{ ...base, lineas: base.lineas.map((l) => ({ ...l, destino: 'omitir' })) }, 'Todas las líneas quedaron omitidas'],
    ];
    for (const [args, mensaje] of casos) {
      const r = await llamar('dueno', 'registrar_factura_electronica', args);
      expect(r.error, mensaje).toBe(true);
      expect(r.texto).toContain(mensaje);
    }
    expect(await consulta(`select (select count(*) from gastos)::int as g, (select count(*) from insumo_movimientos)::int as i, (select count(*) from facturas_electronicas)::int as f`))
      .toEqual([{ g: 0, i: 0, f: 0 }]);
  });

  it('una factura electrónica no entra por registrar_gasto ni registrar_entrada_insumo', async () => {
    const id = await subir(factura());
    const g = await llamar('dueno', 'registrar_gasto', { fecha: '2026-11-20', categoria: 'veterinario', monto: 1000, asignacion: 'general', documentoId: id });
    expect(g.error).toBe(true);
    expect(g.texto).toContain('regístrela con registrar_factura_electronica');
    const i = await llamar('dueno', 'registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: '2026-11-20', cantidad: 1, costoUnitario: 1, documentoId: id });
    expect(i.error).toBe(true);
    expect(await consulta(`select count(*)::int as n from gastos`)).toEqual([{ n: 0 }]);
  });

  it('el peón y el contador no registran', async () => {
    const id = await subir(factura());
    for (const u of ['peon', 'contador'] as const) {
      const r = await llamar(u, 'registrar_factura_electronica', registroDeSiempre(id));
      expect(r.error).toBe(true);
    }
  });
});

describe('respuesta de Hacienda', () => {
  it('aceptada: queda guardada con la factura; rechazada: no se registra', async () => {
    const id = await subir(factura());
    const clave = claveDe({ fecha: FECHA });
    const rechazo = await subir(xmlRespuesta(clave, 'rechazado'), 'dueno', 'respuesta.xml');
    const r1 = await llamar('dueno', 'registrar_factura_electronica', registroDeSiempre(id, { respuestaId: rechazo }));
    expect(r1.error).toBe(true);
    expect(r1.texto).toContain('Hacienda rechazó esa factura: no se registra. Pídale al proveedor una nueva.');
    const acepta = await subir(xmlRespuesta(clave, 'aceptado'), 'dueno', 'respuesta2.xml');
    const leida = await llamar('dueno', 'leer_factura_electronica', { documentoId: acepta });
    expect(leida.texto).toContain('aceptada por Hacienda');
    expect(leida.texto).toContain('todavía no está registrada');
    const r2 = await llamar('dueno', 'registrar_factura_electronica', registroDeSiempre(id, { respuestaId: acepta }));
    expect(r2.error).toBe(false);
    expect(r2.texto).toContain('Hacienda: aceptada por Hacienda.');
    expect(await consulta(`select estado_hacienda as e, respuesta_documento_id::text as r from facturas_electronicas`)).toEqual([{ e: 'aceptado', r: acepta }]);
  });

  it('la respuesta de otra factura o la factura en el lugar de la respuesta: no guarda nada', async () => {
    const id = await subir(factura());
    const otra = await subir(xmlRespuesta(claveDe({ numero: 999, fecha: FECHA })), 'dueno', 'otra.xml');
    expect((await llamar('dueno', 'registrar_factura_electronica', registroDeSiempre(id, { respuestaId: otra }))).texto)
      .toBe('La respuesta de Hacienda es de otra factura (la clave no coincide). No se guardó nada.');
    expect((await llamar('dueno', 'registrar_factura_electronica', registroDeSiempre(id, { respuestaId: id }))).texto)
      .toBe('El segundo XML no es la respuesta de Hacienda. No se guardó nada.');
    expect((await llamar('dueno', 'registrar_factura_electronica', registroDeSiempre(otra))).texto)
      .toContain('es la respuesta de Hacienda, no la factura');
  });
});

describe('notas de crédito y de débito', () => {
  const original = () => claveDe({ fecha: FECHA });

  it('una nota de crédito parcial baja el costo del insumo; la que anula el gasto lo borra', async () => {
    await llamar('admin', 'registrar_factura_electronica', registroDeSiempre(await subir(factura(), 'admin')));
    // Devolvieron 2 sacos (2 × 15 000 + 1 %).
    const nc = await subir(factura({ tipo: 'nota_credito', numero: 7, referencia: original(), lineas: [{ detalle: 'Concentrado para ganado 46 kg', cabys: '2399100000100', cantidad: 2, precio: 15000, iva: 1 }] }), 'dueno', 'nc.xml');
    const r = await llamar('dueno', 'registrar_factura_electronica', { documentoId: nc, proveedor: 'Agro', totalCrc: 30300 });
    expect(r.error).toBe(false);
    expect(r.texto).toContain('Concentrado del 20/11/2026: de ₡');
    expect(await consulta(`select costo_unitario::float8 as costo from insumo_compras`)).toEqual([{ costo: 12120 }]);
    expect(await consulta(`select destino, monto::float8 as monto from facturas_lineas where destino = 'ajuste'`)).toEqual([{ destino: 'ajuste', monto: -30300 }]);
    // Anula el desparasitante completo.
    const nc2 = await subir(factura({ tipo: 'nota_credito', numero: 8, referencia: original(), lineas: [{ detalle: 'Desparasitante inyectable 500 ml', cabys: '3004909900200', cantidad: 1, precio: 22000, iva: 13 }] }), 'dueno', 'nc2.xml');
    const r2 = await llamar('dueno', 'registrar_factura_electronica', { documentoId: nc2, proveedor: 'Agro', totalCrc: 24860 });
    expect(r2.error).toBe(false);
    expect(r2.texto).toContain('queda anulado: se borró');
    expect(await consulta(`select count(*)::int as n from gastos`)).toEqual([{ n: 0 }]);
    // La misma nota otra vez: no.
    expect((await llamar('dueno', 'registrar_factura_electronica', { documentoId: nc2, proveedor: 'Agro', totalCrc: 24860 })).texto).toContain('ya se registró');
  });

  it('una nota de otro proveedor que cita esta factura no le toca nada', async () => {
    await llamar('admin', 'registrar_factura_electronica', registroDeSiempre(await subir(factura(), 'admin')));
    const ajena = await subir(factura({
      tipo: 'nota_credito', numero: 7, cedula: '3101777777', emisor: 'Otra Agro S.A.', referencia: original(),
      lineas: [{ detalle: 'Concentrado para ganado 46 kg', cabys: '2399100000100', cantidad: 10, precio: 15000, iva: 1 }],
    }), 'dueno', 'nc-ajena.xml');
    expect((await llamar('dueno', 'leer_factura_electronica', { documentoId: ajena })).texto).toContain('es de otro proveedor (Agroveterinaria La Prueba S.A.)');
    const r = await llamar('dueno', 'registrar_factura_electronica', { documentoId: ajena, proveedor: 'Otra Agro S.A.', totalCrc: 151500 });
    expect(r.error).toBe(true);
    expect(r.texto).toBe('La nota es de Otra Agro S.A. (cédula 3101777777) y la factura 00100001010000000123 es de Agroveterinaria La Prueba S.A. '
      + '(cédula 3101999999): una nota solo corrige facturas del mismo proveedor. No se guardó nada.');
    expect(await consulta(`select costo_unitario::float8 as costo from insumo_compras`)).toEqual([{ costo: 15150 }]);
    expect(await consulta(`select count(*)::int as n from facturas_electronicas`)).toEqual([{ n: 1 }]);
  });

  it('una nota de débito suma al gasto y a su reparto', async () => {
    await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-01', subasta: 'Cañas', zona: 'Bajo 1', animales: [{ arete: 'A1', tipo: 'Novillo', pesoKg: 300, precioKg: 1000 }, { arete: 'A2', tipo: 'Novillo', pesoKg: 300, precioKg: 1000 }],
    });
    const id = await subir(factura({ lineas: [{ detalle: 'Vacuna', cabys: '3002200000100', cantidad: 1, precio: 10000 }] }));
    await llamar('dueno', 'registrar_factura_electronica', {
      documentoId: id, proveedor: 'Agro', totalCrc: 10000,
      lineas: [{ linea: 1, descripcion: 'Vacuna', montoCrc: 10000, destino: 'gasto', categoria: 'veterinario', asignacion: 'zona', zona: 'Bajo 1' }],
    });
    const nd = await subir(factura({ tipo: 'nota_debito', numero: 3, referencia: original(), lineas: [{ detalle: 'Vacuna', cabys: '3002200000100', cantidad: 1, precio: 2000 }] }), 'dueno', 'nd.xml');
    const r = await llamar('dueno', 'registrar_factura_electronica', { documentoId: nd, proveedor: 'Agro', totalCrc: 2000 });
    expect(r.error).toBe(false);
    expect(await consulta(`select monto::float8 as monto from gastos`)).toEqual([{ monto: 12000 }]);
    expect(await consulta(`select monto::float8 as monto from costos_animal`)).toEqual([{ monto: 6000 }, { monto: 6000 }]);
  });

  it('si la factura original no está registrada, o la nota trae líneas, no guarda nada', async () => {
    const nc = await subir(factura({ tipo: 'nota_credito', numero: 7, referencia: original() }), 'dueno', 'nc.xml');
    const r = await llamar('dueno', 'registrar_factura_electronica', { documentoId: nc, proveedor: 'Agro', totalCrc: 176360 });
    expect(r.texto).toBe('La nota corrige la factura 00100001010000000123, que no está registrada aquí: registre primero esa factura. No se guardó nada.');
    const r2 = await llamar('dueno', 'registrar_factura_electronica', { documentoId: nc, proveedor: 'Agro', totalCrc: 176360, lineas: [{ linea: 1, descripcion: 'x', montoCrc: 1, destino: 'omitir' }] });
    expect(r2.texto).toContain('no lleva líneas');
    const sinRef = await subir(factura({ tipo: 'nota_credito', numero: 9 }), 'dueno', 'sinref.xml');
    expect((await llamar('dueno', 'registrar_factura_electronica', { documentoId: sinRef, proveedor: 'Agro', totalCrc: 176360 })).texto)
      .toContain('no trae la clave de la factura que corrige');
  });

  it('una nota de crédito sobre una compra de ganado reparte la rebaja entre los animales', async () => {
    const subasta = await subir(factura({ lineas: [{ detalle: 'Novillos en subasta', cabys: '0121100000100', cantidad: 600, unidad: 'kg', precio: 1000 }] }), 'dueno', 'subasta.xml');
    await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-20', subasta: 'Cañas', zona: 'Bajo 1', documentoId: subasta,
      animales: [{ arete: 'A1', tipo: 'Novillo', pesoKg: 400, precioKg: 1000 }, { arete: 'A2', tipo: 'Novillo', pesoKg: 200, precioKg: 1000 }],
    });
    const nc = await subir(factura({ tipo: 'nota_credito', numero: 7, referencia: original(), lineas: [{ detalle: 'Rebaja', cabys: '0121100000100', cantidad: 1, precio: 30000 }] }), 'dueno', 'nc.xml');
    const r = await llamar('dueno', 'registrar_factura_electronica', { documentoId: nc, proveedor: 'Subasta', totalCrc: 30000 });
    expect(r.error).toBe(false);
    expect(r.texto).toContain('Compra de ganado: se restaron');
    expect(await consulta(`select a.arete, cl.total_compra::float8 as total, cl.precio_kg::float8 as precio from compra_lineas cl join animales a on a.id = cl.animal_id order by a.arete`))
      .toEqual([{ arete: 'A1', total: 380000, precio: 950 }, { arete: 'A2', total: 190000, precio: 950 }]);
  });
});

describe('compra de ganado con la factura electrónica de la subasta', () => {
  it('queda guardada con la compra (número y documento) y no se registra dos veces', async () => {
    const id = await subir(factura({ lineas: [{ detalle: 'Novillos en subasta', cabys: '0121100000100', cantidad: 600, unidad: 'kg', precio: 1000 }] }));
    const compra = (documentoId: string, arete: string) => llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-20', subasta: 'Cañas', zona: 'Bajo 1', documentoId, animales: [{ arete, tipo: 'Novillo', pesoKg: 300, precioKg: 1000 }],
    });
    const r = await compra(id, 'B1');
    expect(r.error).toBe(false);
    expect(r.texto).toContain('Ojo: la factura electrónica dice ₡');
    expect(await consulta(`select numero_factura as n, documento_id::text as d from compras`)).toEqual([{ n: '00100001010000000123', d: id }]);
    expect(await consulta(`select destino, registro_tabla as t from facturas_lineas`)).toEqual([{ destino: 'compra', t: 'compras' }]);
    expect(await consulta(`select tipo from documentos where id = $1`, [id])).toEqual([{ tipo: 'factura_compra' }]);
    const otra = await subir(factura({ lineas: [{ detalle: 'Novillos en subasta', cabys: '0121100000100', cantidad: 600, unidad: 'kg', precio: 1000 }] }), 'dueno', 'otra.xml');
    const r2 = await compra(otra, 'B2');
    expect(r2.error).toBe(true);
    expect(r2.texto).toContain('ya se registró');
    expect(await consulta(`select count(*)::int as n from animales where arete = 'B2'`)).toEqual([{ n: 0 }]);
  });

  it('una nota de crédito no entra como compra', async () => {
    const nc = await subir(factura({ tipo: 'nota_credito', numero: 7, referencia: claveDe({ fecha: FECHA }) }));
    const r = await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-20', subasta: 'Cañas', zona: 'Bajo 1', documentoId: nc, animales: [{ arete: 'B1', tipo: 'Novillo', pesoKg: 300, precioKg: 1000 }],
    });
    expect(r.texto).toBe('Ese XML es una nota de crédito o débito: regístrela con registrar_factura_electronica. No se guardó nada.');
  });
});

describe('eliminar lo registrado desde una factura', () => {
  it('si se borra todo lo que salió de la factura, queda libre para registrarla de nuevo', async () => {
    const id = await subir(factura({ lineas: [{ detalle: 'Vacuna', cabys: '3002200000100', cantidad: 1, precio: 10000 }] }));
    const registrar = () => llamar('dueno', 'registrar_factura_electronica', {
      documentoId: id, proveedor: 'Agro', totalCrc: 10000, lineas: [{ linea: 1, descripcion: 'Vacuna', montoCrc: 10000, destino: 'gasto', categoria: 'veterinario' }],
    });
    const r = await registrar();
    const gastoId = r.datos.destinos[0].registroId;
    const borrado = await llamar('dueno', 'eliminar_registro', { tabla: 'gastos', id: gastoId, descripcion: 'vacuna ₡10.000' });
    expect(borrado.texto).toContain('La factura electrónica 00100001010000000123 quedó sin registros: se puede registrar de nuevo.');
    expect(await consulta(`select count(*)::int as n from facturas_electronicas`)).toEqual([{ n: 0 }]);
    expect((await registrar()).error).toBe(false);
  });
});

describe('carpeta del contador', () => {
  it('trae las facturas electrónicas del mes y sus XML aparte', async () => {
    const id = await subir(factura(), 'admin');
    await llamar('admin', 'registrar_factura_electronica', registroDeSiempre(id));
    const c = await clienteComo(db, 'contador', HOY, almacen);
    try {
      const r = await c.callTool({ name: 'generar_documento', arguments: { tipo: 'pdf_carpeta_mes', mes: '2026-11' } });
      const datos = r.structuredContent as { aparte: { id: string; nombre: string }[]; documentoId: string | null };
      expect(r.isError).not.toBe(true);
      expect(datos.documentoId).not.toBeNull();
      expect(datos.aparte).toEqual([{ id, nombre: 'factura.xml' }]);
      expect((r.content as { text: string }[])[0].text).toContain('PDF o XML');
    } finally {
      await c.close();
    }
  });
});
