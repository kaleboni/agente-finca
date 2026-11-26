/**
 * Cola de pesas de la manga: cada sesión de pesa se guarda primero en el teléfono (IndexedDB) y se manda al
 * servidor cuando hay señal. La clave de cada pesa hace que mandarla dos veces no la duplique.
 */

export interface LineaPesa { arete: string; pesoKg: number }

export interface PesaPendiente {
  clave: string;
  /** Quién pesó: en un teléfono compartido, solo esa persona la manda (con su sesión). */
  usuarioId: string;
  empresaId: string;
  zonaId: string;
  zonaNombre: string;
  fecha: string;
  lineas: LineaPesa[];
  creada: string;
  /** El servidor la rechazó (por ejemplo, un arete que no está en la zona): no se reintenta sola. */
  error?: string;
  /** Los aretes que el servidor dijo que no están en la zona: se puede reenviar sin ellos. */
  desconocidos?: string[];
}

export interface Cola {
  guardar(p: PesaPendiente): Promise<void>;
  pendientes(): Promise<PesaPendiente[]>;
  quitar(clave: string): Promise<void>;
}

/** El servidor contestó que la pesa no sirve (4xx): reintentarla igual no la arregla. */
export class ErrorRechazo extends Error {
  constructor(mensaje: string, public desconocidos?: string[]) {
    super(mensaje);
  }
}

const enOrden = (ps: PesaPendiente[]) => [...ps].sort((a, b) => a.creada.localeCompare(b.creada));

export function colaEnMemoria(): Cola {
  const m = new Map<string, PesaPendiente>();
  return {
    async guardar(p) { m.set(p.clave, structuredClone(p)); },
    async pendientes() { return enOrden([...m.values()].map((p) => structuredClone(p))); },
    async quitar(clave) { m.delete(clave); },
  };
}

const ALMACEN = 'pesas';

function pedido<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, mal) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}

/** La cola en IndexedDB del teléfono: sobrevive a cerrar la app y apagar el teléfono. */
export async function abrirCola(nombre = 'finca-manga'): Promise<Cola> {
  const abrir = indexedDB.open(nombre, 1);
  abrir.onupgradeneeded = () => abrir.result.createObjectStore(ALMACEN, { keyPath: 'clave' });
  const db = await pedido(abrir);
  const tienda = (modo: IDBTransactionMode) => db.transaction(ALMACEN, modo).objectStore(ALMACEN);
  return {
    async guardar(p) { await pedido(tienda('readwrite').put(p)); },
    async pendientes() { return enOrden(await pedido(tienda('readonly').getAll() as IDBRequest<PesaPendiente[]>)); },
    async quitar(clave) { await pedido(tienda('readwrite').delete(clave)); },
  };
}

/**
 * Manda las pesas pendientes en orden. Quita solo las que el servidor confirmó. Una rechazada (ErrorRechazo) queda
 * marcada con el motivo para que alguien la revise; cualquier otro error (sin señal, servidor caído) para el envío
 * y deja el resto para la próxima vez.
 */
export async function sincronizar(
  cola: Cola, mandar: (p: PesaPendiente) => Promise<void>, cuales: (p: PesaPendiente) => boolean = () => true,
): Promise<{ mandadas: number; fallidas: number }> {
  const listas = (await cola.pendientes()).filter((p) => !p.error && cuales(p));
  let mandadas = 0;
  for (const p of listas) {
    try {
      await mandar(p);
      await cola.quitar(p.clave);
      mandadas++;
    } catch (e) {
      if (e instanceof ErrorRechazo) {
        await cola.guardar({ ...p, error: e.message, ...(e.desconocidos?.length ? { desconocidos: e.desconocidos } : {}) });
        continue;
      }
      break;
    }
  }
  return { mandadas, fallidas: listas.length - mandadas };
}

/**
 * Arregla una pesa rechazada: le quita los aretes que el servidor no reconoció y la deja lista para mandarse otra vez
 * (con su misma clave). Devuelve cuántos animales le quedan; si no queda ninguno, la quita de la cola.
 */
export async function corregirRechazada(cola: Cola, clave: string): Promise<number> {
  const p = (await cola.pendientes()).find((x) => x.clave === clave);
  if (!p) return 0;
  const malos = new Set((p.desconocidos ?? []).map((a) => a.trim().toUpperCase()));
  const lineas = p.lineas.filter((l) => !malos.has(l.arete.trim().toUpperCase()));
  if (!lineas.length) {
    await cola.quitar(clave);
    return 0;
  }
  const { error: _e, desconocidos: _d, ...resto } = p;
  await cola.guardar({ ...resto, lineas });
  return lineas.length;
}

/**
 * Reintenta mandar las pesas pendientes cada `cadaMs`, al volver a la app y cuando el teléfono avisa que hay red
 * (con poca señal ese aviso casi nunca llega: por eso también el intervalo). Devuelve cómo pararlo.
 */
export function programarReintentos(intentar: () => void, cadaMs = 60_000): () => void {
  const alVolver = () => { if (document.visibilityState !== 'hidden') intentar(); };
  const reloj = setInterval(intentar, cadaMs);
  document.addEventListener('visibilitychange', alVolver);
  window.addEventListener('online', intentar);
  return () => {
    clearInterval(reloj);
    document.removeEventListener('visibilitychange', alVolver);
    window.removeEventListener('online', intentar);
  };
}

/** Suma avisos sin repetir uno que ya está (el chat y la manga pueden mandar la misma pesa a la vez). */
export const sumarAvisos = (antes: string[], nuevos: string[]): string[] => [...new Set([...antes, ...nuevos])];

// --- La lista de la zona, para pesar sin señal ---

export interface AnimalZona { id: string; arete: string; tipo: string; ultimoPesoKg: number; ultimaFecha: string }
export interface ZonaManga { zona: { id: string; nombre: string }; animales: AnimalZona[]; bajada: string }

/** Las listas de zona son de un usuario en una finca; salir() las borra todas (prefijo manga-zona:). */
export const PREFIJO_ZONA = 'manga-zona:';
export interface Dueno { usuarioId: string; empresaId: string }
const prefijo = (d: Dueno) => `${PREFIJO_ZONA}${d.empresaId}:${d.usuarioId}:`;

export function guardarZona(z: ZonaManga, d: Dueno): void {
  try { localStorage.setItem(prefijo(d) + z.zona.id, JSON.stringify(z)); } catch { /* sin espacio: se baja otra vez con señal */ }
}

export function zonaGuardada(id: string, d: Dueno): ZonaManga | null {
  try {
    const t = localStorage.getItem(prefijo(d) + id);
    return t ? (JSON.parse(t) as ZonaManga) : null;
  } catch {
    return null;
  }
}

/** Las zonas bajadas antes, para elegir una sin señal. */
export function zonasGuardadas(d: Dueno): { id: string; nombre: string; cabezas: number }[] {
  const r: { id: string; nombre: string; cabezas: number }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(prefijo(d))) continue;
      const z = zonaGuardada(k.slice(prefijo(d).length), d);
      if (z) r.push({ id: z.zona.id, nombre: z.zona.nombre, cabezas: z.animales.length });
    }
  } catch { /* sin almacenamiento */ }
  return r.sort((a, b) => a.nombre.localeCompare(b.nombre));
}
