import { subirDocumento } from '../documentos/api.js';
import { salir, tokenVigente } from '../sesion.js';
import { esPesa, ErrorRechazo, type AvisoCampo, type Cola, type Pendiente, type PesaPendiente, type RegistroPendiente, type TipoRegistro } from './cola.js';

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

export const cuantosAnimales = (n: number): string => (n === 1 ? '1 animal' : `${n} animales`);

export const textoMandada = (m: PesaMandada): string =>
  `Pesa de ${m.zona} mandada: ${cuantosAnimales(m.animales)}, promedio ${fmt(m.promedioKg)} kg`
  + (m.promedioGananciaDia === null ? '.' : `, ${fmt(m.promedioGananciaDia)} kg/día de ganancia.`);

/** Números con coma decimal, como se escriben en Costa Rica: 10,5 (no 10.5). */
export const fmt = (n: number): string => n.toLocaleString('es-CR', { maximumFractionDigits: 2 });

export const NOMBRE_TIPO: Record<TipoRegistro, string> = { tratamiento: 'Tratamiento', movimiento: 'Movimiento', muerte: 'Muerte', nota: 'Nota' };

/** "guardado" o "guardada" según el tipo: la muerte y la nota son femeninas. */
export const conGenero = (tipo: TipoRegistro, palabra: string): string =>
  tipo === 'muerte' || tipo === 'nota' ? palabra.replace(/o$/, 'a') : palabra;

/** "02/12/2026 6:40 a. m.", en la hora de Costa Rica. */
export function fechaHora(iso: string): string {
  const d = new Date(iso);
  const dia = d.toLocaleDateString('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: '2-digit', year: 'numeric' });
  const hora = d.toLocaleTimeString('es-CR', { timeZone: 'America/Costa_Rica', hour: 'numeric', minute: '2-digit' });
  return `${dia} ${hora}`;
}

/** Lo que dice la foto en el catálogo: a qué registro pertenece. */
export const notaDeFoto = (p: RegistroPendiente): string =>
  `${NOMBRE_TIPO[p.tipo]} del ${fechaHora(p.ocurridoEn)}, ${conGenero(p.tipo, 'anotado')} sin señal: ${p.resumen[0] ?? ''}`.trim();

/** Un 4xx que contestó el servidor: no lo acepta y reintentar igual no lo arregla. */
const esRechazo = (e: unknown) => {
  const estado = (e as { estado?: number }).estado;
  return estado !== undefined && estado >= 400 && estado < 500 && estado !== 401;
};

/**
 * Manda un registro anotado sin señal. Primero sube sus fotos al catálogo, una por una, y deja la cola al día después
 * de cada una (si se corta la señal a media subida, no se vuelve a subir la que ya subió). Después manda el registro a la
 * ruta que corre la misma herramienta del chat. Sin señal tira un error común (se reintenta luego); si el servidor lo
 * rechaza (4xx), tira ErrorRechazo con su motivo para que alguien lo corrija.
 */
export async function mandarRegistro(p: RegistroPendiente, cola: Cola): Promise<{ texto: string; repetido: boolean }> {
  let actual = p;
  while (actual.fotos?.length) {
    const [foto, ...resto] = actual.fotos;
    try {
      await subirDocumento({
        token: await tokenVigente(), empresaId: actual.empresaId, archivo: foto.archivo, miniatura: foto.miniatura,
        nombre: `${actual.tipo}-${actual.ocurridoEn.slice(0, 10)}.jpg`, tipo: 'foto', nota: notaDeFoto(actual),
      });
    } catch (e) {
      if (esRechazo(e)) throw new ErrorRechazo(`La foto no se pudo subir: ${(e as Error).message}`);
      throw e;
    }
    actual = { ...actual, fotos: resto, fotosSubidas: (actual.fotosSubidas ?? 0) + 1 };
    await cola.guardar(actual);
  }
  const token = await tokenVigente();
  const r = await fetch('/api/sin-senal/registro', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Empresa': actual.empresaId, 'Content-Type': 'application/json' },
    body: JSON.stringify({ clave: actual.clave, tipo: actual.tipo, ocurridoEn: actual.ocurridoEn, datos: actual.datos }),
  });
  if (r.status === 401) {
    salir();
    throw new Error('Su sesión venció. Vuelva a entrar; lo anotado sigue guardado en el teléfono.');
  }
  if (r.status >= 400 && r.status < 500) {
    const c = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new ErrorRechazo(c?.error ?? `El servidor no aceptó el registro (${r.status}).`);
  }
  if (!r.ok) throw new Error(`El servidor no responde (${r.status}).`);
  const d = (await r.json()) as { texto: string; repetido: boolean };
  return { texto: d.texto, repetido: d.repetido };
}

/** Lo que se avisa en el chat cuando un registro del campo llegó a la finca. */
export const textoRegistroMandado = (p: RegistroPendiente): string =>
  `${NOMBRE_TIPO[p.tipo]} del ${fechaHora(p.ocurridoEn)} ${conGenero(p.tipo, 'guardado')} en la finca: ${p.resumen[0] ?? ''}`.trim();

/** Manda lo pendiente según su tipo y devuelve el aviso para el chat. */
export async function mandarPendiente(p: Pendiente, cola: Cola): Promise<AvisoCampo> {
  if (esPesa(p)) return { icono: 'balanza', texto: textoMandada(await mandarPesa(p)) };
  await mandarRegistro(p, cola);
  return { icono: 'libreta', texto: textoRegistroMandado(p) };
}
