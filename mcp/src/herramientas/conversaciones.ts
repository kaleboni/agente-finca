import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { comoSistema } from '../db/sesion.js';
import { CON_PUESTO, PUEDE_VER, type RolMensaje } from '../dominio/conversaciones.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, normalizar, zFecha } from './comun.js';
import { fecha } from './formato.js';

const QUIEN: Record<RolMensaje, string> = { persona: 'La persona', agente: 'El agente', registro: 'Guardado en la finca' };
const VACIAS = new Set(['que', 'los', 'las', 'del', 'con', 'por', 'para', 'una', 'uno', 'unos', 'como', 'cuanto', 'cuanta', 'cuantos', 'esta', 'este', 'eso', 'fue', 'hay', 'dije', 'dijo', 'sobre']);

/** Alrededor de la palabra que se buscó: lo que sirve de un mensaje largo. */
function pedazo(texto: string, palabras: string[], largo = 700): string {
  if (texto.length <= largo) return texto;
  const n = texto.toLowerCase();
  const en = Math.max(0, Math.min(...palabras.map((p) => n.indexOf(p)).filter((i) => i >= 0), texto.length) - 150);
  const desde = en >= texto.length - 150 ? 0 : en;
  return `${desde ? '…' : ''}${texto.slice(desde, desde + largo)}…`;
}

/** Lo que esta persona ya habló con el agente, aunque esa conversación se haya cerrado. */
export function registrarHerramientasConversaciones(server: McpServer, ctx: Contexto): void {
  const { empresaId, usuarioId } = ctx.identidad;

  agregar(server, ctx, 'buscar_conversaciones', {
    description: 'Busca en las conversaciones anteriores de esta persona con el agente (también las que se cerraron): lo que escribió, lo que se le contestó y lo que quedó guardado. '
      + 'Úsela cuando diga «como le dije», «lo del sábado», «la dieta que hicimos» o pregunte por algo que no está en los registros. '
      + 'Una cuenta que solo se conversó NO está guardada en la finca: solo lo está lo marcado «Guardado en la finca».',
    inputSchema: {
      texto: z.string().max(200).optional().describe('Una o dos palabras clave («dieta», «soya»). Sin texto, trae lo último que se habló'),
      desde: zFecha.optional(),
      hasta: zFecha.optional(),
    },
    annotations: LECTURA,
  }, async (args: { texto?: string; desde?: string; hasta?: string }, tx) => {
    const filas = await comoSistema(tx, ctx.identidad, async () => (await tx.query<{ sesion: string; titulo: string | null; dia: string; hora: string; rol: RolMensaje; texto: string }>(
      `select m.sesion_id as sesion, s.titulo, to_char(m.creado_en at time zone 'America/Costa_Rica', 'YYYY-MM-DD') as dia,
              to_char(m.creado_en at time zone 'America/Costa_Rica', 'HH24:MI') as hora, m.rol, m.texto
         from conversacion_mensajes m join sesiones_agente s on s.sesion_id = m.sesion_id ${CON_PUESTO}
        where s.usuario_id = $1 and s.empresa_id = $2 and m.sesion_id <> $3 and ${PUEDE_VER}
          and ($4::date is null or m.creado_en >= ($4::date)::timestamp at time zone 'America/Costa_Rica')
          and ($5::date is null or m.creado_en < ($5::date + 1)::timestamp at time zone 'America/Costa_Rica')
        order by m.id desc limit 3000`,
      [usuarioId, empresaId, ctx.identidad.conversacion ?? '', args.desde ?? null, args.hasta ?? null])).rows);
    const todas = normalizar(args.texto ?? '').split(/[^a-z0-9ñ]+/).filter((p) => p.length > 1);
    const utiles = todas.filter((p) => p.length > 2 && !VACIAS.has(p));
    const palabras = utiles.length ? utiles : todas;
    const puntos = (t: string) => { const n = normalizar(t); return palabras.filter((p) => n.includes(p)).length; };
    const halladas = palabras.length
      ? filas.map((f) => ({ f, p: puntos(f.texto) })).filter((x) => x.p > 0).sort((a, b) => b.p - a.p).slice(0, 14).map((x) => x.f)
      : filas.slice(0, 20);
    // Con lo hallado, en el orden en que se habló.
    const orden = new Map(filas.map((f, i) => [f, i]));
    halladas.sort((a, b) => orden.get(b)! - orden.get(a)!);
    const mensajes = halladas.map((f) => ({ fecha: f.dia, hora: f.hora, conversacion: f.titulo, quien: QUIEN[f.rol], texto: pedazo(f.texto, palabras) }));
    return {
      texto: mensajes.length
        ? mensajes.map((m) => `[${fecha(m.fecha)} ${m.hora}] ${m.quien}: ${m.texto}`).join('\n\n')
        : `No encontré nada${args.texto ? ` de «${args.texto}»` : ''} en las conversaciones anteriores de esta persona. Las de antes del 28/12/2026 no se guardaban: busque también en la bitácora y en los registros.`,
      datos: { mensajes },
      ...(mensajes.length ? { mensaje: 'Lo que se habló, en orden. Solo lo marcado «Guardado en la finca» está guardado; antes de usar un número, consúltelo.' } : {}),
    };
  });
}
