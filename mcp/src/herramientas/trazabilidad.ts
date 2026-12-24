import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { veDinero } from '../auth/permisos.js';
import { FUENTES, LLENA_USTED, MAX_FILAS_GUIA, RECORDATORIOS, saleEnEstaVenta } from '../calculos/trazabilidad.js';
import { cargarAnimales, cargarMovimientos } from '../dominio/cargar.js';
import { animalesParaGuia, fincaParaGuia, ventasPorAnimal } from '../dominio/trazabilidad.js';
import { cargarLotes } from '../dominio/ventas.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';
import { agregar, buscarAnimalPorArete, buscarZona, LECTURA, normalizar, normalizarArete, zFecha } from './comun.js';
import { fecha, kg, tabla } from './formato.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * El final del arete («el 9413») solo encuentra animales en finca (buscarAnimalPorArete). Para la guía también sirve con uno que
 * salió en una venta cercana al día de salida: es justo el caso del peón que arma la guía de un lote ya anotado.
 * null si no hay ninguno; error si hay más de uno.
 */
async function vendidoPorFinalDeArete(tx: Tx, empresaId: string, dicho: string, ventas: Map<string, string>, salida: string): Promise<{ id: string } | null> {
  const digitos = dicho.replace(/\D/g, '');
  if (digitos.length < 3 || digitos.length >= 9 || digitos.length !== dicho.replace(/[\s.\-–]/g, '').length) return null;
  const vendidos = (await tx.query<{ id: string; arete: string }>(
    `select id, arete from animales where empresa_id = $1 and estado = 'vendido' and regexp_replace(arete, '\\D', '', 'g') like '%' || $2 order by arete`,
    [empresaId, digitos])).rows.filter((a) => ventas.has(a.id) && saleEnEstaVenta(ventas.get(a.id)!, salida));
  if (vendidos.length > 1) throw new ErrorFinca(`Hay ${vendidos.length} animales vendidos que terminan en ${digitos}: ${vendidos.slice(0, 6).map((a) => a.arete).join(', ')}. Diga el arete completo.`);
  return vendidos[0] ?? null;
}

/**
 * Asistente de trazabilidad de SENASA. SENASA no tiene API pública: aquí no se manda nada, se arman los datos para que la
 * persona llene la guía de movilización en Trazar-Agro (app, web u oficina de SENASA). Fuentes en calculos/trazabilidad.ts.
 */
export function registrarHerramientasTrazabilidad(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'guia_movilizacion', {
    description: 'Prepara los datos para llenar la guía de movilización de SENASA en Trazar-Agro, antes de que salgan animales de la finca '
      + '(a subasta, matadero u otra finca). Recibe unos aretes, una zona o un lote de venta ya creado: su fecha AAAA-MM-DD (cualquier puesto) '
      + 'o, para quien ve plata, su id o número de liquidación. Los animales que salieron en esa venta no cuentan como faltantes. '
      + 'Devuelve los datos de la finca (CUE, CVO y marca), cada animal con arete, sexo, tipo, raza, ingreso, peso y retiro, lo que le falta a cada uno '
      + '(arete de SENASA, sexo, retiro), lo que la persona llena en Trazar-Agro y los recordatorios con su fuente. No manda nada a SENASA.',
    inputSchema: {
      aretes: z.array(z.string().min(1)).min(1).optional(),
      zona: z.string().min(1).optional().describe('Los animales en finca de esa zona'),
      lote: z.string().min(1).optional().describe('Lote de venta: su fecha AAAA-MM-DD o, quien ve plata, su id o número de liquidación'),
      fecha: zFecha.optional().describe('Día de salida (para revisar el retiro). Si no se dice, hoy; con un lote, la fecha del lote'),
      destino: z.string().trim().min(1).max(120).optional().describe('A dónde van: subasta, matadero o finca, como lo dijo la persona'),
    },
    annotations: LECTURA,
  }, async (args: { aretes?: string[]; zona?: string; lote?: string; fecha?: string; destino?: string }, tx) => {
    const formas = [args.aretes, args.zona, args.lote].filter((x) => x !== undefined).length;
    if (formas !== 1) throw new ErrorFinca('Diga qué animales van en la guía: unos aretes, una zona o un lote de venta (solo una de las tres).');
    const hoy = ctx.hoy();
    let ids: string[] = [];
    let salida = args.fecha ?? hoy;
    let destino = args.destino ?? null;
    let deLote = false;
    let titulo = '';
    let notaVentas: string | null = null;

    if (args.lote && !veDinero(ctx.identidad.rol)) {
      // El peón no ve los lotes (están con la plata), pero sí los movimientos: los animales que salieron en una venta ese día.
      const ref = args.lote.trim();
      if (!FECHA.test(ref)) throw new ErrorFinca('El lote por id o número de liquidación lo ve quien ve plata. Dígame la fecha de la venta (AAAA-MM-DD) o los aretes de los animales que salen.');
      ids = [...new Set((await cargarMovimientos(tx, empresaId)).filter((m) => m.motivo === 'venta' && m.fecha === ref).map((m) => m.animalId))];
      if (!ids.length) throw new ErrorFinca(`No hay animales que salieran en una venta el ${fecha(ref)}. Dígame los aretes o la zona de los que salen.`);
      salida = args.fecha ?? ref;
      deLote = true;
      titulo = `venta del ${fecha(ref)}`;
      notaVentas = 'Van todos los animales vendidos ese día. Si salieron a lugares distintos, haga una guía por destino (pídala por aretes).';
    } else if (args.lote) {
      const lotes = await cargarLotes(tx, empresaId);
      const ref = args.lote.trim();
      const candidatos = UUID.test(ref) ? lotes.filter((l) => l.id === ref)
        : FECHA.test(ref) ? lotes.filter((l) => l.fecha === ref)
          : lotes.filter((l) => l.nLiquidacion !== null && normalizar(l.nLiquidacion) === normalizar(ref));
      if (!candidatos.length) throw new ErrorFinca(`No encontré el lote ${ref}. Use su id, el número de liquidación o la fecha (vea historial_ventas).`);
      if (candidatos.length > 1) throw new ErrorFinca(`Ese día hay ${candidatos.length} lotes (${candidatos.map((l) => l.subasta ?? 'sin subasta').join(', ')}). Diga cuál, con su id o número de liquidación.`);
      const lote = candidatos[0];
      ids = lote.ventas.map((v) => v.animalId);
      salida = args.fecha ?? lote.fecha;
      destino ??= lote.subasta;
      deLote = true;
      titulo = `lote del ${fecha(lote.fecha)}${lote.subasta ? ` (${lote.subasta})` : ''}`;
    } else if (args.zona) {
      const zona = await buscarZona(tx, empresaId, args.zona);
      ids = (await cargarAnimales(tx, empresaId, false, hoy)).filter((a) => a.estado === 'en_finca' && a.zonaId === zona.id).map((a) => a.id);
      if (!ids.length) throw new ErrorFinca(`No hay animales en ${zona.nombre}.`);
      titulo = `animales de ${zona.nombre}`;
    } else {
      const problemas: string[] = [];
      const vistos = new Set<string>();
      const ventas = await ventasPorAnimal(tx, empresaId);
      for (const dicho of args.aretes!) {
        if (vistos.has(normalizarArete(dicho))) continue;
        vistos.add(normalizarArete(dicho));
        try {
          const a = await buscarAnimalPorArete(tx, empresaId, dicho)
            .catch(async (e) => (await vendidoPorFinalDeArete(tx, empresaId, dicho, ventas, salida)) ?? Promise.reject(e));
          if (!ids.includes(a.id)) ids.push(a.id);
        } catch (e) {
          problemas.push((e as Error).message.replace(/\.$/, ''));
        }
      }
      if (problemas.length) throw new ErrorFinca(`No pude armar los datos de la guía: ${problemas.join('; ')}.`);
      titulo = `${ids.length} ${ids.length === 1 ? 'animal' : 'animales'}`;
      // Si todos salieron en ventas del mismo día y no dicen la fecha, la salida es ese día (la guía de ese lote).
      if (!args.fecha) {
        const dias = new Set(ids.map((id) => ventas.get(id) ?? null));
        const [dia] = [...dias];
        if (dias.size === 1 && dia) {
          const estados = await tx.query<{ estado: string }>(`select estado from animales where empresa_id = $1 and id = any($2::uuid[])`, [empresaId, ids]);
          if (estados.rows.every((a) => a.estado === 'vendido')) salida = dia;
        }
      }
    }

    const finca = await fincaParaGuia(tx, empresaId);
    const animales = await animalesParaGuia(tx, empresaId, ids, salida, hoy, deLote);
    const machos = animales.filter((a) => a.sexo === 'Macho').length;
    const hembras = animales.filter((a) => a.sexo === 'Hembra').length;
    const conFalta = animales.filter((a) => a.falta.length);
    const listos = animales.length - conFalta.length;
    const sinSexo = animales.length - machos - hembras;
    const vendidos = animales.filter((a) => a.vendidoEl);
    const diasVenta = [...new Set(vendidos.map((a) => a.vendidoEl!))].sort();
    const visibles = animales.slice(0, MAX_FILAS_GUIA);
    const ocultos = animales.slice(MAX_FILAS_GUIA);
    const ocultosConFalta = ocultos.filter((a) => a.falta.length);
    const recordatorios = RECORDATORIOS.filter((r) => r.enTexto === 'siempre' || (r.enTexto === 'sinCvo' && !finca.cvo));

    const texto = [
      `Datos para la guía de movilización (Trazar-Agro): ${titulo}, salida el ${fecha(salida)}.`,
      `Origen: ${finca.nombre}${finca.canton ? ` · ${finca.canton}` : ''} · CUE ${finca.cue ?? '(falta)'} · CVO ${finca.cvo ?? '(falta)'} · marca ${finca.marcaGanado ?? '(falta)'}`,
      `Destino: ${destino ?? '(dígalo usted en la guía)'}`,
      `${animales.length} ${animales.length === 1 ? 'animal' : 'animales'}: ${machos} ${machos === 1 ? 'macho' : 'machos'}, ${hembras} ${hembras === 1 ? 'hembra' : 'hembras'}`
        + `${sinSexo ? `, ${sinSexo} sin sexo anotado` : ''}.`
        + (vendidos.length && !deLote ? ` ${vendidos.length === animales.length ? 'Todos salieron' : `${vendidos.length} salieron`} en la venta del ${diasVenta.map(fecha).join(' y ')}: van en esta guía.` : ''),
      ...(notaVentas ? [notaVentas] : []),
      '',
      tabla(['Arete', 'Sexo', 'Tipo', 'Raza', 'Ingreso', 'Peso', 'Falta'],
        visibles.map((a) => [a.arete || '(sin arete)', a.sexo, a.tipo, a.raza, fecha(a.ingreso), kg(a.pesoKg), a.falta.join('; ') || 'listo'])),
      ...(ocultos.length ? [`Y ${ocultos.length} ${ocultos.length === 1 ? 'animal' : 'animales'} más`
        + (ocultosConFalta.length ? `; con algo en «Falta»: ${ocultosConFalta.slice(0, 10).map((a) => a.arete || '(sin arete)').join(', ')}${ocultosConFalta.length > 10 ? ` (y ${ocultosConFalta.length - 10} más)` : ''}.` : ', todos listos.')] : []),
      '',
      conFalta.length ? `Listos para la guía: ${listos} de ${animales.length}. Revise los que tienen algo en «Falta» antes de que salgan.`
        : animales.length === 1 ? 'El animal está listo para la guía.' : `Los ${animales.length} están listos para la guía.`,
      ...(finca.falta.length ? [`De la finca falta: ${finca.falta.join(', ')}. `
        + (finca.guardados ? 'El dueño lo puede anotar en el perfil de la finca.' : 'Todavía no se puede anotar en la app: escríbalo en la guía.')] : []),
      `Lo llena usted en Trazar-Agro: ${LLENA_USTED.join('; ')}.`,
      ...recordatorios.map((r) => `- ${r.texto}`),
      `Esto no se manda a SENASA: la guía se hace en Trazar-Agro (app o web) o en la oficina de SENASA. Fuente: ${FUENTES.decreto44336}`,
    ].join('\n');

    return {
      texto,
      datos: {
        fechaSalida: salida, destino, origen: finca, animales,
        totales: { animales: animales.length, machos, hembras, listos },
        conFalta: conFalta.map((a) => ({ arete: a.arete, falta: a.falta })),
        llenaUsted: LLENA_USTED, recordatorios: RECORDATORIOS.map(({ texto: t, fuente }) => ({ texto: t, fuente })),
      },
    };
  });
}
