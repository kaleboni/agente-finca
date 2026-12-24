import type { TipoRegistro } from '../manga/cola.js';
import { fmt } from '../manga/enviar.js';
import type { DatosCampo } from './datos.js';

export const UNIDADES = ['cc', 'ml', 'g', 'kg', 'dosis', 'unidad'] as const;
export type Unidad = (typeof UNIDADES)[number];

export interface ProductoForm { producto: string; cantidad: string; unidad: Unidad; retiroDias: string }

/** Cómo quedó el comedero (las palabras de la finca; la escala de SDSU está en el servidor). */
export const LECTURAS_COMEDERO = [
  { valor: 'vacio', nombre: 'Vacío', ayuda: 'No quedó nada' },
  { valor: 'justo', nombre: 'Justo', ayuda: 'Migajas o una capa delgada' },
  { valor: 'sobra', nombre: 'Sobró', ayuda: 'Un cuarto o más de lo servido' },
] as const;
export type LecturaComedero = (typeof LECTURAS_COMEDERO)[number]['valor'];
export interface ComederoForm { lectura: LecturaComedero | ''; sobra: string }

/** Lo que la persona escribe en cada formulario (todo como texto, tal como sale de los campos). */
export interface Formulario {
  fecha: string;
  hora: string;
  /** Tratamiento: a unos aretes o a toda una zona. */
  modo: 'aretes' | 'zona';
  aretes: string;
  arete: string;
  zona: string;
  productos: ProductoForm[];
  motivo: string;
  lugar: string;
  obs: string;
  texto: string;
  tema: string;
  /** Lectura de comedero, por zona del estabulado ('' = la única, si el teléfono no sabe cuáles son). */
  comedero: Record<string, ComederoForm>;
}

export const productoVacio = (): ProductoForm => ({ producto: '', cantidad: '', unidad: 'cc', retiroDias: '' });

export function formularioVacio(fecha: string, hora: string): Formulario {
  return { fecha, hora, modo: 'aretes', aretes: '', arete: '', zona: '', productos: [productoVacio()], motivo: '', lugar: '', obs: '', texto: '', tema: '', comedero: {} };
}

export interface Armado {
  /** Lo que recibe la herramienta del chat; null si falta algo. */
  datos: Record<string, unknown> | null;
  ocurridoEn: string;
  /** Lo que se va a guardar, en palabras: la pantalla de confirmación. */
  resumen: string[];
  /** Por qué todavía no se puede guardar. */
  falta: string | null;
  /** Lo que conviene revisar, pero no impide guardar (la lista del teléfono puede estar vieja). */
  avisos: string[];
}

/** Igual que el servidor: sin tildes, minúsculas y espacios simples. */
export const normalizar = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
const normalizarArete = (s: string) => s.replace(/[\s.\-–]/g, '').toUpperCase();

/** "5560 5561, 5562" → ["5560", "5561", "5562"], sin repetidos. */
export function separarAretes(texto: string): string[] {
  const vistos = new Set<string>();
  return texto.split(/[\s,;]+/).map((a) => a.trim()).filter((a) => a && !vistos.has(normalizarArete(a)) && vistos.add(normalizarArete(a)));
}

/** "5560, 5561 y 5562" (hasta 5); si son más, "12 animales". */
export function listaCorta(aretes: string[]): string {
  if (aretes.length > 5) return `${aretes.length} animales`;
  return aretes.length === 1 ? aretes[0] : `${aretes.slice(0, -1).join(', ')} y ${aretes[aretes.length - 1]}`;
}

/** La hora de Costa Rica no cambia en el año: siempre -06:00. */
export const ocurridoDe = (fecha: string, hora: string): string => `${fecha}T${hora}:00-06:00`;
const numero = (s: string) => Number(s.trim().replace(',', '.'));
const TOLERANCIA_MS = 10 * 60_000;

/**
 * Las zonas del estabulado según la lista del teléfono. Si no la tiene (o es de antes y no trae el tipo), una sola sin
 * nombre: la finca la toma si hay un solo estabulado, y si hay varios la rechaza pidiendo cuál.
 */
export function zonasComedero(datos: DatosCampo | null): string[] {
  const estabulado = (datos?.zonas ?? []).filter((z) => z.tipo === 'estabulado').map((z) => z.nombre);
  return estabulado.length ? estabulado : [''];
}

/**
 * Si la finca tiene estabulado según la lista del teléfono (solo trae zonas activas, como el servidor): true o false;
 * null si no se sabe (sin lista, o una de antes que no trae el tipo). Sin estabulado no se ofrece la lectura de comedero.
 */
export function tieneEstabulado(datos: DatosCampo | null): boolean | null {
  if (!datos) return null;
  if (datos.zonas.some((z) => z.tipo === 'estabulado')) return true;
  return datos.zonas.length === 0 || datos.zonas.some((z) => z.tipo !== undefined) ? false : null;
}

/** Lo mínimo para «sobró», como en el servidor: menos de 5 % es una capa delgada, «justo». */
export const PCT_SOBRA_MIN = 5;

/** Arma el registro de un formulario: los datos para la herramienta, el resumen y lo que falta o conviene revisar. */
export function armar(tipo: TipoRegistro, f: Formulario, datos: DatosCampo | null, ahora: Date): Armado {
  const ocurridoEn = ocurridoDe(f.fecha, f.hora);
  const resumen: string[] = [];
  const avisos: string[] = [];
  const fallar = (falta: string): Armado => ({ datos: null, ocurridoEn, resumen, falta, avisos });

  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha) || !/^\d{2}:\d{2}$/.test(f.hora) || Number.isNaN(Date.parse(ocurridoEn))) return fallar('Falta la fecha y la hora en que pasó.');
  if (Date.parse(ocurridoEn) > ahora.getTime() + TOLERANCIA_MS) return fallar('La fecha y la hora son futuras.');

  const conocidos = datos ? new Map(datos.animales.map((a) => [normalizarArete(a.arete), a])) : null;
  const zonaDe = (id: string | null) => datos?.zonas.find((z) => z.id === id)?.nombre ?? null;
  const revisarAretes = (aretes: string[]) => {
    if (!conocidos) return;
    const raros = aretes.filter((a) => !conocidos.has(normalizarArete(a)));
    if (raros.length) avisos.push(`${listaCorta(raros)} no ${raros.length === 1 ? 'está' : 'están'} en la lista del teléfono. Si no ${raros.length === 1 ? 'existe' : 'existen'}, la finca lo rechaza y queda para corregir.`);
  };

  if (tipo === 'movimiento') {
    const aretes = separarAretes(f.aretes);
    if (!aretes.length) return fallar('Falta al menos un arete.');
    if (!f.zona.trim()) return fallar('Falta la zona a donde pasan.');
    revisarAretes(aretes);
    const yaAhi = aretes.filter((a) => zonaDe(conocidos?.get(normalizarArete(a))?.zonaId ?? null) === f.zona.trim());
    if (yaAhi.length) avisos.push(`${listaCorta(yaAhi)} ya ${yaAhi.length === 1 ? 'está' : 'están'} en ${f.zona.trim()} según la lista del teléfono.`);
    resumen.push(`${listaCorta(aretes)} ${aretes.length === 1 ? 'pasa' : 'pasan'} a ${f.zona.trim()}.`);
    return { datos: { aretes, zona: f.zona.trim(), fecha: f.fecha }, ocurridoEn, resumen, falta: null, avisos };
  }

  if (tipo === 'muerte') {
    const arete = f.arete.trim();
    if (!arete) return fallar('Falta el arete.');
    revisarAretes([arete]);
    const zona = zonaDe(conocidos?.get(normalizarArete(arete))?.zonaId ?? null);
    resumen.push(`Murió el ${arete}${f.motivo.trim() ? ` (${f.motivo.trim()})` : ''}${f.lugar.trim() ? ` en ${f.lugar.trim()}` : zona ? `, estaba en ${zona}` : ''}.`);
    if (f.obs.trim()) resumen.push(f.obs.trim());
    return {
      datos: { arete, fecha: f.fecha, ...(f.lugar.trim() ? { lugar: f.lugar.trim() } : {}), ...(f.motivo.trim() ? { motivo: f.motivo.trim() } : {}), ...(f.obs.trim() ? { obs: f.obs.trim() } : {}) },
      ocurridoEn, resumen, falta: null, avisos,
    };
  }

  if (tipo === 'comedero') {
    const lecturas: Record<string, unknown>[] = [];
    const partes: string[] = [];
    for (const zona of zonasComedero(datos)) {
      const l = f.comedero[zona];
      if (!l?.lectura) continue;
      const nombre = zona || 'Estabulado';
      let sobraPct: number | undefined;
      if (l.lectura === 'sobra' && l.sobra.trim()) {
        sobraPct = numero(l.sobra.replace('%', ''));
        if (!Number.isInteger(sobraPct) || sobraPct < 0 || sobraPct > 100) return fallar(`Lo que sobró en ${nombre} va de 0 a 100 %.`);
        if (sobraPct < PCT_SOBRA_MIN) return fallar(`En ${nombre} sobró menos de ${PCT_SOBRA_MIN} %: eso es «Justo» (migajas o una capa delgada).`);
      }
      lecturas.push({ ...(zona ? { zona } : {}), lectura: l.lectura, ...(sobraPct !== undefined ? { sobraPct } : {}) });
      const palabra = LECTURAS_COMEDERO.find((x) => x.valor === l.lectura)!.nombre.toLowerCase();
      partes.push(`${nombre} ${l.lectura === 'sobra' ? `con sobra${sobraPct !== undefined ? ` (${sobraPct} %)` : ''}` : palabra}`);
    }
    if (!lecturas.length) return fallar('Falta cómo quedó el comedero.');
    resumen.push(`Comedero: ${partes.join(', ')}.`);
    return { datos: { fecha: f.fecha, lecturas }, ocurridoEn, resumen, falta: null, avisos };
  }

  if (tipo === 'nota') {
    const texto = f.texto.trim();
    if (!texto) return fallar('Falta lo que hay que recordar.');
    if (texto.length > 2000) return fallar('La nota es muy larga (máximo 2000 letras).');
    const arete = f.arete.trim();
    if (arete) revisarAretes([arete]);
    const de = [arete && `el ${arete}`, f.zona.trim()].filter(Boolean).join(', ');
    resumen.push(`${f.tema.trim() ? `${f.tema.trim()}: ` : ''}${texto}${de ? ` (${de})` : ''}`);
    return {
      datos: { texto, fecha: f.fecha, ...(f.tema.trim() ? { tema: f.tema.trim().slice(0, 60) } : {}), ...(arete ? { arete } : {}), ...(f.zona.trim() ? { zona: f.zona.trim() } : {}) },
      ocurridoEn, resumen, falta: null, avisos,
    };
  }

  // Tratamiento: a unos aretes o a todos los de una zona, con uno o varios productos.
  const aretes = separarAretes(f.aretes);
  if (f.modo === 'aretes' && !aretes.length) return fallar('Falta al menos un arete.');
  if (f.modo === 'zona' && !f.zona.trim()) return fallar('Falta la zona.');
  const productos = f.productos.filter((p) => p.producto.trim());
  if (!productos.length) return fallar('Falta qué se aplicó.');
  const catalogo = new Map((datos?.medicamentos ?? []).map((m) => [normalizar(m.nombre), m.retiroDias]));
  const lineas: string[] = [];
  const retiros: string[] = [];
  const args: Record<string, unknown>[] = [];
  for (const p of productos) {
    const nombre = p.producto.trim();
    const cantidad = p.cantidad.trim() ? numero(p.cantidad) : undefined;
    if (cantidad !== undefined && !(cantidad > 0)) return fallar(`Revise la cantidad de ${nombre}.`);
    const delCatalogo = catalogo.get(normalizar(nombre));
    let retiroDias: number | undefined;
    if (p.retiroDias.trim()) {
      retiroDias = numero(p.retiroDias);
      if (!Number.isInteger(retiroDias) || retiroDias < 0 || retiroDias > 365) return fallar(`Los días de retiro de ${nombre} van de 0 a 365.`);
    } else if (delCatalogo === undefined) {
      return fallar(`Falta cuántos días de retiro para carne dice la etiqueta de ${nombre} (0 si no tiene).`);
    }
    const dias = retiroDias ?? delCatalogo!;
    lineas.push(`${nombre}${cantidad === undefined ? '' : ` ${fmt(cantidad)} ${p.unidad}`}`);
    if (dias > 0) retiros.push(`${nombre}: ${dias} días de retiro${retiroDias !== undefined && retiroDias !== delCatalogo ? (delCatalogo === undefined ? ' (nuevo en el catálogo)' : ` (antes ${delCatalogo})`) : ''}`);
    args.push({ producto: nombre, ...(cantidad !== undefined ? { cantidad, unidad: p.unidad } : {}), ...(retiroDias !== undefined ? { retiroDias } : {}) });
  }
  if (f.modo === 'aretes') revisarAretes(aretes);
  const quienes = f.modo === 'zona' ? `todos los de ${f.zona.trim()}` : listaCorta(aretes);
  resumen.push(`${lineas.join(', ')} a ${quienes}${f.motivo.trim() ? ` (${f.motivo.trim()})` : ''}.`);
  resumen.push(...retiros);
  if (f.obs.trim()) resumen.push(f.obs.trim());
  const aplicacion = {
    ...(f.modo === 'zona' ? { zona: f.zona.trim() } : { aretes }), productos: args,
    ...(f.motivo.trim() ? { motivo: f.motivo.trim().slice(0, 200) } : {}), ...(f.obs.trim() ? { obs: f.obs.trim().slice(0, 500) } : {}),
  };
  return { datos: { fecha: f.fecha, aplicaciones: [aplicacion] }, ocurridoEn, resumen, falta: null, avisos };
}

/** De un registro guardado, el formulario para corregirlo (los rechazados se abren así). */
export function formularioDe(tipo: TipoRegistro, datos: Record<string, unknown>, ocurridoEn: string): Formulario {
  const [fecha, resto] = ocurridoEn.split('T');
  const f = formularioVacio(fecha, resto.slice(0, 5));
  const d = datos as {
    aretes?: string[]; zona?: string; arete?: string; lugar?: string; motivo?: string; obs?: string; texto?: string; tema?: string;
    aplicaciones?: { aretes?: string[]; zona?: string; productos: { producto: string; cantidad?: number; unidad?: Unidad; retiroDias?: number }[]; motivo?: string; obs?: string }[];
  };
  if (tipo === 'comedero') {
    const lecturas = (datos as { lecturas?: { zona?: string; lectura: LecturaComedero; sobraPct?: number }[] }).lecturas ?? [];
    return { ...f, comedero: Object.fromEntries(lecturas.map((l) => [l.zona ?? '', { lectura: l.lectura, sobra: l.sobraPct === undefined ? '' : String(l.sobraPct) }])) };
  }
  if (tipo === 'tratamiento') {
    const ap = d.aplicaciones?.[0];
    return {
      ...f, modo: ap?.zona ? 'zona' : 'aretes', aretes: (ap?.aretes ?? []).join(' '), zona: ap?.zona ?? '', motivo: ap?.motivo ?? '', obs: ap?.obs ?? '',
      productos: (ap?.productos ?? []).map((p) => ({
        producto: p.producto, cantidad: p.cantidad === undefined ? '' : fmt(p.cantidad), unidad: p.unidad ?? 'cc', retiroDias: p.retiroDias === undefined ? '' : String(p.retiroDias),
      })),
    };
  }
  return { ...f, aretes: (d.aretes ?? []).join(' '), zona: d.zona ?? '', arete: d.arete ?? '', lugar: d.lugar ?? '', motivo: d.motivo ?? '', obs: d.obs ?? '', texto: d.texto ?? '', tema: d.tema ?? '' };
}
