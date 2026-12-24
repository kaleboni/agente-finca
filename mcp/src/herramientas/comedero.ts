import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DIAS_A_MOSTRAR, DIAS_SOBRA, DIAS_VACIO, LECTURA_LEGIBLE, LECTURAS, PCT_SOBRA_MIN, PCT_SUBIR, type Lectura } from '../calculos/comedero.js';
import { sumarDias } from '../calculos/retiro.js';
import { lecturasDesde, sugerenciaComedero, zonasEstabulado, type EstadoComedero, type ZonaEstabulado } from '../dominio/comedero.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import type { Tx } from '../tipos.js';
import { agregar, LECTURA, normalizar, REGISTRO, zFecha } from './comun.js';
import { fecha, numero, tabla } from './formato.js';

/** La sugerencia en palabras, con la receta insumo por insumo cuando hay que subir o bajar. Nunca lleva plata. */
export function textoSugerencia(e: EstadoComedero): string {
  if (e.estado === 'sin_estabulado') return 'La finca no tiene zonas de estabulado: la lectura de comedero es para el estabulado.';
  if (e.estado === 'sin_receta') return 'No hay receta del mixer vigente, así que no hay qué ajustar. Primero hay que anotar la receta.';
  if (e.estado === 'sin_animales') return 'Hoy no hay animales en el estabulado: no hay receta que ajustar.';
  const s = e.sugerencia;
  if (s.tipo === 'sin_lecturas') return s.motivo;
  if (s.tipo === 'mantener') return `**Mantener la receta.** ${s.motivo}`;
  const titulo = s.tipo === 'por_cabeza' && s.cabezas
    ? `${s.cabezas.hoy > s.cabezas.receta ? 'subir' : 'bajar'} la receta del mixer por cabeza, de ${s.cabezas.receta} a ${s.cabezas.hoy} cabezas`
    : `${s.tipo} la receta del mixer ${Math.abs(s.pct)} %`;
  return `**Sugerencia: ${titulo}.** ${s.motivo}\n\n`
    + tabla(['Insumo', 'Hoy por día', 'Sugerido por día', 'Diferencia'], e.lineas.map((l) => [
      l.insumo, `${numero(l.cantidadDiaria)} ${l.unidad}`, `${numero(l.sugerida)} ${l.unidad}`,
      `${l.diferencia > 0 ? '+' : ''}${numero(l.diferencia)} ${l.unidad}`]))
    + `\n\nEs una sugerencia: la receta no cambia hasta que se confirme el cambio en su tarjeta.`;
}

const legible = (l: Lectura, sobraPct: number | null) => `${LECTURA_LEGIBLE[l]}${sobraPct ? ` (${sobraPct} %)` : ''}`;

/** La zona activa del estabulado por nombre; sin nombre, la única que haya. */
function zonaDeLectura(zonas: ZonaEstabulado[], nombre: string | undefined, todas: { nombre: string; tipo: string; activa: boolean }[]): ZonaEstabulado {
  if (!zonas.length) throw new ErrorFinca('La finca no tiene zonas de estabulado: la lectura de comedero es para el estabulado.');
  const lista = zonas.map((z) => z.nombre).join(', ');
  if (!nombre?.trim()) {
    if (zonas.length === 1) return zonas[0];
    throw new ErrorFinca(`Hay ${zonas.length} zonas de estabulado (${lista}): diga de cuál es cada lectura.`);
  }
  const z = zonas.find((x) => normalizar(x.nombre) === normalizar(nombre));
  if (z) return z;
  const otra = todas.find((x) => normalizar(x.nombre) === normalizar(nombre));
  if (otra?.tipo === 'estabulado' && !otra.activa) throw new ErrorFinca(`${otra.nombre} está inactiva. La lectura de comedero es para: ${lista}.`);
  if (otra) throw new ErrorFinca(`${otra.nombre} no es del estabulado. La lectura de comedero es para: ${lista}.`);
  throw new ErrorFinca(`No encontré la zona ${nombre}. Zonas del estabulado: ${lista}.`);
}

interface LecturaPedida { zona?: string; lectura: Lectura; sobraPct?: number; nota?: string }

export function registrarHerramientasComedero(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'anotar_lectura_comedero', {
    description: 'Anota cómo quedó el comedero del estabulado en la mañana, antes del mixer: vacío (no quedó nada), justo (migajas o una capa '
      + 'delgada) o sobra (un cuarto o más de lo servido). Si sobró, puede llevar cuánto, a ojo, en % de lo servido (de 5 % para arriba; menos es justo). '
      + 'Una lectura por zona y por día: si ya había una de ese día, la reemplaza, salvo que la guardada se haya visto más tarde. '
      + 'Si hay varias zonas de estabulado, una lectura por cada una. Devuelve la sugerencia para la receta (si cambió el número de animales, '
      + 'primero el ajuste por cabeza).',
    inputSchema: {
      fecha: zFecha,
      lecturas: z.array(z.object({
        zona: z.string().optional().describe('Zona del estabulado; si hay una sola, se puede omitir'),
        lectura: z.enum(LECTURAS),
        sobraPct: z.number().int().min(0).max(100).optional().describe('Si sobró: cuánto, en % de lo servido (a ojo)'),
        nota: z.string().max(300).optional(),
      })).min(1).max(20),
    },
    annotations: REGISTRO,
  }, async (args: { fecha: string; lecturas: LecturaPedida[] }, tx: Tx) => {
    const hoy = ctx.hoy();
    if (args.fecha > hoy) throw new ErrorFinca('No se guardó nada: la fecha es futura.');
    const zonas = await zonasEstabulado(tx, empresaId);
    const todas = (await tx.query<{ nombre: string; tipo: string; activa: boolean }>(
      `select nombre, tipo, activa from zonas where empresa_id = $1`, [empresaId])).rows;
    const pedidas = args.lecturas.map((l) => ({ ...l, z: zonaDeLectura(zonas, l.zona, todas) }));
    const repetida = pedidas.find((p, i) => pedidas.findIndex((q) => q.z.id === p.z.id) !== i);
    if (repetida) throw new ErrorFinca(`${repetida.z.nombre} viene dos veces: una lectura por zona y por día.`);
    const raras = pedidas.filter((p) => p.lectura === 'vacio' && (p.sobraPct ?? 0) > 0);
    if (raras.length) throw new ErrorFinca(`Si el comedero de ${raras.map((p) => p.z.nombre).join(', ')} quedó vacío, no sobró nada: revise la lectura.`);
    const poquita = pedidas.filter((p) => p.lectura === 'sobra' && p.sobraPct !== undefined && p.sobraPct < PCT_SOBRA_MIN);
    if (poquita.length) {
      throw new ErrorFinca(`En ${poquita.map((p) => p.z.nombre).join(', ')} sobró menos de ${PCT_SOBRA_MIN} %: eso es «justo» (migajas o una capa `
        + 'delgada), no sobra. Anótelo como justo.');
    }

    const filas: (string | null)[][] = [];
    const reemplazos: string[] = [];
    const masNuevas: string[] = [];
    for (const p of pedidas) {
      const previa = (await tx.query<{ lectura: Lectura; sobra_pct: number | null; nota: string | null }>(
        `select lectura, sobra_pct, nota from lecturas_comedero where empresa_id = $1 and zona_id = $2 and fecha = $3`,
        [empresaId, p.z.id, args.fecha])).rows[0];
      const valores = [p.lectura, p.lectura === 'vacio' ? null : p.sobraPct ?? null, p.nota?.trim() || null];
      // Una sola sentencia: si llegan dos envíos a la vez de la misma zona y día, el segundo no choca con la regla de una por
      // día. Vale la que se vio más tarde (la hora que trae lo anotado sin señal, o ahora): una lectura vieja mandada sin
      // señal no pisa una más nueva anotada en el chat.
      const guardada = (await tx.query<{ nueva: boolean }>(
        `insert into lecturas_comedero (empresa_id, fecha, zona_id, lectura, sobra_pct, nota) values ($1, $2, $3, $4, $5, $6)
         on conflict (empresa_id, zona_id, fecha) do update
           set lectura = excluded.lectura, sobra_pct = excluded.sobra_pct, nota = excluded.nota,
               ocurrido_en = coalesce(excluded.ocurrido_en, excluded.creado_en)
         where coalesce(lecturas_comedero.ocurrido_en, lecturas_comedero.creado_en) <= coalesce(excluded.ocurrido_en, excluded.creado_en)
         returning (xmax = 0) as nueva`,
        [empresaId, args.fecha, p.z.id, ...valores])).rows[0];
      if (!guardada) {
        // Había una anotada después de esta: se queda esa.
        const queda = previa ?? (await tx.query<{ lectura: Lectura; sobra_pct: number | null; nota: string | null }>(
          `select lectura, sobra_pct, nota from lecturas_comedero where empresa_id = $1 and zona_id = $2 and fecha = $3`,
          [empresaId, p.z.id, args.fecha])).rows[0];
        masNuevas.push(`${p.z.nombre} (se quedó: ${legible(queda.lectura, queda.sobra_pct)}; la que llegó decía: ${legible(p.lectura, valores[1] as number | null)})`);
        filas.push([p.z.nombre, legible(queda.lectura, queda.sobra_pct), queda.nota]);
        continue;
      }
      if (!guardada.nueva) reemplazos.push(previa ? `${p.z.nombre} (antes: ${legible(previa.lectura, previa.sobra_pct)})` : `${p.z.nombre} (llegó otra al mismo tiempo)`);
      filas.push([p.z.nombre, legible(p.lectura, (valores[1] as number | null)), (valores[2] as string | null)]);
    }
    const estado = await sugerenciaComedero(tx, empresaId, hoy);
    return {
      texto: `Comedero del ${fecha(args.fecha)}:\n\n${tabla(['Zona', 'Comedero', 'Nota'], filas)}`
        + (reemplazos.length ? `\n\nReemplacé la lectura que ya había de ese día: ${reemplazos.join(', ')}.` : '')
        + (masNuevas.length ? `\n\nNo cambié la lectura de ${masNuevas.join(', ')}: ya había una anotada más tarde ese día, y vale la más nueva.` : '')
        + `\n\n${textoSugerencia(estado)}`,
      datos: { fecha: args.fecha, lecturas: pedidas.map((p) => ({ zona: p.z.nombre, lectura: p.lectura, sobraPct: p.lectura === 'vacio' ? null : p.sobraPct ?? null })),
        reemplazadas: reemplazos.length, noReemplazadas: masNuevas.length, sugerencia: estado },
    };
  });

  agregar(server, ctx, 'lecturas_comedero', {
    description: 'Cómo ha quedado el comedero del estabulado los últimos días (vacío, justo o con sobra, por zona) y la sugerencia para la receta '
      + `del mixer: subir ${PCT_SUBIR} % si quedó vacío ${DIAS_VACIO} días seguidos, bajar si sobró ${DIAS_SOBRA} días seguidos, si no mantener; `
      + 'con la cantidad sugerida de cada insumo. Solo sugiere: la receta se cambia con cambiar_receta_mixer.',
    inputSchema: { dias: z.number().int().min(1).max(60).optional().describe(`Cuántos días mostrar; por defecto ${DIAS_A_MOSTRAR}`) },
    annotations: LECTURA,
  }, async (args: { dias?: number }, tx: Tx) => {
    const hoy = ctx.hoy();
    const zonas = await zonasEstabulado(tx, empresaId);
    const estado = await sugerenciaComedero(tx, empresaId, hoy);
    if (!zonas.length) return { texto: textoSugerencia(estado), datos: { zonas: [], lecturas: [], sugerencia: estado } };
    const dias = args.dias ?? DIAS_A_MOSTRAR;
    const lecturas = await lecturasDesde(tx, empresaId, sumarDias(hoy, -(dias - 1)), hoy);
    const fechas = [...new Set(lecturas.map((l) => l.fecha))];
    let cuadro: string;
    if (!lecturas.length) {
      cuadro = `No hay lecturas del comedero en los últimos ${dias} días.`;
    } else if (zonas.length === 1) {
      cuadro = tabla(['Fecha', 'Comedero', 'Nota'], lecturas.map((l) => [fecha(l.fecha), legible(l.lectura, l.sobraPct), l.nota]));
    } else {
      cuadro = tabla(['Fecha', ...zonas.map((z) => z.nombre)], fechas.map((f) => [fecha(f), ...zonas.map((z) => {
        const l = lecturas.find((x) => x.fecha === f && x.zona === z.nombre);
        return l ? legible(l.lectura, l.sobraPct) : null;
      })]));
    }
    return {
      texto: `Comedero del estabulado, últimos ${dias} días:\n\n${cuadro}\n\n${textoSugerencia(estado)}`,
      datos: { zonas: zonas.map((z) => z.nombre), lecturas, sugerencia: estado },
    };
  });
}
