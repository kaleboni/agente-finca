import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { veDinero } from '../auth/permisos.js';
import { FUENTES, LLENA_USTED, RECORDATORIOS } from '../calculos/trazabilidad.js';
import { cargarAnimales } from '../dominio/cargar.js';
import { animalesParaGuia, fincaParaGuia } from '../dominio/trazabilidad.js';
import { cargarLotes } from '../dominio/ventas.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, buscarAnimalPorArete, buscarZona, LECTURA, normalizar, normalizarArete, zFecha } from './comun.js';
import { fecha, kg, tabla } from './formato.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Asistente de trazabilidad de SENASA. SENASA no tiene API pública: aquí no se manda nada, se arman los datos para que la
 * persona llene la guía de movilización en Trazar-Agro (app, web u oficina de SENASA). Fuentes en calculos/trazabilidad.ts.
 */
export function registrarHerramientasTrazabilidad(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'guia_movilizacion', {
    description: 'Prepara los datos para llenar la guía de movilización de SENASA en Trazar-Agro, antes de que salgan animales de la finca '
      + '(a subasta, matadero u otra finca). Recibe unos aretes, una zona o un lote de venta ya creado (id, número de liquidación o fecha AAAA-MM-DD). '
      + 'Devuelve los datos de la finca (CUE, CVO y marca), cada animal con arete, sexo, tipo, raza, ingreso, peso y retiro, lo que le falta a cada uno '
      + '(arete de SENASA, sexo, retiro), lo que la persona llena en Trazar-Agro y los recordatorios con su fuente. No manda nada a SENASA.',
    inputSchema: {
      aretes: z.array(z.string().min(1)).min(1).optional(),
      zona: z.string().min(1).optional().describe('Los animales en finca de esa zona'),
      lote: z.string().min(1).optional().describe('Lote de venta: id, número de liquidación o fecha AAAA-MM-DD (si ese día hubo uno solo)'),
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

    if (args.lote) {
      // Los lotes de venta están en las tablas de plata: el peón no los ve (la base tampoco se los muestra).
      if (!veDinero(ctx.identidad.rol)) throw new ErrorFinca('Los lotes de venta los ve quien ve plata. Dígame los aretes o la zona de los animales que salen.');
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
      for (const dicho of args.aretes!) {
        if (vistos.has(normalizarArete(dicho))) continue;
        vistos.add(normalizarArete(dicho));
        try {
          const a = await buscarAnimalPorArete(tx, empresaId, dicho);
          if (!ids.includes(a.id)) ids.push(a.id);
        } catch (e) {
          problemas.push((e as Error).message.replace(/\.$/, ''));
        }
      }
      if (problemas.length) throw new ErrorFinca(`No pude armar los datos de la guía: ${problemas.join('; ')}.`);
      titulo = `${ids.length} ${ids.length === 1 ? 'animal' : 'animales'}`;
    }

    const finca = await fincaParaGuia(tx, empresaId);
    const animales = await animalesParaGuia(tx, empresaId, ids, salida, hoy, deLote);
    const machos = animales.filter((a) => a.sexo === 'Macho').length;
    const hembras = animales.filter((a) => a.sexo === 'Hembra').length;
    const conFalta = animales.filter((a) => a.falta.length);
    const listos = animales.length - conFalta.length;

    const texto = [
      `Datos para la guía de movilización (Trazar-Agro): ${titulo}, salida el ${fecha(salida)}.`,
      `Origen: ${finca.nombre}${finca.canton ? ` · ${finca.canton}` : ''} · CUE ${finca.cue ?? '(falta)'} · CVO ${finca.cvo ?? '(falta)'} · marca ${finca.marcaGanado ?? '(falta)'}`,
      `Destino: ${destino ?? '(dígalo usted en la guía)'}`,
      `${animales.length} ${animales.length === 1 ? 'animal' : 'animales'}: ${machos} ${machos === 1 ? 'macho' : 'machos'}, ${hembras} ${hembras === 1 ? 'hembra' : 'hembras'}`
        + `${animales.length - machos - hembras ? `, ${animales.length - machos - hembras} sin sexo anotado` : ''}.`,
      '',
      tabla(['Arete', 'Sexo', 'Tipo', 'Raza', 'Ingreso', 'Peso', 'Retiro', 'Falta'],
        animales.map((a) => [a.arete || '(sin arete)', a.sexo, a.tipo, a.raza, fecha(a.ingreso), kg(a.pesoKg), a.retiro, a.falta.join('; ') || 'listo'])),
      '',
      conFalta.length ? `Listos para la guía: ${listos} de ${animales.length}. Revise los que tienen algo en «Falta» antes de que salgan.`
        : animales.length === 1 ? 'El animal está listo para la guía.' : `Los ${animales.length} están listos para la guía.`,
      ...(finca.falta.length ? [`De la finca falta: ${finca.falta.join(', ')}. El dueño lo puede anotar en el perfil de la finca.`] : []),
      `Lo llena usted en Trazar-Agro: ${LLENA_USTED.join('; ')}.`,
      '',
      ...RECORDATORIOS.map((r) => `- ${r.texto}`),
      'Esto no se manda a SENASA: la guía se hace en Trazar-Agro (app o web) o en la oficina de SENASA.',
      `Fuentes: Decreto 44336 ${FUENTES.decreto44336} · Protocolo ${FUENTES.protocolo} · Decreto 37918 ${FUENTES.decreto37918}`,
    ].join('\n');

    return {
      texto,
      datos: {
        fechaSalida: salida, destino, origen: finca, animales,
        totales: { animales: animales.length, machos, hembras, listos },
        conFalta: conFalta.map((a) => ({ arete: a.arete, falta: a.falta })),
        llenaUsted: LLENA_USTED, recordatorios: RECORDATORIOS, fuentes: FUENTES,
      },
    };
  });
}
