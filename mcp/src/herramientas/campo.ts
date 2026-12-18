import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { HALLAZGO_LEGIBLE, normalizarTexto, TIPOS_HALLAZGO, type TipoHallazgo } from '../calculos/salud.js';
import { cargarAnimales } from '../dominio/cargar.js';
import { retiroDe, sumarDias } from '../calculos/retiro.js';
import { cargarMedicamentos, guardarMedicamento, retirosDeEmpresa } from '../dominio/retiro.js';
import { cargarPlanes, estadoPlanesDeEmpresa, hallazgosAbiertos } from '../dominio/salud.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';
import { agregar, buscarAnimalPorArete, buscarZona, LECTURA, REGISTRO, zFecha } from './comun.js';
import { fecha, numero, tabla } from './formato.js';

const UNIDADES = ['cc', 'ml', 'g', 'kg', 'dosis', 'unidad'] as const;
type Unidad = (typeof UNIDADES)[number];

interface Producto { producto: string; cantidad?: number; unidad?: Unidad; retiroDias?: number }
interface Aplicacion { aretes?: string[]; zona?: string; productos: Producto[]; motivo?: string; obs?: string }

/** "10 cc" / "1 dosis" / "—". */
const dosis = (cantidad: number | null, unidad: string | null) => (cantidad === null ? '—' : `${numero(Number(cantidad))} ${unidad ?? ''}`.trim());

/** "5560, 5561 y 5562" (hasta 5); si son más, "12 animales". */
const listaCorta = (aretes: string[]) => {
  if (aretes.length > 5) return `${aretes.length} animales`;
  return aretes.length === 1 ? aretes[0] : `${aretes.slice(0, -1).join(', ')} y ${aretes[aretes.length - 1]}`;
};

/** Los animales en finca de una zona en una fecha. */
async function animalesDeZona(tx: Tx, empresaId: string, zonaId: string, dia: string) {
  return (await cargarAnimales(tx, empresaId, false, dia)).filter((a) => a.estado === 'en_finca' && a.zonaId === zonaId && a.fechaIngreso <= dia);
}

export function registrarHerramientasCampo(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'registrar_tratamiento', {
    description: 'Anota lo que se le aplicó a uno o varios animales: vitaminas, desparasitante, antibiótico, vacuna, baño, spray, remarcado… '
      + 'con la cantidad (cc, ml, g, dosis) y el motivo. Cada aplicación va por aretes o por zona (todos los animales en finca de esa zona). '
      + 'Si a cada animal le pusieron algo distinto, una aplicación por animal. Lo que no lleva cantidad (remarcado, spray) va sin cantidad. '
      + 'Cada producto necesita sus días de retiro para carne: los que ya están en `medicamentos` los toma de ahí; para uno nuevo, '
      + 'pregunte antes cuántos días dice la etiqueta (0 si no tiene) y mándelos en retiroDias. Sin ese dato no guarda nada.',
    inputSchema: {
      fecha: zFecha,
      aplicaciones: z.array(z.object({
        aretes: z.array(z.string().min(1)).optional().describe('Aretes de los animales'),
        zona: z.string().optional().describe('O una zona: se aplica a todos los animales en finca de esa zona'),
        productos: z.array(z.object({
          producto: z.string().min(1).max(80).describe('Vitamina, Desparasitante, Antibiótico, Ivermectina, Spray cicatrizante, Remarcado…'),
          cantidad: z.number().positive().optional(),
          unidad: z.enum(UNIDADES).optional().describe('cc si no se dice otra cosa'),
          retiroDias: z.number().int().min(0).max(365).optional()
            .describe('Días de retiro para carne que dice la etiqueta (0 si no tiene). Solo si la persona lo dijo: hace falta la primera vez que la finca usa el producto, o para corregirlo'),
        })).min(1),
        motivo: z.string().max(200).optional().describe('Por qué: rutina, herida, cojera, gusanera…'),
        obs: z.string().max(500).optional(),
      })).min(1),
    },
    annotations: REGISTRO,
  }, async (args: { fecha: string; aplicaciones: Aplicacion[] }, tx) => {
    if (args.fecha > ctx.hoy()) throw new ErrorFinca('No se guardó nada: la fecha es futura.');
    // Días de retiro: los dichos ahora mandan; si no, los del catálogo; si no hay ninguno, no se guarda nada.
    const catalogo = await cargarMedicamentos(tx, empresaId);
    const dichos = new Map<string, { nombre: string; dias: number }>();
    const faltan = new Map<string, string>();
    for (const p of args.aplicaciones.flatMap((ap) => ap.productos)) {
      const clave = normalizarTexto(p.producto);
      if (p.retiroDias !== undefined) {
        const otro = dichos.get(clave);
        if (otro && otro.dias !== p.retiroDias) throw new ErrorFinca(`No se guardó nada: ${p.producto.trim()} viene con ${otro.dias} y con ${p.retiroDias} días de retiro. ¿Cuál dice la etiqueta?`);
        dichos.set(clave, { nombre: p.producto, dias: p.retiroDias });
      } else if (!catalogo.has(clave)) faltan.set(clave, p.producto.trim());
    }
    for (const clave of dichos.keys()) faltan.delete(clave);
    if (faltan.size) {
      throw new ErrorFinca(`No se guardó nada: falta el tiempo de retiro de ${[...faltan.values()].join(', ')}. `
        + 'Pregunte cuántos días de retiro para carne dice la etiqueta (0 si no tiene) y vuelva a anotarlo con esos días.');
    }
    const cambios: string[] = [];
    for (const { nombre, dias } of dichos.values()) {
      const g = await guardarMedicamento(tx, empresaId, nombre, dias, ctx.hoy(), ctx.identidad.rol);
      if (g.antes !== null && g.antes !== dias) cambios.push(`${g.nombre}: el retiro pasó de ${g.antes} a ${dias} días${g.actualizados ? ` (${g.actualizados} tratamientos anteriores al día)` : ''}.`);
    }
    const diasDe = (producto: string) => dichos.get(normalizarTexto(producto))?.dias ?? catalogo.get(normalizarTexto(producto))!.retiroDias;
    const grupo = (await tx.query<{ id: string }>(`select gen_random_uuid() as id`)).rows[0].id;
    const filas: (string | number | null)[][] = [];
    let total = 0;
    for (const ap of args.aplicaciones) {
      if (!ap.aretes?.length === !ap.zona) throw new ErrorFinca('No se guardó nada: cada aplicación va con aretes o con una zona (una de las dos).');
      let animales: { id: string; arete: string }[];
      let quienes: string;
      if (ap.zona) {
        const zona = await buscarZona(tx, empresaId, ap.zona);
        animales = await animalesDeZona(tx, empresaId, zona.id, args.fecha);
        if (!animales.length) throw new ErrorFinca(`No se guardó nada: no hay animales en ${zona.nombre} el ${fecha(args.fecha)}.`);
        quienes = `${zona.nombre} (${animales.length})`;
      } else {
        animales = [];
        for (const arete of ap.aretes!) {
          const a = await buscarAnimalPorArete(tx, empresaId, arete);
          if (a.estado !== 'en_finca') throw new ErrorFinca(`No se guardó nada: el animal ${a.arete} ya no está en finca.`);
          if (args.fecha < a.fecha_ingreso) throw new ErrorFinca(`No se guardó nada: el ${a.arete} entró el ${fecha(a.fecha_ingreso)}, después de esa fecha.`);
          if (animales.some((x) => x.id === a.id)) continue;
          animales.push({ id: a.id, arete: a.arete });
        }
        quienes = listaCorta(animales.map((a) => a.arete || 'sin arete'));
      }
      for (const a of animales) {
        for (const p of ap.productos) {
          const unidad = p.cantidad === undefined ? null : p.unidad ?? 'cc';
          await tx.query(
            `insert into tratamientos (empresa_id, grupo, fecha, animal_id, producto, cantidad, unidad, motivo, obs, retiro_dias) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [empresaId, grupo, args.fecha, a.id, p.producto.trim(), p.cantidad ?? null, unidad, ap.motivo ?? null, ap.obs ?? null, diasDe(p.producto)]);
          total++;
        }
      }
      filas.push([quienes, ap.productos.map((p) => `${p.producto.trim()}${p.cantidad === undefined ? '' : ` ${dosis(p.cantidad, p.unidad ?? 'cc')}`}`).join(', '), ap.motivo ?? null]);
    }
    // Una línea por producto con retiro: desde qué día esos animales se pueden vender.
    const conRetiro = new Map<string, { producto: string; dias: number; libreDesde: string }>();
    for (const p of args.aplicaciones.flatMap((ap) => ap.productos)) {
      const dias = diasDe(p.producto);
      const clave = normalizarTexto(p.producto);
      if (dias > 0 && !conRetiro.has(clave)) conRetiro.set(clave, { producto: p.producto.trim(), dias, libreDesde: sumarDias(args.fecha, dias) });
    }
    const retiro = [...conRetiro.values()];
    const lineasRetiro = retiro.map((r) => r.libreDesde > ctx.hoy()
      ? `${r.producto}: ${r.dias} días de retiro, no se pueden vender antes del ${fecha(r.libreDesde)}.`
      : `${r.producto}: ${r.dias} días de retiro, ya cumplidos el ${fecha(r.libreDesde)}.`);
    return {
      texto: [`Tratamientos del ${fecha(args.fecha)} anotados.`, '', tabla(['Animales', 'Qué se aplicó', 'Motivo'], filas),
        ...(lineasRetiro.length || cambios.length ? ['', ...lineasRetiro, ...cambios] : [])].join('\n'),
      datos: { grupo, registros: total, retiro },
    };
  });

  agregar(server, ctx, 'tratamientos', {
    description: 'Historial sanitario: qué se le ha aplicado a un animal, a los de una zona o de un producto, en un rango de fechas. '
      + 'Trae los totales por producto (por ejemplo, cuántos cc de desparasitante se usaron en el mes).',
    inputSchema: {
      arete: z.string().optional(),
      zona: z.string().optional().describe('Los animales que están hoy en esa zona'),
      producto: z.string().optional().describe('Parte del nombre, sin importar tildes'),
      desde: zFecha.optional(),
      hasta: zFecha.optional(),
    },
    annotations: LECTURA,
  }, async (args: { arete?: string; zona?: string; producto?: string; desde?: string; hasta?: string }, tx) => {
    let ids: string[] | null = null;
    if (args.arete) ids = [(await buscarAnimalPorArete(tx, empresaId, args.arete)).id];
    if (args.zona) {
      const zona = await buscarZona(tx, empresaId, args.zona);
      ids = (await animalesDeZona(tx, empresaId, zona.id, ctx.hoy())).map((a) => a.id);
    }
    const filas = (await tx.query<{ id: string; fecha: string; arete: string; producto: string; cantidad: number | null; unidad: string | null; motivo: string | null }>(
      `select t.id, t.fecha, a.arete, t.producto, t.cantidad, t.unidad, t.motivo
         from tratamientos t join animales a on a.id = t.animal_id
        where t.empresa_id = $1 and ($2::uuid[] is null or t.animal_id = any($2))
          and ($3::date is null or t.fecha >= $3) and ($4::date is null or t.fecha <= $4)
        order by t.fecha desc, t.creado_en desc`, [empresaId, ids, args.desde ?? null, args.hasta ?? null])).rows
      .filter((t) => !args.producto || normalizarTexto(t.producto).includes(normalizarTexto(args.producto)));
    if (!filas.length) return { texto: 'No hay tratamientos anotados con eso.', datos: { tratamientos: [] } };
    const totales = new Map<string, { veces: number; cantidad: number; unidad: string | null }>();
    for (const t of filas) {
      const k = `${normalizarTexto(t.producto)}|${t.unidad ?? ''}`;
      const x = totales.get(k) ?? { veces: 0, cantidad: 0, unidad: t.unidad };
      totales.set(k, { veces: x.veces + 1, cantidad: x.cantidad + Number(t.cantidad ?? 0), unidad: t.unidad });
    }
    const nombre = new Map(filas.map((t) => [`${normalizarTexto(t.producto)}|${t.unidad ?? ''}`, t.producto]));
    const visibles = filas.slice(0, 60);
    return {
      texto: `${filas.length} aplicaciones${filas.length > visibles.length ? ` (las ${visibles.length} más recientes abajo)` : ''}.\n\n`
        + `${tabla(['Producto', 'Veces', 'Total'], [...totales].map(([k, v]) => [nombre.get(k)!, v.veces, v.unidad ? dosis(v.cantidad, v.unidad) : '—']))}\n\n`
        + tabla(['Fecha', 'Arete', 'Producto', 'Cantidad', 'Motivo'], visibles.map((t) => [fecha(t.fecha), t.arete || '—', t.producto, dosis(t.cantidad, t.unidad), t.motivo])),
      datos: { tratamientos: visibles },
    };
  });

  agregar(server, ctx, 'medicamentos', {
    description: 'Los productos que usa la finca con sus días de retiro para carne (lo que dice la etiqueta). Mírelo antes de anotar un tratamiento: '
      + 'si un producto no está, pregunte sus días de retiro antes de mostrar la tarjeta.',
    inputSchema: {},
    annotations: LECTURA,
  }, async (_args: Record<string, never>, tx) => {
    const lista = [...(await cargarMedicamentos(tx, empresaId)).values()];
    if (!lista.length) {
      return { texto: 'Todavía no hay productos con días de retiro: se anotan la primera vez que se aplica cada uno.', datos: { medicamentos: [] } };
    }
    return {
      texto: tabla(['Producto', 'Retiro carne'], lista.map((m) => [m.nombre, m.retiroDias ? `${m.retiroDias} días` : 'sin retiro'])),
      datos: { medicamentos: lista.map((m) => ({ id: m.id, nombre: m.nombre, retiroDias: m.retiroDias })) },
    };
  });

  agregar(server, ctx, 'configurar_medicamento', {
    description: 'Anota o corrige los días de retiro para carne de un producto (lo que dice la etiqueta; 0 si no tiene). Vale para lo que se anote de ahí en adelante, '
      + 'para los tratamientos de ese producto que no tenían el dato y para los animales que siguen en retiro por él. Los que ya salieron de retiro quedan como estaban. '
      + 'Bajar los días solo lo puede hacer el dueño.',
    inputSchema: {
      producto: z.string().min(1).max(80).describe('El producto con el nombre que ya usa la finca (vea medicamentos)'),
      retiroDias: z.number().int().min(0).max(365).describe('Días de retiro para carne de la etiqueta; 0 si no tiene'),
    },
    annotations: REGISTRO,
  }, async (args: { producto: string; retiroDias: number }, tx) => {
    const g = await guardarMedicamento(tx, empresaId, args.producto, args.retiroDias, ctx.hoy(), ctx.identidad.rol);
    const antes = g.antes === null ? 'nuevo' : g.antes === g.retiroDias ? 'ya estaba así' : `antes ${g.antes} días`;
    return {
      texto: `${g.nombre}: ${g.retiroDias ? `${g.retiroDias} días de retiro para carne` : 'sin retiro'} (${antes}).`
        + (g.actualizados ? ` ${g.actualizados} ${g.actualizados === 1 ? 'tratamiento quedó' : 'tratamientos quedaron'} con estos días.` : ''),
      datos: g,
    };
  });

  agregar(server, ctx, 'animales_en_retiro', {
    description: 'Qué animales no se pueden vender todavía por el tiempo de retiro de un medicamento: hasta qué día, por qué producto y cuándo se aplicó. '
      + 'Toda la finca, una zona o unos aretes (de esos dice también si están libres). Con fecha, cómo estarán ese día (el de la subasta). '
      + 'Avisa a cuáles les pusieron un producto sin dato de retiro: esos no se venden hasta que alguien diga los días de la etiqueta.',
    inputSchema: {
      zona: z.string().optional().describe('Solo los animales que están hoy en esa zona'),
      aretes: z.array(z.string().min(1)).optional().describe('Solo estos animales'),
      fecha: zFecha.optional().describe('El día en que se quiere vender (AAAA-MM-DD); por defecto hoy'),
    },
    annotations: LECTURA,
  }, async (args: { zona?: string; aretes?: string[]; fecha?: string }, tx) => {
    const dia = args.fecha ?? ctx.hoy();
    let animales = await cargarAnimales(tx, empresaId, false, ctx.hoy());
    if (args.aretes?.length) {
      const ids = new Set<string>();
      for (const arete of args.aretes) ids.add((await buscarAnimalPorArete(tx, empresaId, arete)).id);
      animales = animales.filter((a) => ids.has(a.id));
    } else animales = animales.filter((a) => a.estado === 'en_finca');
    if (args.zona) {
      const zona = await buscarZona(tx, empresaId, args.zona);
      animales = animales.filter((a) => a.zonaId === zona.id);
    }
    const mapa = await retirosDeEmpresa(tx, empresaId, dia, animales.map((a) => a.id));
    const detenidos = animales.map((a) => ({ arete: a.arete || 'sin arete', zona: a.zona, ...retiroDe(mapa, a.id) }))
      .filter((r) => r.estado !== 'libre')
      .sort((a, b) => (a.libreDesde ?? '9999').localeCompare(b.libreDesde ?? '9999') || a.arete.localeCompare(b.arete, 'es', { numeric: true }));
    const libres = args.aretes?.length ? animales.filter((a) => !mapa.has(a.id)).map((a) => a.arete || 'sin arete') : undefined;
    const cuando = dia === ctx.hoy() ? 'hoy' : `el ${fecha(dia)}`;
    const partes: string[] = [];
    if (!detenidos.length) partes.push(libres ? `Todos libres ${cuando}: se pueden vender.` : `Ningún animal en retiro ${cuando}: todos se pueden vender.`);
    else {
      partes.push(`${detenidos.length} ${detenidos.length === 1 ? 'animal no se puede vender' : 'animales no se pueden vender'} ${cuando}.`, '',
        tabla(['Arete', 'Zona', 'Producto', 'Aplicado', 'Libre desde', 'Faltan'], detenidos.map((r) => r.estado === 'sin_dato'
          ? [r.arete, r.zona, [...(r.producto ? [r.producto] : []), ...r.sinDato.map((x) => x.producto)].join(', '), fecha(r.sinDato.at(-1)!.aplicado),
            r.libreDesde ? `${fecha(r.libreDesde)} y sin dato` : 'sin dato', '—']
          : [r.arete, r.zona, r.producto, fecha(r.aplicado!), fecha(r.libreDesde!), `${r.faltanDias} días`])));
      const sinDato = [...new Set(detenidos.flatMap((r) => r.sinDato.map((x) => x.producto)))];
      if (sinDato.length) partes.push('', `Sin dato de retiro: ${sinDato.join(', ')}. Pregunte cuántos días dice la etiqueta y anótelo con configurar_medicamento.`);
      if (libres?.length) partes.push('', `Libres: ${libres.join(', ')}.`);
    }
    return { texto: partes.join('\n'), datos: { fecha: dia, animales: detenidos, ...(libres ? { libres } : {}) } };
  });

  agregar(server, ctx, 'plan_sanitario', {
    description: 'El calendario sanitario de la finca (por ejemplo, desparasitar cada 30 días, vitaminas cada 30) y, para cada cosa, '
      + 'cuántos animales están al día y a cuáles ya les toca.',
    inputSchema: {},
    annotations: LECTURA,
  }, async (_args: Record<string, never>, tx) => {
    const estados = await estadoPlanesDeEmpresa(tx, empresaId, ctx.hoy());
    if (!estados.length) {
      return { texto: 'La finca no tiene calendario sanitario. Se arma diciendo qué se aplica y cada cuántos días (por ejemplo, desparasitar cada 30 días).', datos: { planes: [] } };
    }
    const filas = estados.map((e) => [e.plan.nombre, `cada ${e.plan.cadaDias} días`, e.alDia, e.pendientes.length,
      e.pendientes.length ? listaCorta(e.pendientes.map((p) => p.arete || 'sin arete')) : '—']);
    return {
      texto: tabla(['Qué', 'Frecuencia', 'Al día', 'Les toca', 'Cuáles'], filas),
      datos: { planes: estados.map((e) => ({ ...e.plan, alDia: e.alDia, pendientes: e.pendientes })) },
    };
  });

  agregar(server, ctx, 'configurar_plan_sanitario', {
    description: 'Agrega o cambia una cosa del calendario sanitario: nombre (Desparasitar), la palabra con que se reconoce en los tratamientos '
      + '(desparasit) y cada cuántos días toca. Con activo=false deja de avisar.',
    inputSchema: {
      nombre: z.string().min(1).max(60),
      producto: z.string().min(2).max(60).describe('Palabra que aparece en el nombre del producto al anotarlo, por ejemplo "desparasit" o "vitamina"'),
      cadaDias: z.number().int().min(1).max(400),
      activo: z.boolean().optional(),
    },
    annotations: REGISTRO,
  }, async (args: { nombre: string; producto: string; cadaDias: number; activo?: boolean }, tx) => {
    const previo = (await cargarPlanes(tx, empresaId, false)).find((p) => normalizarTexto(p.nombre) === normalizarTexto(args.nombre));
    if (previo) {
      await tx.query(`update plan_sanitario set producto = $3, cada_dias = $4, activo = $5 where empresa_id = $1 and id = $2`,
        [empresaId, previo.id, args.producto.trim(), args.cadaDias, args.activo ?? true]);
    } else {
      await tx.query(`insert into plan_sanitario (empresa_id, nombre, producto, cada_dias, activo) values ($1, $2, $3, $4, $5)`,
        [empresaId, args.nombre.trim(), args.producto.trim(), args.cadaDias, args.activo ?? true]);
    }
    const estado = (await estadoPlanesDeEmpresa(tx, empresaId, ctx.hoy())).find((e) => normalizarTexto(e.plan.nombre) === normalizarTexto(args.nombre));
    const cola = args.activo === false ? 'Ya no avisa.'
      : estado ? `Hoy: ${estado.alDia} al día y ${estado.pendientes.length} a los que ya les toca.` : '';
    return { texto: `Listo: ${args.nombre.trim()} cada ${args.cadaDias} días. ${cola}`.trim(), datos: { nombre: args.nombre.trim() } };
  });

  agregar(server, ctx, 'registrar_revision', {
    description: 'Anota la revisión (ronda) de un potrero: cuántos animales se contaron y lo que se vio (vampiro, gusanera, cojera, herida, '
      + 'enfermo, flaco u otro), por arete si se sabe. Compara contra los que debería haber: si faltan, deja un hallazgo abierto "falta ganado".',
    inputSchema: {
      fecha: zFecha,
      zona: z.string().describe('Potrero o zona revisada'),
      contados: z.number().int().min(0),
      hallazgos: z.array(z.object({
        tipo: z.enum(TIPOS_HALLAZGO),
        arete: z.string().optional(),
        detalle: z.string().max(300).optional(),
      })).optional(),
      nota: z.string().max(500).optional(),
    },
    annotations: REGISTRO,
  }, async (args: { fecha: string; zona: string; contados: number; hallazgos?: { tipo: TipoHallazgo; arete?: string; detalle?: string }[]; nota?: string }, tx) => {
    if (args.fecha > ctx.hoy()) throw new ErrorFinca('No se guardó nada: la fecha es futura.');
    const zona = await buscarZona(tx, empresaId, args.zona);
    const esperados = (await animalesDeZona(tx, empresaId, zona.id, args.fecha)).length;
    const revisionId = (await tx.query<{ id: string }>(
      `insert into revisiones (empresa_id, fecha, zona_id, esperados, contados, nota) values ($1, $2, $3, $4, $5, $6) returning id`,
      [empresaId, args.fecha, zona.id, esperados, args.contados, args.nota ?? null])).rows[0].id;
    const vistos: (string | null)[][] = [];
    const faltan = esperados - args.contados;
    if (faltan > 0) {
      const detalle = `Faltan ${faltan}: se contaron ${args.contados} de ${esperados}.`;
      await tx.query(`insert into hallazgos (empresa_id, fecha, revision_id, zona_id, tipo, detalle) values ($1, $2, $3, $4, 'falta', $5)`,
        [empresaId, args.fecha, revisionId, zona.id, detalle]);
    }
    for (const h of args.hallazgos ?? []) {
      const animal = h.arete ? await buscarAnimalPorArete(tx, empresaId, h.arete) : null;
      await tx.query(`insert into hallazgos (empresa_id, fecha, revision_id, zona_id, animal_id, tipo, detalle) values ($1, $2, $3, $4, $5, $6, $7)`,
        [empresaId, args.fecha, revisionId, zona.id, animal?.id ?? null, h.tipo, h.detalle ?? null]);
      vistos.push([animal?.arete || '—', HALLAZGO_LEGIBLE[h.tipo], h.detalle ?? null]);
    }
    const conteo = faltan > 0 ? `**Faltan ${faltan}**: se contaron ${args.contados} de ${esperados}. Quedó como pendiente hasta que aparezcan.`
      : faltan < 0 ? `Se contaron ${args.contados} y deberían ser ${esperados}: ¿entró alguno sin anotar o se pasó de otro potrero?`
        : `Están completos: ${args.contados} de ${esperados}.`;
    return {
      texto: `Revisión de ${zona.nombre} del ${fecha(args.fecha)}. ${conteo}${vistos.length ? `\n\n${tabla(['Arete', 'Qué se vio', 'Detalle'], vistos)}` : ''}`,
      datos: { revisionId, esperados, contados: args.contados, faltan: Math.max(0, faltan), hallazgos: vistos.length },
    };
  });

  agregar(server, ctx, 'revisiones', {
    description: 'Las revisiones (rondas) de los potreros: cuándo se revisó cada uno por última vez y cómo salió el conteo.',
    inputSchema: { zona: z.string().optional(), desde: zFecha.optional() },
    annotations: LECTURA,
  }, async (args: { zona?: string; desde?: string }, tx) => {
    const zonaId = args.zona ? (await buscarZona(tx, empresaId, args.zona)).id : null;
    const filas = (await tx.query<{ fecha: string; zona: string; esperados: number; contados: number; hallazgos: number; nota: string | null }>(
      `select r.fecha, z.nombre as zona, r.esperados, r.contados, r.nota,
              (select count(*)::int from hallazgos h where h.revision_id = r.id and h.tipo <> 'falta') as hallazgos
         from revisiones r join zonas z on z.id = r.zona_id
        where r.empresa_id = $1 and ($2::uuid is null or r.zona_id = $2) and ($3::date is null or r.fecha >= $3)
        order by r.fecha desc, r.creado_en desc limit 40`, [empresaId, zonaId, args.desde ?? null])).rows;
    if (!filas.length) return { texto: 'No hay revisiones anotadas.', datos: { revisiones: [] } };
    return {
      texto: tabla(['Fecha', 'Zona', 'Contados', 'Debían', 'Hallazgos', 'Nota'],
        filas.map((r) => [fecha(r.fecha), r.zona, r.contados, r.esperados, r.hallazgos, r.nota])),
      datos: { revisiones: filas },
    };
  });

  agregar(server, ctx, 'hallazgos', {
    description: 'Lo que está pendiente de atender: animales picados de vampiro, con gusanera, cojos, heridos, enfermos o flacos, y ganado que falta. '
      + 'Con todos=true también los ya atendidos. Devuelve el id de cada uno para marcarlo atendido.',
    inputSchema: { todos: z.boolean().optional(), desde: zFecha.optional() },
    annotations: LECTURA,
  }, async (args: { todos?: boolean; desde?: string }, tx) => {
    if (!args.todos) {
      const abiertos = await hallazgosAbiertos(tx, empresaId);
      if (!abiertos.length) return { texto: 'No hay nada pendiente de atender.', datos: { hallazgos: [] } };
      return {
        texto: tabla(['Desde', 'Arete', 'Zona', 'Qué', 'Detalle', 'Id'],
          abiertos.map((h) => [fecha(h.fecha), h.arete, h.zona, HALLAZGO_LEGIBLE[h.tipo as TipoHallazgo] ?? h.tipo, h.detalle, h.id])),
        datos: { hallazgos: abiertos },
      };
    }
    const filas = (await tx.query<{ id: string; fecha: string; tipo: string; detalle: string | null; arete: string | null; zona: string | null; atendido_en: string | null; atencion: string | null }>(
      `select h.id, h.fecha, h.tipo, h.detalle, nullif(a.arete, '') as arete, z.nombre as zona, h.atendido_en, h.atencion
         from hallazgos h left join animales a on a.id = h.animal_id left join zonas z on z.id = h.zona_id
        where h.empresa_id = $1 and ($2::date is null or h.fecha >= $2) order by h.fecha desc limit 60`, [empresaId, args.desde ?? null])).rows;
    if (!filas.length) return { texto: 'No hay hallazgos anotados.', datos: { hallazgos: [] } };
    return {
      texto: tabla(['Fecha', 'Arete', 'Zona', 'Qué', 'Atendido', 'Cómo', 'Id'], filas.map((h) => [
        fecha(h.fecha), h.arete, h.zona, HALLAZGO_LEGIBLE[h.tipo as TipoHallazgo] ?? h.tipo, h.atendido_en ? fecha(h.atendido_en) : 'pendiente', h.atencion, h.id])),
      datos: { hallazgos: filas },
    };
  });

  agregar(server, ctx, 'atender_hallazgo', {
    description: 'Marca como atendidos uno o varios hallazgos (por su id, de la herramienta hallazgos) con la fecha y qué se hizo. '
      + 'Si se aplicó un producto, anótelo también con registrar_tratamiento.',
    inputSchema: {
      ids: z.array(z.string().min(1)).min(1),
      fecha: zFecha,
      atencion: z.string().min(1).max(300).describe('Qué se hizo: se curó, apareció en el potrero 2, se llamó al veterinario…'),
    },
    annotations: REGISTRO,
  }, async (args: { ids: string[]; fecha: string; atencion: string }, tx) => {
    const n = (await tx.query(
      `update hallazgos set atendido_en = $3, atencion = $4 where empresa_id = $1 and id::text = any($2) and atendido_en is null and fecha <= $3 returning id`,
      [empresaId, args.ids, args.fecha, args.atencion])).rows.length;
    if (n !== args.ids.length) throw new ErrorFinca('No se guardó nada: alguno no existe, ya estaba atendido o es de una fecha posterior.');
    return { texto: `Listo: ${n === 1 ? 'quedó atendido' : `${n} quedaron atendidos`} el ${fecha(args.fecha)}.`, datos: { atendidos: n } };
  });

  agregar(server, ctx, 'anotar_nota', {
    description: 'Guarda en la bitácora algo que la persona quiere que se recuerde ("acuérdese que…", "anote que…") y que no es un registro '
      + 'de otra herramienta. Puede ir ligado a un animal o a una zona y con un tema corto (veterinario, cercas, agua, contador…).',
    inputSchema: {
      texto: z.string().min(1).max(2000),
      fecha: zFecha.optional(),
      tema: z.string().max(60).optional(),
      arete: z.string().optional(),
      zona: z.string().optional(),
    },
    annotations: REGISTRO,
  }, async (args: { texto: string; fecha?: string; tema?: string; arete?: string; zona?: string }, tx) => {
    const animal = args.arete ? await buscarAnimalPorArete(tx, empresaId, args.arete) : null;
    const zona = args.zona ? await buscarZona(tx, empresaId, args.zona) : null;
    const dia = args.fecha ?? ctx.hoy();
    const id = (await tx.query<{ id: string }>(
      `insert into notas (empresa_id, fecha, texto, tema, animal_id, zona_id) values ($1, $2, $3, $4, $5, $6) returning id`,
      [empresaId, dia, args.texto.trim(), args.tema?.trim() || null, animal?.id ?? null, zona?.id ?? null])).rows[0].id;
    return { texto: `Anotado en la bitácora (${fecha(dia)}).`, datos: { notaId: id } };
  });

  agregar(server, ctx, 'buscar_notas', {
    description: 'Busca en la bitácora lo que se ha pedido recordar, por texto, tema, animal, zona o fechas.',
    inputSchema: {
      texto: z.string().max(100).optional().describe('Parte del texto, sin importar tildes'),
      tema: z.string().optional(),
      arete: z.string().optional(),
      zona: z.string().optional(),
      desde: zFecha.optional(),
      hasta: zFecha.optional(),
    },
    annotations: LECTURA,
  }, async (args: { texto?: string; tema?: string; arete?: string; zona?: string; desde?: string; hasta?: string }, tx) => {
    const animalId = args.arete ? (await buscarAnimalPorArete(tx, empresaId, args.arete)).id : null;
    const zonaId = args.zona ? (await buscarZona(tx, empresaId, args.zona)).id : null;
    const filas = (await tx.query<{ id: string; fecha: string; texto: string; tema: string | null; arete: string | null; zona: string | null }>(
      `select n.id, n.fecha, n.texto, n.tema, nullif(a.arete, '') as arete, z.nombre as zona
         from notas n left join animales a on a.id = n.animal_id left join zonas z on z.id = n.zona_id
        where n.empresa_id = $1 and ($2::uuid is null or n.animal_id = $2) and ($3::uuid is null or n.zona_id = $3)
          and ($4::date is null or n.fecha >= $4) and ($5::date is null or n.fecha <= $5)
        order by n.fecha desc, n.creado_en desc`, [empresaId, animalId, zonaId, args.desde ?? null, args.hasta ?? null])).rows
      .filter((n) => (!args.texto || normalizarTexto(n.texto).includes(normalizarTexto(args.texto)))
        && (!args.tema || normalizarTexto(n.tema ?? '').includes(normalizarTexto(args.tema))))
      .slice(0, 40);
    if (!filas.length) return { texto: 'No hay notas con eso en la bitácora.', datos: { notas: [] } };
    return {
      texto: tabla(['Fecha', 'Tema', 'Nota', 'Animal o zona'], filas.map((n) => [fecha(n.fecha), n.tema, n.texto, n.arete ?? n.zona])),
      datos: { notas: filas },
    };
  });
}
