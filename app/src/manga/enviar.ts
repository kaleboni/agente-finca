import { salir, tokenVigente } from '../sesion.js';
import { ErrorRechazo, type PesaPendiente } from './cola.js';

export interface PesaMandada { pesajeId: string; zona: string; animales: number; promedioKg: number; promedioGananciaDia: number | null }

/**
 * Manda una pesa de la cola al MCP. Sin señal o con el servidor caído tira un error común (se reintenta luego);
 * si el servidor la rechaza (4xx), tira ErrorRechazo con su motivo para que alguien la revise.
 */
export async function mandarPesa(p: PesaPendiente): Promise<PesaMandada> {
  const token = await tokenVigente();
  const r = await fetch('/api/manga/pesa', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Empresa': p.empresaId, 'Content-Type': 'application/json' },
    body: JSON.stringify({ clave: p.clave, zonaId: p.zonaId, fecha: p.fecha, lineas: p.lineas }),
  });
  if (r.status === 401) {
    salir();
    throw new Error('Su sesión venció. Vuelva a entrar; la pesa sigue guardada en el teléfono.');
  }
  if (r.status >= 400 && r.status < 500) {
    const c = (await r.json().catch(() => null)) as { error?: string; desconocidos?: unknown } | null;
    const desconocidos = Array.isArray(c?.desconocidos) ? c.desconocidos.filter((a): a is string => typeof a === 'string') : undefined;
    throw new ErrorRechazo(c?.error ?? `El servidor no aceptó la pesa (${r.status}).`, desconocidos);
  }
  if (!r.ok) throw new Error(`El servidor no responde (${r.status}).`);
  return (await r.json()) as PesaMandada;
}

export const textoMandada = (m: PesaMandada): string =>
  `Pesa de ${m.zona} mandada: ${m.animales} animales, promedio ${fmt(m.promedioKg)} kg`
  + (m.promedioGananciaDia === null ? '.' : `, ${fmt(m.promedioGananciaDia)} kg/día de ganancia.`);

/** Números con coma decimal, como se escriben en Costa Rica: 10,5 (no 10.5). */
export const fmt = (n: number): string => n.toLocaleString('es-CR', { maximumFractionDigits: 2 });
