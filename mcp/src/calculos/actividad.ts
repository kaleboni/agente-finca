import type { Rol } from '../tipos.js';
import { fechaCR } from './numeros.js';

/**
 * Qué hizo cada persona de la finca, sacado de la auditoría. Sin IA: solo contar.
 *
 * Cada herramienta (cada tarjeta confirmada) corre en una sola transacción, y en Postgres now() es el mismo
 * durante toda la transacción: todas las filas de auditoría de una acción llevan la misma persona y la misma hora.
 * Por eso se cuenta por acción y no por fila: anotar una muerte también cambia al animal y crea un movimiento,
 * pero es una sola cosa que hizo la persona («1 muerte»).
 */

export type Accion = 'INSERT' | 'UPDATE' | 'DELETE';

/** Filas de auditoría ya agrupadas por persona, momento (la transacción), tabla y acción. */
export interface FilaActividad {
  usuarioId: string;
  /** El momento exacto (timestamptz como texto): identifica la transacción. */
  en: string;
  /** El mismo momento en fecha de Costa Rica (AAAA-MM-DD). */
  dia: string;
  tabla: string;
  accion: Accion;
  filas: number;
}

export interface PersonaFinca {
  usuarioId: string;
  /** null: ya no es miembro de la finca. */
  rol: Rol | null;
  email: string;
}

export interface Hecho {
  tabla: string;
  accion: Accion;
  /** Cuántas acciones (tarjetas) de este tipo. */
  veces: number;
  /** Cuántos registros de la tabla principal (p. ej. 3 tratamientos en una sola tarjeta). */
  registros: number;
  /** Animales detrás de una pesa, una compra o un lote de venta; 0 si no aplica. */
  animales: number;
}

export interface ActividadPersona extends PersonaFinca {
  /** Cuántas acciones hizo en el período. */
  acciones: number;
  hechos: Hecho[];
  /** Último día con alguna acción (AAAA-MM-DD), o null. */
  ultimoDia: string | null;
}

/** Nombre de cada tabla en palabras de la finca: [singular, plural]. */
const NOMBRES: Record<string, [string, string]> = {
  pesajes: ['pesa', 'pesas'],
  pesaje_lineas: ['animal pesado', 'animales pesados'],
  compras: ['compra de ganado', 'compras de ganado'],
  compra_lineas: ['línea de compra', 'líneas de compra'],
  ventas_lotes: ['lote de venta', 'lotes de venta'],
  ventas: ['venta', 'ventas'],
  animales: ['animal', 'animales'],
  movimientos: ['animal movido', 'animales movidos'],
  defunciones: ['muerte', 'muertes'],
  tratamientos: ['tratamiento', 'tratamientos'],
  medicamentos: ['medicamento', 'medicamentos'],
  plan_sanitario: ['tarea del calendario sanitario', 'tareas del calendario sanitario'],
  revisiones: ['ronda de potrero', 'rondas de potrero'],
  hallazgos: ['hallazgo', 'hallazgos'],
  lecturas_comedero: ['lectura de comedero', 'lecturas de comedero'],
  notas: ['nota', 'notas'],
  gastos: ['gasto', 'gastos'],
  costos_animal: ['costo por animal', 'costos por animal'],
  insumos: ['insumo', 'insumos'],
  insumo_compras: ['compra de insumos', 'compras de insumos'],
  insumo_movimientos: ['movimiento de bodega', 'movimientos de bodega'],
  mezclas: ['mezcla del mixer', 'mezclas del mixer'],
  recetas: ['receta del mixer', 'recetas del mixer'],
  receta_lineas: ['línea de receta', 'líneas de receta'],
  zonas: ['potrero o zona', 'potreros o zonas'],
  precios_mercado: ['precio de mercado', 'precios de mercado'],
  referencias_precio: ['precio de referencia', 'precios de referencia'],
  documentos: ['foto o documento', 'fotos o documentos'],
  documento_envios: ['documento enviado', 'documentos enviados'],
  empleados: ['empleado', 'empleados'],
  planillas: ['planilla', 'planillas'],
  planilla_lineas: ['línea de planilla', 'líneas de planilla'],
  vacaciones_tomadas: ['registro de vacaciones', 'registros de vacaciones'],
  liquidaciones: ['liquidación laboral', 'liquidaciones laborales'],
};

/** Detrás de una pesa, una compra o un lote de venta hay animales: se cuentan con la tabla de detalle. */
const DETALLE: Record<string, string> = { pesajes: 'pesaje_lineas', compras: 'animales', ventas_lotes: 'ventas' };

/**
 * Qué tabla dice lo que hizo la persona cuando una acción toca varias: la primera de la lista que aparezca.
 * Al anotar se prefiere lo principal (la muerte antes que el animal que cambió de estado; el tratamiento antes
 * que el medicamento que se guardó en la lista). Al borrar, el animal antes que lo que se borró con él.
 * Al cambiar, el medicamento antes que los tratamientos que se ajustaron por él. El movimiento borrado casi siempre es
 * consecuencia (borrar una venta o una muerte devuelve el animal a su zona): al borrar va de último.
 */
const PRINCIPALES = ['compras', 'ventas_lotes', 'pesajes', 'defunciones', 'revisiones', 'recetas', 'planillas', 'liquidaciones',
  'tratamientos', 'animales', 'movimientos', 'insumo_compras', 'insumo_movimientos', 'insumos', 'gastos', 'costos_animal', 'mezclas',
  'hallazgos', 'plan_sanitario', 'notas', 'medicamentos', 'zonas', 'empleados', 'vacaciones_tomadas', 'precios_mercado',
  'referencias_precio', 'documento_envios', 'documentos', 'ventas', 'pesaje_lineas', 'compra_lineas', 'receta_lineas', 'planilla_lineas'];
const ORDEN: Record<Accion, string[]> = {
  INSERT: PRINCIPALES,
  DELETE: ['compras', 'ventas_lotes', 'animales', 'ventas',
    ...PRINCIPALES.filter((t) => !['compras', 'ventas_lotes', 'animales', 'ventas', 'movimientos'].includes(t)), 'movimientos'],
  UPDATE: ['ventas_lotes', 'medicamentos', ...PRINCIPALES.filter((t) => !['ventas_lotes', 'medicamentos'].includes(t))],
};
/** Si una acción anota algo, eso es lo que hizo; si no, lo que borró; si no, lo que cambió. */
/** Líneas que cuelgan de otra tabla: anotarlas sin anotar la cabeza es cambiar una que ya estaba (p. ej. la receta del día). */
const CABEZA: Record<string, string> = { receta_lineas: 'recetas', pesaje_lineas: 'pesajes', compra_lineas: 'compras', planilla_lineas: 'planillas' };
const PRIMERO: Accion[] = ['INSERT', 'DELETE', 'UPDATE'];

const rango = (accion: Accion, tabla: string): number => {
  const i = ORDEN[accion].indexOf(tabla);
  return i === -1 ? ORDEN[accion].length : i;
};

/** Lo principal de una acción (las filas de una misma transacción). */
function principal(filas: FilaActividad[]): { tabla: string; accion: Accion; registros: number; animales: number } {
  const accion = PRIMERO.find((a) => filas.some((f) => f.accion === a))!;
  const candidatas = filas.filter((f) => f.accion === accion)
    .sort((x, y) => rango(accion, x.tabla) - rango(accion, y.tabla) || x.tabla.localeCompare(y.tabla));
  const p = candidatas[0];
  const cabeza = CABEZA[p.tabla];
  if (accion === 'INSERT' && cabeza && !filas.some((f) => f.tabla === cabeza && f.accion === 'INSERT')) {
    return { tabla: cabeza, accion: 'UPDATE', registros: 1, animales: 0 };
  }
  const detalle = DETALLE[p.tabla];
  const animales = accion === 'INSERT' && detalle
    ? filas.filter((f) => f.tabla === detalle && f.accion === 'INSERT').reduce((s, f) => s + f.filas, 0) : 0;
  return { tabla: p.tabla, accion, registros: p.filas, animales };
}

/**
 * La actividad de cada persona: todas las de `personas` (aunque no hayan hecho nada) y las que hicieron algo
 * sin estar ya en la finca. Orden: las que más hicieron primero.
 */
export function actividadPorPersona(filas: FilaActividad[], personas: PersonaFinca[]): ActividadPersona[] {
  const acciones = new Map<string, FilaActividad[]>();
  for (const f of filas) {
    const clave = `${f.usuarioId}|${f.en}`;
    acciones.set(clave, [...(acciones.get(clave) ?? []), f]);
  }
  const porPersona = new Map<string, { hechos: Map<string, Hecho>; acciones: number; ultimoDia: string | null }>();
  for (const grupo of acciones.values()) {
    const u = grupo[0].usuarioId;
    const p = principal(grupo);
    const actual = porPersona.get(u) ?? { hechos: new Map(), acciones: 0, ultimoDia: null };
    const clave = `${p.accion}|${p.tabla}`;
    const h = actual.hechos.get(clave) ?? { tabla: p.tabla, accion: p.accion, veces: 0, registros: 0, animales: 0 };
    h.veces += 1;
    h.registros += p.registros;
    h.animales += p.animales;
    actual.hechos.set(clave, h);
    actual.acciones += 1;
    const dia = grupo[0].dia;
    if (!actual.ultimoDia || dia > actual.ultimoDia) actual.ultimoDia = dia;
    porPersona.set(u, actual);
  }
  const todas = [...personas];
  for (const u of porPersona.keys()) if (!todas.some((p) => p.usuarioId === u)) todas.push({ usuarioId: u, rol: null, email: '' });
  return todas.map((p): ActividadPersona => {
    const a = porPersona.get(p.usuarioId);
    const hechos = a ? [...a.hechos.values()].sort((x, y) =>
      PRIMERO.indexOf(x.accion) - PRIMERO.indexOf(y.accion) || y.registros - x.registros || x.tabla.localeCompare(y.tabla)) : [];
    return { ...p, acciones: a?.acciones ?? 0, hechos, ultimoDia: a?.ultimoDia ?? null };
  }).sort((x, y) => y.acciones - x.acciones || ORDEN_PUESTO(x.rol) - ORDEN_PUESTO(y.rol) || x.email.localeCompare(y.email));
}

const PUESTOS: Record<Rol, string> = { dueno: 'dueño', administrador: 'administrador', contador: 'contador', peon: 'peón' };
const ORDEN_PUESTO = (r: Rol | null): number => (r ? ['dueno', 'administrador', 'contador', 'peon'].indexOf(r) : 9);

/** «Administrador (ana@correo.com)»; sin correo, solo el puesto. */
export function quienEs(p: PersonaFinca): string {
  const puesto = p.rol ? PUESTOS[p.rol] : 'ya no está en la finca';
  const nombre = puesto.charAt(0).toUpperCase() + puesto.slice(1);
  return p.email ? `${nombre} (${p.email})` : nombre;
}

const nombreDe = (tabla: string, n: number): string => {
  const [uno, varios] = NOMBRES[tabla] ?? [tabla.replace(/_/g, ' '), tabla.replace(/_/g, ' ')];
  return `${n} ${n === 1 ? uno : varios}`;
};

/** «12 pesas (140 animales)», «cambió 2 gastos», «borró 1 animal». */
export function textoHecho(h: Hecho): string {
  const base = nombreDe(h.tabla, h.registros);
  const conAnimales = h.animales > 0 ? `${base} (${h.animales} ${h.animales === 1 ? 'animal' : 'animales'})` : base;
  return h.accion === 'INSERT' ? conAnimales : `${h.accion === 'UPDATE' ? 'cambió' : 'borró'} ${conAnimales}`;
}

/** Lo que hizo una persona en una frase corta; con `maximo`, lo demás se resume en «y N cosas más». */
export function textoHechos(a: ActividadPersona, maximo = Infinity): string {
  if (!a.hechos.length) return 'nada anotado';
  const partes = a.hechos.slice(0, maximo).map(textoHecho);
  const resto = a.hechos.length - partes.length;
  return partes.join(', ') + (resto > 0 ? ` y ${resto} ${resto === 1 ? 'cosa más' : 'cosas más'}` : '');
}

/** La parte del resumen de los lunes: quién anotó qué en la semana. */
export function textoActividadSemanal(lista: ActividadPersona[], desde: string, hasta: string): string {
  if (!lista.length) return '';
  const personas = lista.map((a) => `${quienEs(a)}: ${textoHechos(a, 4)}`);
  return `Quién anotó qué del ${fechaCR(desde)} al ${fechaCR(hasta)}: ${personas.join('. ')}.`;
}
