import { costoUsd, nivelConsumo, type NivelConsumo, type Uso } from '../calculos/consumo.js';
import type { Db, Tx } from '../tipos.js';

/** Mes de un registro según la hora de Costa Rica (UTC−6 fijo, sin horario de verano). */
const MES_CR = `to_char(creado_en - interval '6 hours', 'YYYY-MM')`;

export interface EstadoConsumo {
  mes: string;
  costoMes: number;
  topeUsd: number | null;
  porcentaje: number | null;
  nivel: NivelConsumo;
  porModelo: { modelo: string; costoUsd: number }[];
}

/**
 * Cuánto lleva gastado la finca en IA este mes y cómo va contra su tope.
 * `comoDueno`: dentro de una transacción del dueño (lee el tope con tope_ia()); si no, como el sistema.
 */
export async function estadoConsumo(tx: Tx, empresaId: string, mes: string, comoDueno: boolean): Promise<EstadoConsumo> {
  const porModelo = (await tx.query<{ modelo: string; costoUsd: number }>(
    `select modelo, round(sum(costo_usd), 6)::float8 as "costoUsd" from consumo_ia
      where empresa_id = $1 and ${MES_CR} = $2 group by modelo order by 2 desc`, [empresaId, mes])).rows;
  const tope = comoDueno
    ? (await tx.query<{ t: number | null }>(`select tope_ia($1) as t`, [empresaId])).rows[0].t
    : (await tx.query<{ t: number | null }>(`select tope_ia_usd as t from empresas where id = $1`, [empresaId])).rows[0]?.t ?? null;
  const costoMes = Math.round(porModelo.reduce((s, m) => s + m.costoUsd, 0) * 1_000_000) / 1_000_000;
  return { mes, costoMes, topeUsd: tope, ...nivelConsumo(costoMes, tope), porModelo };
}

const dolares = (n: number) => `US$ ${n.toFixed(2).replace('.', ',')}`;

/**
 * Registra el consumo de una llamada al modelo (como el sistema). La misma `clave` cuenta una sola vez.
 * Si el mes llega al 80 % o al tope, avisa al dueño (una vez por mes por cada umbral).
 */
export async function registrarConsumo(db: Db, r: { empresaId: string; usuarioId: string | null; sesionId: string | null; modelo: string; uso: Uso; clave: string }, mes: string): Promise<{ nuevo: boolean; estado: EstadoConsumo }> {
  return db.transaccion(async (tx) => {
    const nuevo = (await tx.query(
      `insert into consumo_ia (empresa_id, usuario_id, sesion_id, modelo, tokens_entrada, tokens_salida, tokens_cache_lectura, tokens_cache_escritura, costo_usd, clave)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict (clave) do nothing returning id`,
      [r.empresaId, r.usuarioId, r.sesionId, r.modelo, r.uso.inputTokens, r.uso.outputTokens, r.uso.cacheReadTokens, r.uso.cacheWriteTokens,
        costoUsd(r.modelo, r.uso), r.clave])).rows.length > 0;
    const estado = await estadoConsumo(tx, r.empresaId, mes, false);
    if (nuevo && estado.topeUsd !== null && estado.nivel !== 'normal') {
      const umbral = estado.nivel === 'tope' ? '100' : '80';
      const texto = estado.nivel === 'tope'
        ? `Se alcanzó el tope de IA del mes (${dolares(estado.topeUsd)}): el agente responde más breve y con un modelo más barato hasta el próximo mes.`
        : `La IA de la finca lleva ${dolares(estado.costoMes)} de ${dolares(estado.topeUsd)} este mes (${String(estado.porcentaje).replace('.', ',')} %).`;
      const umbrales = umbral === '100' ? ['80', '100'] : ['80'];
      for (const u of umbrales) {
        await tx.query(
          `insert into notificaciones (empresa_id, usuario_id, tipo, clave, texto, dinero)
           select $1, usuario_id, 'consumo_ia', $2, $3, true from miembros where empresa_id = $1 and rol = 'dueno'
           on conflict (usuario_id, clave) do nothing`,
          [r.empresaId, `consumo_ia:${r.empresaId}:${mes}:${u}`, u === umbral ? texto
            : `La IA de la finca pasó el 80 % del tope del mes (${dolares(estado.topeUsd)}).`]);
      }
    }
    return { nuevo, estado };
  });
}

/** Para el proveedor: el consumo y el tope de cada finca en un mes, sin datos de negocio. */
export async function resumenConsumo(db: Db, mes: string) {
  return db.transaccion(async (tx) => {
    const filas = (await tx.query<{ empresaId: string; nombre: string; topeUsd: number | null; costoUsd: number; conversaciones: number }>(
      `select e.id as "empresaId", e.nombre, e.tope_ia_usd as "topeUsd",
              coalesce((select round(sum(costo_usd), 6)::float8 from consumo_ia c where c.empresa_id = e.id and ${MES_CR.replace('creado_en', 'c.creado_en')} = $1), 0) as "costoUsd",
              (select count(distinct sesion_id)::int from consumo_ia c where c.empresa_id = e.id and ${MES_CR.replace('creado_en', 'c.creado_en')} = $1) as conversaciones
         from empresas e order by e.nombre`, [mes])).rows;
    return filas.map((f) => ({ ...f, ...nivelConsumo(f.costoUsd, f.topeUsd) }));
  });
}
