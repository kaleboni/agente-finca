import { beforeEach, describe, expect, it } from 'vitest';
import { avisosLoteEnRetiro, avisosSaleDeRetiro, retiroDe, retiros, sumarDias, type TratamientoParaRetiro } from '../src/calculos/retiro.js';
import { destinatarios } from '../src/calculos/recordatorios.js';
import { comoUsuario } from '../src/db/sesion.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';
import { herramientasDe, llamar as llamarEn, type Usuario } from './ayuda/mcp.js';

const t = (animalId: string, fecha: string, producto: string, retiroDias: number | null): TratamientoParaRetiro => ({ animalId, fecha, producto, retiroDias });

describe('cálculo del retiro', () => {
  it('con tratamientos superpuestos gana la fecha libre más lejana', () => {
    const m = retiros([t('a', '2026-12-01', 'Antibiótico', 21), t('a', '2026-12-05', 'Ivermectina', 35), t('a', '2026-12-10', 'Vitamina', 0)], '2026-12-17');
    expect(retiroDe(m, 'a')).toMatchObject({ estado: 'en_retiro', libreDesde: '2027-01-09', producto: 'Ivermectina', aplicado: '2026-12-05', faltanDias: 23 });
  });

  it('el día que se cumple ya es libre; un retiro de 0 días no detiene a nadie', () => {
    expect(retiros([t('a', '2026-12-01', 'Antibiótico', 16)], '2026-12-17').has('a')).toBe(false);
    expect(retiros([t('a', '2026-12-01', 'Antibiótico', 17)], '2026-12-17').get('a')?.libreDesde).toBe('2026-12-18');
    expect(retiros([t('a', '2026-12-17', 'Vitamina', 0)], '2026-12-17').has('a')).toBe(false);
  });

  it('un producto sin dato detiene la venta durante un año; más viejo ya no', () => {
    const m = retiros([t('a', '2026-03-01', 'Vitamina AD3', null), t('b', '2025-12-01', 'Vitamina AD3', null), t('a', '2026-12-10', 'Ivermectina', 35)], '2026-12-17');
    expect(retiroDe(m, 'a')).toMatchObject({ estado: 'sin_dato', libreDesde: '2027-01-14', sinDato: [{ producto: 'Vitamina AD3', aplicado: '2026-03-01' }] });
    expect(m.has('b')).toBe(false);
  });

  it('se evalúa en el día de la venta; lo aplicado después también cuenta (una fecha vieja no lo esquiva)', () => {
    const lista = [t('a', '2026-12-10', 'Ivermectina', 35), t('b', '2026-12-20', 'Antibiótico', 21)];
    expect(retiros(lista, '2026-12-15').get('b')?.libreDesde).toBe('2027-01-10');
    expect(retiros(lista, '2027-01-14').has('a')).toBe(false);
    expect(retiros(lista, '2027-01-13').has('a')).toBe(true);
  });

  it('el aviso de los que salen de retiro va por fecha, solo para la semana que viene, y lo ve el peón', () => {
    const m = retiros([t('a', '2026-11-20', 'Ivermectina', 30), t('b', '2026-11-20', 'Ivermectina', 30), t('c', '2026-12-10', 'Ivermectina', 35)], '2026-12-17');
    const avisos = avisosSaleDeRetiro(['a', 'b', 'c'].map((id) => ({ id, arete: id.toUpperCase(), retiro: retiroDe(m, id) })), '2026-12-17');
    expect(avisos).toEqual([{ tipo: 'sale_de_retiro', refId: '2026-12-20', dinero: false, texto: 'Salen de retiro el 20/12/2026: A y B (Ivermectina). Desde ese día se pueden vender.' }]);
    const miembros = [{ usuarioId: 'p', rol: 'peon' as const }, { usuarioId: 'c', rol: 'contador' as const }];
    expect(destinatarios('sale_de_retiro', false, miembros)).toEqual(['p']);
    expect(destinatarios('lote_en_retiro', true, miembros)).toEqual([]);
  });

  it('el aviso del lote forzado nombra los animales que siguen en retiro y es de plata', () => {
    const m = retiros([t('a', '2026-12-10', 'Ivermectina', 35)], '2026-12-17');
    const [aviso] = avisosLoteEnRetiro([{ id: 'L1', fecha: '2026-12-16', subasta: 'Cañas', motivo: 'Lo pidió el comprador',
      animales: [{ arete: '5560', retiro: retiroDe(m, 'a') }, { arete: '5561', retiro: retiroDe(m, 'b') }] }]);
    expect(aviso).toMatchObject({ tipo: 'lote_en_retiro', refId: 'L1', dinero: true });
    expect(aviso.texto).toMatch(/5560 en retiro hasta el 14\/01\/2027 \(Ivermectina\)\. Motivo del dueño: Lo pidió el comprador/);
    expect(aviso.texto).not.toMatch(/5561/);
  });

  it('suma días cruzando el año', () => {
    expect(sumarDias('2026-12-20', 35)).toBe('2027-01-24');
  });
});

let db: Db;
const HOY = '2026-12-17';
const llamar = (u: Usuario, h: string, args: Record<string, unknown> = {}, hoy = HOY) => llamarEn(db, u, h, args, hoy);
const filas = async <T>(sql: string, params: unknown[] = []) => db.transaccion(async (tx) => (await tx.query<T>(sql, params)).rows);
const lote = (extra: Record<string, unknown> = {}) => ({
  fecha: HOY, subasta: 'Cañas', comisionPct: 3.5, animales: [{ arete: '5560', pesoKg: 420, precioKg: 1500 }, { arete: '5562', pesoKg: 410, precioKg: 1500 }], ...extra,
});

describe('retiro en la finca', () => {
  beforeEach(async () => {
    db = await crearDbPrueba();
    await sembrar(db);
    await llamar('dueno', 'registrar_compra', {
      fecha: '2026-10-01', subasta: 'Kiko Alfaro', numeroFactura: 'KA-1', zona: 'Bajo 1',
      animales: ['5560', '5561', '5562'].map((arete) => ({ arete, tipo: 'Toro', pesoKg: 300, precioKg: 1500 })),
    }, '2026-10-01');
  });

  it('un producto nuevo sin días de retiro no se guarda; con los días queda en el catálogo y la próxima vez no se pregunta', async () => {
    const sin = await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', cantidad: 6 }] }] });
    expect(sin.error).toBe(true);
    expect(sin.texto).toMatch(/No se guardó nada: falta el tiempo de retiro de Ivermectina/);
    expect(await filas(`select 1 from tratamientos`)).toHaveLength(0);

    const con = await llamar('admin', 'registrar_tratamiento', {
      fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', cantidad: 6, retiroDias: 35 }] }] });
    expect(con.error).toBe(false);
    expect(con.texto).toMatch(/Ivermectina: 35 días de retiro, no se pueden vender antes del 14\/01\/2027/);
    expect((await llamar('peon', 'medicamentos')).datos.medicamentos).toEqual([expect.objectContaining({ nombre: 'Ivermectina', retiroDias: 35 })]);

    // La segunda vez, con otra forma de escribirlo, lo toma del catálogo.
    const otra = await llamar('admin', 'registrar_tratamiento', { fecha: HOY, aplicaciones: [{ aretes: ['5561'], productos: [{ producto: 'ivermectina ', cantidad: 6 }] }] });
    expect(otra.error).toBe(false);
    expect(await filas(`select retiro_dias, libre_desde from tratamientos order by fecha`)).toEqual([
      { retiro_dias: 35, libre_desde: '2027-01-14' }, { retiro_dias: 35, libre_desde: '2027-01-21' }]);
  });

  it('corregir los días cambia a los que siguen en retiro y a los sin dato, no a los que ya salieron', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-10-05', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5561'], productos: [{ producto: 'Ivermectina' }] }] });
    // Un tratamiento anotado antes de que existiera el retiro.
    const animal = (await filas<{ id: string }>(`select id from animales where arete = '5562'`))[0].id;
    await db.transaccion((tx) => tx.query(`insert into tratamientos (empresa_id, grupo, fecha, animal_id, producto) values ($1, gen_random_uuid(), '2026-12-01', $2, 'IVERMECTINA')`, [IDS.biv, animal]));
    expect((await llamar('peon', 'animales_en_retiro')).texto).toMatch(/Sin dato de retiro: IVERMECTINA/);

    // Bajar los días adelanta la venta: el administrador no puede, el dueño sí.
    const admin = await llamar('admin', 'configurar_medicamento', { producto: 'Ivermectina', retiroDias: 28 });
    expect(admin.texto).toMatch(/No se guardó nada: solo el dueño puede bajar los días de retiro de Ivermectina \(de 35 a 28\)/);
    expect((await llamar('admin', 'registrar_tratamiento', { fecha: HOY, aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 0 }] }] })).error).toBe(true);
    await expect(comoUsuario(db, { usuarioId: IDS.admin, canal: 'prueba' }, (tx) => tx.query(
      `update medicamentos set retiro_dias = 0 where empresa_id = $1`, [IDS.biv]))).rejects.toThrow(/Solo el dueño puede bajar/);
    await expect(comoUsuario(db, { usuarioId: IDS.admin, canal: 'prueba' }, async (tx) => {
      await tx.query(`select set_config('app.hoy', $1, true)`, [HOY]);
      await tx.query(`update tratamientos set retiro_dias = 0 where empresa_id = $1 and retiro_dias = 35`, [IDS.biv]);
    })).rejects.toThrow(/Solo el dueño puede adelantar/);
    const r = await llamar('dueno', 'configurar_medicamento', { producto: 'Ivermectina', retiroDias: 28 });
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/Ivermectina: 28 días de retiro para carne \(antes 35 días\)\. 2 tratamientos quedaron con estos días/);
    expect(await filas(`select a.arete, t.retiro_dias from tratamientos t join animales a on a.id = t.animal_id order by a.arete`)).toEqual([
      { arete: '5560', retiro_dias: 35 }, { arete: '5561', retiro_dias: 28 }, { arete: '5562', retiro_dias: 28 }]);
  });

  it('animales en retiro: toda la finca, por aretes con los libres, y en la fecha de la venta', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    const hoy = await llamar('peon', 'animales_en_retiro');
    expect(hoy.texto).toMatch(/1 animal no se puede vender hoy/);
    expect(hoy.datos.animales).toEqual([expect.objectContaining({ arete: '5560', zona: 'Bajo 1', libreDesde: '2027-01-14', faltanDias: 28 })]);
    expect((await llamar('peon', 'animales_en_retiro', { aretes: ['5560', '5561'] })).texto).toMatch(/Libres: 5561/);
    expect((await llamar('peon', 'animales_en_retiro', { zona: 'Bajo 1', fecha: '2027-01-14' })).texto).toMatch(/Ningún animal en retiro el 14\/01\/2027/);
  });

  it('el peón ve el retiro sin montos y no puede anotar medicamentos', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    const herramientas = await herramientasDe(db, 'peon');
    expect(herramientas).toEqual(expect.arrayContaining(['medicamentos', 'animales_en_retiro']));
    expect(herramientas).not.toContain('configurar_medicamento');
    const busca = await llamar('peon', 'buscar_animales');
    expect(busca.texto).toMatch(/En retiro, no se pueden vender hoy: 5560 en retiro hasta el 14\/01\/2027 \(Ivermectina\)/);
    expect(busca.texto).not.toMatch(/₡/);
    const historial = await llamar('peon', 'historial_animal', { arete: '5560' });
    expect(historial.texto).toMatch(/Retiro: en retiro hasta el 14\/01\/2027 \(Ivermectina\); no se puede vender todavía/);
    expect(historial.texto).not.toMatch(/₡/);
    expect((await llamar('peon', 'historial_animal', { arete: '5561' })).texto).toMatch(/Retiro: libre, se puede vender/);
    await expect(comoUsuario(db, { usuarioId: IDS.peon, canal: 'prueba' }, (tx) => tx.query(
      `insert into medicamentos (empresa_id, nombre, clave, retiro_dias) values ($1, 'X', 'x', 0)`, [IDS.biv]))).rejects.toThrow();
  });

  it('no se vende un animal en retiro: el lote no se crea y los animales siguen en la finca', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    const r = await llamar('admin', 'crear_lote_venta', lote());
    expect(r.error).toBe(true);
    expect(r.texto).toMatch(/No se creó el lote: hay animales en tiempo de retiro el 17\/12\/2026: 5560 en retiro hasta el 14\/01\/2027 \(Ivermectina\)/);
    expect(r.texto).toMatch(/Solo el dueño puede autorizar venderlos en retiro/);
    // El administrador no puede forzarlo aunque escriba un motivo.
    expect((await llamar('admin', 'crear_lote_venta', lote({ motivoRetiro: 'El comprador lo acepta' }))).error).toBe(true);
    // El dueño sin motivo tampoco: se le dice cómo.
    const dueno = await llamar('dueno', 'crear_lote_venta', lote());
    expect(dueno.texto).toMatch(/Si aun así los quiere vender, diga el motivo y queda anotado/);
    expect(await filas(`select 1 from ventas_lotes`)).toHaveLength(0);
    expect(await filas(`select estado from animales where arete = '5560'`)).toEqual([{ estado: 'en_finca' }]);
  });

  it('el administrador no saca a un animal de retiro cambiando la fecha, el producto o borrando el tratamiento', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    const id = (await filas<{ id: string }>(`select id from tratamientos`))[0].id;
    const fecha = await llamar('admin', 'editar_registro', { tabla: 'tratamientos', id, cambios: { fecha: '2026-10-02' } });
    expect(fecha.texto).toMatch(/Solo el dueño puede adelantar el día en que un animal sale de retiro\. No se guardó nada/);
    // A un producto sin dato y después 0 días a ese producto: frenado en el primer paso.
    const producto = await llamar('admin', 'editar_registro', { tabla: 'tratamientos', id, cambios: { producto: 'Vitamina rara' } });
    expect(producto.texto).toMatch(/con Vitamina rara el animal saldría antes de retiro \(sin dato de retiro en vez de 35\)/);
    const borrar = await llamar('admin', 'eliminar_registro', { tabla: 'tratamientos', id, descripcion: 'registro de prueba' });
    expect(borrar.texto).toMatch(/Solo el dueño puede borrar un tratamiento que tiene al animal en retiro/);
    expect(await filas(`select fecha, producto, retiro_dias from tratamientos`)).toEqual([{ fecha: '2026-12-10', producto: 'Ivermectina', retiro_dias: 35 }]);
    // Ni pasándolo a otro animal directo en la base.
    await expect(comoUsuario(db, { usuarioId: IDS.admin, canal: 'prueba' }, async (tx) => {
      await tx.query(`select set_config('app.hoy', $1, true)`, [HOY]);
      await tx.query(`update tratamientos set animal_id = (select id from animales where arete = '5561') where id = $1`, [id]);
    })).rejects.toThrow(/Solo el dueño puede adelantar/);
    // Atrasar la fecha (alarga el retiro) o cambiar el motivo sí puede; el dueño puede todo.
    expect((await llamar('admin', 'editar_registro', { tabla: 'tratamientos', id, cambios: { motivo: 'rutina' } })).error).toBe(false);
    expect((await llamar('admin', 'editar_registro', { tabla: 'tratamientos', id, cambios: { fecha: '2026-12-12' } })).error).toBe(false);
    expect((await llamar('dueno', 'eliminar_registro', { tabla: 'tratamientos', id, descripcion: 'registro de prueba' })).error).toBe(false);
  });

  it('lo que ya salió de retiro es historia: el administrador lo corrige; un animal en retiro solo lo borra el dueño', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-10-05', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5561'], productos: [{ producto: 'Ivermectina' }] }] });
    const viejo = (await filas<{ id: string }>(`select t.id from tratamientos t join animales a on a.id = t.animal_id where a.arete = '5560'`))[0].id;
    expect((await llamar('admin', 'editar_registro', { tabla: 'tratamientos', id: viejo, cambios: { fecha: '2026-10-03' } })).error).toBe(false);
    expect((await llamar('admin', 'eliminar_registro', { tabla: 'tratamientos', id: viejo, descripcion: 'registro de prueba' })).error).toBe(false);
    const animal = (await filas<{ id: string }>(`select id from animales where arete = '5561'`))[0].id;
    expect((await llamar('admin', 'eliminar_registro', { tabla: 'animales', id: animal, descripcion: '5561, novillo' })).texto).toMatch(/5561 está en tiempo de retiro: solo el dueño lo puede borrar/);
    expect((await llamar('dueno', 'eliminar_registro', { tabla: 'animales', id: animal, descripcion: '5561, novillo' })).error).toBe(false);
    expect(await filas(`select 1 from tratamientos`)).toHaveLength(0);
  });

  it('una venta con fecha de antes del tratamiento tampoco lo esquiva', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    const r = await llamar('admin', 'crear_lote_venta', lote({ fecha: '2026-12-01' }));
    expect(r.texto).toMatch(/No se creó el lote: hay animales en tiempo de retiro el 01\/12\/2026: 5560 en retiro hasta el 14\/01\/2027/);
    expect(await filas(`select 1 from ventas_lotes`)).toHaveLength(0);
  });

  it('una venta anotada con fecha lejana se revisa a una semana', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    const r = await llamar('admin', 'crear_lote_venta', lote({ fecha: '2027-03-01' }));
    expect(r.texto).toMatch(/hay animales en tiempo de retiro el 24\/12\/2026 \(en una venta de más de una semana adelante, el retiro se revisa a 7 días\): 5560/);
    expect(await filas(`select 1 from ventas_lotes`)).toHaveLength(0);
  });

  it('corregir solo la forma de escribir el producto no le cambia los días', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-11-25', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 14 }] }] });
    await llamar('admin', 'configurar_medicamento', { producto: 'Ivermectina', retiroDias: 35 });
    const id = (await filas<{ id: string }>(`select id from tratamientos`))[0].id;
    expect((await llamar('admin', 'editar_registro', { tabla: 'tratamientos', id, cambios: { producto: 'IVERMECTINA' } })).error).toBe(false);
    // Subir a 35 lo volvió a poner en retiro (25/11 + 35 = 30/12); corregir la forma de escribir no le cambia los días.
    expect(await filas(`select producto, retiro_dias from tratamientos`)).toEqual([{ producto: 'IVERMECTINA', retiro_dias: 35 }]);
  });

  it('un producto sin dato también detiene la venta hasta saber los días', async () => {
    const animal = (await filas<{ id: string }>(`select id from animales where arete = '5562'`))[0].id;
    await db.transaccion((tx) => tx.query(`insert into tratamientos (empresa_id, grupo, fecha, animal_id, producto) values ($1, gen_random_uuid(), '2026-12-01', $2, 'Vitamina AD3')`, [IDS.biv, animal]));
    const r = await llamar('admin', 'crear_lote_venta', lote());
    expect(r.texto).toMatch(/5562 sin dato de retiro de Vitamina AD3.*De Vitamina AD3 no se sabe el retiro: si la etiqueta lo dice, anótelo con configurar_medicamento/);
    await llamar('admin', 'configurar_medicamento', { producto: 'vitamina ad3', retiroDias: 0 });
    expect((await llamar('admin', 'crear_lote_venta', lote())).error).toBe(false);
  });

  it('el dueño puede venderlo igual con su motivo: queda en el lote, en la auditoría y en los avisos de quien ve plata', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    const r = await llamar('dueno', 'crear_lote_venta', lote({ motivoRetiro: 'El comprador lo engorda dos meses más' }));
    expect(r.error).toBe(false);
    expect(r.texto).toMatch(/Van en tiempo de retiro, con permiso del dueño: 5560 en retiro hasta el 14\/01\/2027 \(Ivermectina\)\. Motivo: El comprador lo engorda dos meses más/);
    expect(await filas(`select retiro_forzado from ventas_lotes`)).toEqual([{ retiro_forzado: 'El comprador lo engorda dos meses más' }]);
    const [auditado] = await filas<{ motivo: string; usuario_id: string }>(
      `select despues->>'retiro_forzado' as motivo, usuario_id from auditoria where tabla = 'ventas_lotes' and accion = 'INSERT'`);
    expect(auditado).toEqual({ motivo: 'El comprador lo engorda dos meses más', usuario_id: IDS.dueno });

    expect((await llamar('dueno', 'avisos')).texto).toMatch(/El lote del 17\/12\/2026 en Cañas salió con animales en retiro: 5560 en retiro hasta el 14\/01\/2027/);
    expect((await llamar('peon', 'avisos')).texto).not.toMatch(/salió con animales en retiro/);
  });

  it('nadie más que el dueño pone el motivo, ni escribiendo directo en la base', async () => {
    await llamar('admin', 'crear_lote_venta', lote());
    const loteId = (await filas<{ id: string }>(`select id from ventas_lotes`))[0].id;
    await expect(comoUsuario(db, { usuarioId: IDS.admin, canal: 'prueba' }, (tx) => tx.query(
      `update ventas_lotes set retiro_forzado = 'Lo autorizo yo' where id = $1`, [loteId]))).rejects.toThrow(/Solo el dueño/);
    await comoUsuario(db, { usuarioId: IDS.admin, canal: 'prueba' }, (tx) => tx.query(`update ventas_lotes set camionero = 'Beto' where id = $1`, [loteId]));
  });

  it('los avisos avisan quiénes salen de retiro esta semana, también al peón', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-11-20', aplicaciones: [{ zona: 'Bajo 1', productos: [{ producto: 'Ivermectina', retiroDias: 30 }] }] }, '2026-11-20');
    const avisos = await llamar('peon', 'avisos');
    expect(avisos.texto).toMatch(/Salen de retiro el 20\/12\/2026: 5560, 5561 y 5562 \(Ivermectina\)/);
  });

  it('cambiar el producto de un tratamiento toma los días del producto nuevo; si lo saca antes de retiro, solo el dueño', async () => {
    await llamar('admin', 'registrar_tratamiento', { fecha: '2026-12-10', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }] });
    await llamar('admin', 'configurar_medicamento', { producto: 'Vitamina', retiroDias: 0 });
    const id = (await filas<{ id: string }>(`select id from tratamientos`))[0].id;
    const admin = await llamar('admin', 'editar_registro', { tabla: 'tratamientos', id, cambios: { producto: 'Vitamina' } });
    expect(admin.texto).toMatch(/No se guardó el cambio: con Vitamina el animal saldría antes de retiro/);
    expect(await filas(`select producto, retiro_dias from tratamientos`)).toEqual([{ producto: 'Ivermectina', retiro_dias: 35 }]);
    expect((await llamar('dueno', 'editar_registro', { tabla: 'tratamientos', id, cambios: { producto: 'Vitamina' } })).error).toBe(false);
    expect(await filas(`select retiro_dias from tratamientos`)).toEqual([{ retiro_dias: 0 }]);
    expect((await llamar('admin', 'crear_lote_venta', lote())).error).toBe(false);
  });
});
