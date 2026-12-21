import { beforeEach, describe, expect, it } from 'vitest';
import { estadoPlanes } from '../src/calculos/salud.js';
import { comoUsuario } from '../src/db/sesion.js';
import type { Almacen } from '../src/documentos/almacen.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { clienteComo, herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

let db: Db;
const HOY = '2026-12-02';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
const filas = async <T>(sql: string, params: unknown[] = []) => db.transaccion(async (tx) => (await tx.query<T>(sql, params)).rows);

beforeEach(async () => {
  db = await crearDbPrueba();
  await sembrar(db);
  await llamar('dueno', 'registrar_compra', {
    fecha: '2026-10-01', subasta: 'Kiko Alfaro', numeroFactura: 'KA-1', zona: 'Bajo 1',
    animales: ['5560', '5561', '5562'].map((arete) => ({ arete, tipo: 'Toro', pesoKg: 300, precioKg: 1500 })),
  }, '2026-10-01');
});

describe('permisos del campo', () => {
  it('el peón mira salud, rondas y hallazgos pero no anota; la bitácora es solo del dueño y el administrador', async () => {
    const peon = await herramientasDe(db, 'peon');
    expect(peon).toEqual(expect.arrayContaining(['tratamientos', 'plan_sanitario', 'revisiones', 'hallazgos']));
    expect(peon).not.toEqual(expect.arrayContaining(['registrar_tratamiento']));
    expect(peon).not.toContain('registrar_revision');
    expect(peon).not.toContain('buscar_notas');
    expect(await herramientasDe(db, 'contador')).not.toContain('anotar_nota');
    expect(await herramientasDe(db, 'admin')).toEqual(expect.arrayContaining(
      ['registrar_tratamiento', 'registrar_revision', 'atender_hallazgo', 'configurar_plan_sanitario', 'anotar_nota', 'buscar_notas']));
  });
});

describe('tratamientos', () => {
  it('el ejemplo de la manga: cada animal con lo suyo, el remarcado y el spray sin cantidad', async () => {
    const r = await llamar('admin', 'registrar_tratamiento', {
      fecha: HOY,
      aplicaciones: [
        { aretes: ['5560'], productos: [{ producto: 'Vitamina', cantidad: 10, retiroDias: 0 }, { producto: 'Desparasitante', cantidad: 15, retiroDias: 28 }, { producto: 'Antibiótico', cantidad: 8, retiroDias: 21 }] },
        { aretes: ['5561'], productos: [{ producto: 'Vitamina', cantidad: 10 }, { producto: 'Desparasitante', cantidad: 20 }, { producto: 'Remarcado', retiroDias: 0 }, { producto: 'Spray cicatrizante', retiroDias: 0 }], motivo: 'herida' },
      ],
    });
    expect(r.error).toBe(false);
    expect(r.datos.registros).toBe(7);
    const guardados = await filas<{ producto: string; cantidad: string | null; unidad: string | null }>(
      `select producto, cantidad, unidad from tratamientos order by creado_en`);
    expect(guardados[0]).toMatchObject({ producto: 'Vitamina', unidad: 'cc' });
    expect(guardados.find((t) => t.producto === 'Remarcado')).toMatchObject({ cantidad: null, unidad: null });

    const h = await llamar('peon', 'tratamientos', { producto: 'desparasit' });
    expect(h.texto).toMatch(/Desparasitante \| 2 \| 35 cc/);
  });

  it('por zona se aplica a todos los que están ahí', async () => {
    const r = await llamar('admin', 'registrar_tratamiento', { fecha: HOY, aplicaciones: [{ zona: 'bajo 1', productos: [{ producto: 'Ivermectina', cantidad: 6, retiroDias: 35 }] }] });
    expect(r.error).toBe(false);
    expect(r.datos.registros).toBe(3);
    expect(r.texto).toMatch(/Bajo 1 \(3\)/);
  });

  it('aretes y zona a la vez, fecha futura o arete desconocido: no guarda nada', async () => {
    expect((await llamar('admin', 'registrar_tratamiento', { fecha: HOY, aplicaciones: [{ aretes: ['5560'], zona: 'Bajo 1', productos: [{ producto: 'X', retiroDias: 0 }] }] })).error).toBe(true);
    expect((await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-09', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'X', retiroDias: 0 }] }] })).error).toBe(true);
    expect((await llamar('admin', 'registrar_tratamiento', {
      fecha: HOY, aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'X', retiroDias: 0 }] }, { aretes: ['9999'], productos: [{ producto: 'X', retiroDias: 0 }] }],
    })).error).toBe(true);
    expect(await filas(`select 1 from tratamientos`)).toHaveLength(0);
  });

  it('el peón no puede anotar ni directo en la base', async () => {
    const animal = (await filas<{ id: string }>(`select id from animales where arete = '5560'`))[0].id;
    await expect(comoUsuario(db, { usuarioId: IDS.peon, canal: 'prueba' }, (tx) => tx.query(
      `insert into tratamientos (empresa_id, grupo, fecha, animal_id, producto) values ($1, gen_random_uuid(), $2, $3, 'X')`, [IDS.biv, HOY, animal]))).rejects.toThrow();
  });
});

describe('calendario sanitario', () => {
  it('cuenta desde el último tratamiento o desde el ingreso', () => {
    const plan = { id: 'p', nombre: 'Desparasitar', producto: 'desparasit', cadaDias: 30 };
    const animales = [
      { id: 'a', arete: '1', fechaIngreso: '2026-10-01' },
      { id: 'b', arete: '2', fechaIngreso: '2026-10-01' },
      { id: 'c', arete: '3', fechaIngreso: '2026-11-20' },
    ];
    const [e] = estadoPlanes([plan], animales, [{ animalId: 'a', fecha: '2026-11-25', producto: 'Desparasitante Ivomec' }], HOY);
    expect(e.alDia).toBe(2);
    expect(e.pendientes.map((p) => p.arete)).toEqual(['2']);
  });

  it('configurar y ver quiénes van tarde; sale en avisos', async () => {
    const c = await llamar('admin', 'configurar_plan_sanitario', { nombre: 'Desparasitar', producto: 'desparasit', cadaDias: 30 });
    expect(c.texto).toMatch(/0 al día y 3 a los que ya les toca/);
    await llamar('admin', 'registrar_tratamiento', { fecha: HOY, aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Desparasitante', cantidad: 15, retiroDias: 28 }] }] });
    const p = await llamar('peon', 'plan_sanitario');
    expect(p.datos.planes[0]).toMatchObject({ alDia: 1 });
    expect(p.datos.planes[0].pendientes).toHaveLength(2);
    const avisos = await llamar('peon', 'avisos');
    expect(avisos.texto).toMatch(/Desparasitar: a 2 animales les toca/);
    // Cambiarlo no lo duplica.
    await llamar('admin', 'configurar_plan_sanitario', { nombre: 'desparasitar', producto: 'desparasit', cadaDias: 60 });
    expect(await filas(`select 1 from plan_sanitario`)).toHaveLength(1);
  });
});

describe('revisión del potrero', () => {
  it('si faltan queda un hallazgo abierto hasta atenderlo', async () => {
    const r = await llamar('admin', 'registrar_revision', {
      fecha: HOY, zona: 'Bajo 1', contados: 2,
      hallazgos: [{ tipo: 'cojera', arete: '5561' }, { tipo: 'vampiro', arete: '5562', detalle: 'en el cuello' }],
    });
    expect(r.error).toBe(false);
    expect(r.datos).toMatchObject({ esperados: 3, contados: 2, faltan: 1, hallazgos: 2 });
    expect(r.texto).toMatch(/Faltan 1/);

    const abiertos = await llamar('peon', 'hallazgos');
    expect(abiertos.datos.hallazgos).toHaveLength(3);
    const avisos = await llamar('peon', 'avisos');
    expect(avisos.texto).toMatch(/Bajo 1: Faltan 1/);
    expect(avisos.texto).toMatch(/El 5562 \(Bajo 1\): picado de vampiro, en el cuello/);

    const falta = abiertos.datos.hallazgos.find((h: { tipo: string }) => h.tipo === 'falta');
    const a = await llamar('admin', 'atender_hallazgo', { ids: [falta.id], fecha: HOY, atencion: 'Apareció en Bajo 2' });
    expect(a.error).toBe(false);
    expect((await llamar('peon', 'hallazgos')).datos.hallazgos).toHaveLength(2);
    expect((await llamar('admin', 'atender_hallazgo', { ids: [falta.id], fecha: HOY, atencion: 'otra vez' })).error).toBe(true);
    expect((await llamar('peon', 'revisiones')).texto).toMatch(/Bajo 1 \| 2 \| 3 \| 2/);
  });

  it('completos: sin hallazgo de falta', async () => {
    const r = await llamar('admin', 'registrar_revision', { fecha: HOY, zona: 'Bajo 1', contados: 3 });
    expect(r.texto).toMatch(/Están completos: 3 de 3/);
    expect(await filas(`select 1 from hallazgos`)).toHaveLength(0);
  });
});

describe('bitácora', () => {
  it('anotar y buscar sin tildes; el contador no la ve en la base', async () => {
    await llamar('admin', 'anotar_nota', { texto: 'El veterinario viene el jueves a revisar al 5561', tema: 'Veterinario', arete: '5561' });
    const b = await llamar('dueno', 'buscar_notas', { texto: 'veterinario' });
    expect(b.datos.notas).toHaveLength(1);
    expect(b.texto).toMatch(/5561/);
    const n = await comoUsuario(db, { usuarioId: IDS.contador, canal: 'prueba' }, async (tx) => (await tx.query(`select 1 from notas`)).rows.length);
    expect(n).toBe(0);
  });
});

describe('avisos de engorde', () => {
  it('bajó de peso en la última pesa y los que llevan mucho sin pesarse', async () => {
    await llamar('admin', 'registrar_pesa', { fecha: '2026-11-01', pesos: [{ arete: '5560', pesoKg: 340 }, { arete: '5561', pesoKg: 310 }] }, '2026-11-01');
    await llamar('admin', 'registrar_pesa', { fecha: '2026-11-30', pesos: [{ arete: '5560', pesoKg: 320 }, { arete: '5561', pesoKg: 325 }] }, '2026-11-30');
    const avisos = (await llamar('admin', 'avisos')).texto;
    expect(avisos).toMatch(/5560 bajó 20 kg en la última pesa \(de 340 a 320 kg\)/);
    expect(avisos).toMatch(/5561 gana 0,4 kg al día/);
    expect(avisos).toMatch(/1 animal lleva más de 45 días sin pesarse/);
  });
});

describe('carpeta del mes', () => {
  const memoria = (): Almacen & { datos: Map<string, Uint8Array> } => {
    const datos = new Map<string, Uint8Array>();
    return { datos, async guardar(r, b) { datos.set(r, b); }, async leer(r) { const b = datos.get(r); if (!b) throw new Error('no'); return b; }, async borrar(r) { datos.delete(r); },
      async borrarCarpeta(c) { for (const r of [...datos.keys()]) if (r.startsWith(`${c}/`)) datos.delete(r); } };
  };
  // Un JPEG mínimo válido (1x1).
  const JPG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64'));

  it('arma el PDF con lo del mes, mete las fotos y dice qué factura falta', async () => {
    const almacen = memoria();
    const fotoId = await comoUsuario(db, { usuarioId: IDS.dueno, canal: 'prueba' }, async (tx) => (await tx.query<{ id: string }>(
      `insert into documentos (empresa_id, origen, tipo, nombre, mime, tamano, ruta) values ($1, 'subido', 'foto', 'factura-perez.jpg', 'image/jpeg', $2, 'pendiente') returning id`,
      [IDS.biv, JPG.length])).rows[0].id);
    const ruta = `${IDS.biv}/${fotoId}`;
    await db.transaccion((tx) => tx.query(`update documentos set ruta = $2 where id = $1`, [fotoId, ruta]));
    await almacen.guardar(ruta, JPG, 'image/jpeg');
    await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-15', subasta: 'Pérez', numeroFactura: 'P-9', zona: 'Bajo 2', documentoId: fotoId,
      animales: [{ arete: '7001', tipo: 'Novillo', pesoKg: 280, precioKg: 1600 }],
    }, '2026-11-15');
    await llamar('dueno', 'registrar_compra', {
      fecha: '2026-11-20', subasta: 'Kiko Alfaro', numeroFactura: 'KA-2', zona: 'Bajo 2',
      animales: [{ arete: '7002', tipo: 'Novillo', pesoKg: 290, precioKg: 1600 }],
    }, '2026-11-20');

    const c = await clienteComo(db, 'contador', HOY, almacen);
    try {
      const r = await c.callTool({ name: 'generar_documento', arguments: { tipo: 'pdf_carpeta_mes', mes: '2026-11' } });
      expect(r.isError).not.toBe(true);
      const datos = r.structuredContent as { documentoId: string; nombre: string };
      expect(datos.nombre).toBe('biv_carpeta_202611.pdf');
      const [doc] = await filas<{ ruta: string }>(`select ruta from documentos where id = $1`, [datos.documentoId]);
      const pdf = Buffer.from(almacen.datos.get(doc.ruta)!).toString('latin1');
      expect(pdf.startsWith('%PDF-')).toBe(true);
      expect(pdf).toMatch(/\/Subtype \/Image/);
      const vacio = await c.callTool({ name: 'generar_documento', arguments: { tipo: 'pdf_carpeta_mes', mes: '2026-08' } });
      expect((vacio.content as { text: string }[])[0].text).toMatch(/No hay compras, ventas ni facturas electrónicas anotadas en agosto 2026/);
    } finally {
      await c.close();
    }
    const peon = await llamar('peon', 'generar_documento', { tipo: 'pdf_carpeta_mes', mes: '2026-11' });
    expect(peon.error).toBe(true);
  });
});
