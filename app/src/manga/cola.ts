/**
 * Cola de lo anotado en el campo: las pesas de la manga y los tratamientos, movimientos, muertes y notas anotados sin señal.
 * Cada registro se guarda primero en el teléfono (IndexedDB) y se manda al servidor cuando hay señal, en el orden en que
 * se anotó. La clave de cada uno hace que mandarlo dos veces no lo duplique.
 */

export interface LineaPesa { arete: string; pesoKg: number }

interface Comun {
  clave: string;
  /** Quién lo anotó: en un teléfono compartido, solo esa persona lo manda (con su sesión). */
  usuarioId: string;
  empresaId: string;
  creada: string;
  /** El servidor lo rechazó (por ejemplo, un animal que ya se movió): no se reintenta solo. */
  error?: string;
}

/** Las pesas guardadas antes de la Fase 4 no traen `tipo`: siguen siendo pesas. */
export interface PesaPendiente extends Comun {
  tipo?: 'pesa';
  zonaId: string;
  zonaNombre: string;
  fecha: string;
  lineas: LineaPesa[];
  /** Los aretes que el servidor dijo que no están en la zona: se puede reenviar sin ellos. */
  desconocidos?: string[];
}

export type TipoRegistro = 'tratamiento' | 'movimiento' | 'muerte' | 'nota';

/** Una foto tomada sin señal, ya reducida (1600 px) con su miniatura. */
export interface FotoPendiente { archivo: Blob; miniatura: Blob }

/** Un tratamiento, movimiento, muerte o nota anotado en el campo: `datos` es lo que recibe la herramienta del chat. */
export interface RegistroPendiente extends Comun {
  tipo: TipoRegistro;
  /** Fecha y hora en que pasó, con la zona de Costa Rica (2026-12-02T06:40:00-06:00). */
  ocurridoEn: string;
  datos: Record<string, unknown>;
  /** Lo que la persona vio en la pantalla de confirmación: es lo que se muestra si el servidor lo rechaza. */
  resumen: string[];
  /** Fotos que faltan por subir; se quitan de aquí una por una al subirse, para no subirlas dos veces. */
  fotos?: FotoPendiente[];
  /** Cuántas fotos ya se subieron. */
  fotosSubidas?: number;
}

export type Pendiente = PesaPendiente | RegistroPendiente;

export const esPesa = (p: Pendiente): p is PesaPendiente => p.tipo === undefined || p.tipo === 'pesa';

export interface Cola {
  guardar(p: Pendiente): Promise<void>;
  pendientes(): Promise<Pendiente[]>;
  quitar(clave: string): Promise<void>;
}

/** El servidor contestó que la pesa no sirve (4xx): reintentarla igual no la arregla. */
export class ErrorRechazo extends Error {
  constructor(mensaje: string, public desconocidos?: string[]) {
    super(mensaje);
  }
}

const enOrden = (ps: Pendiente[]) => [...ps].sort((a, b) => a.creada.localeCompare(b.creada));

export function colaEnMemoria(): Cola {
  const m = new Map<string, Pendiente>();
  return {
    async guardar(p) { m.set(p.clave, structuredClone(p)); },
    async pendientes() { return enOrden([...m.values()].map((p) => structuredClone(p))); },
    async quitar(clave) { m.delete(clave); },
  };
}

/** Se sigue llamando 'pesas' para que las pesas que ya están en los teléfonos no se pierdan al actualizar la app. */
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
    async pendientes() { return enOrden(await pedido(tienda('readonly').getAll() as IDBRequest<Pendiente[]>)); },
    async quitar(clave) { await pedido(tienda('readwrite').delete(clave)); },
  };
}

/**
 * Manda lo pendiente en el orden en que se anotó (un movimiento antes del tratamiento de esa zona). Quita solo lo que
 * el servidor confirmó. Lo rechazado (ErrorRechazo) queda marcado con el motivo para que alguien lo revise; cualquier
 * otro error (sin señal, servidor caído) para el envío y deja el resto para la próxima vez.
 */
export async function sincronizar(
  cola: Cola, mandar: (p: Pendiente) => Promise<void>, cuales: (p: Pendiente) => boolean = () => true,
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
        // Se marca la versión de la cola, no la que se leyó al empezar: mientras tanto pudo haber subido fotos.
        const actual = (await cola.pendientes()).find((x) => x.clave === p.clave) ?? p;
        await cola.guardar({ ...actual, error: e.message, ...(e.desconocidos?.length ? { desconocidos: e.desconocidos } : {}) });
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
  if (!p || !esPesa(p)) return 0;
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

/** Guarda un registro rechazado ya corregido, con su misma clave, listo para mandarse otra vez. */
export async function guardarCorregido(cola: Cola, p: RegistroPendiente): Promise<void> {
  const { error: _e, ...resto } = p;
  await cola.guardar(resto);
}

/**
 * Reintenta mandar lo pendiente cada `cadaMs`, al volver a la app y cuando el teléfono avisa que hay red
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

/** Lo que se avisa arriba del chat sobre lo del campo: la balanza para las pesas, la libreta para lo demás. */
export interface AvisoCampo {
  icono: 'balanza' | 'libreta';
  texto: string;
  /** La clave del registro que todavía no llega a la finca: el aviso vale solo mientras ese registro esté por mandarse. */
  espera?: string;
}

/** Suma avisos sin repetir uno que ya está (el chat y la manga pueden mandar la misma pesa a la vez). */
export const sumarAvisos = (antes: AvisoCampo[], nuevos: AvisoCampo[]): AvisoCampo[] =>
  [...antes, ...nuevos].filter((a, i, todos) => todos.findIndex((b) => b.texto === a.texto) === i);

/** Quita los avisos de «se manda cuando haya señal» de lo que ya se mandó o la finca no aceptó: dejaron de ser ciertos. */
export const avisosVigentes = (avisos: AvisoCampo[], esperando: string[]): AvisoCampo[] =>
  avisos.filter((a) => a.espera === undefined || esperando.includes(a.espera));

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
