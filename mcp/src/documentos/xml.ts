/**
 * Lector de XML mínimo, sin dependencias, para los comprobantes de Hacienda.
 * No acepta DOCTYPE ni entidades declaradas (así no hay "bomba de entidades" ni lectura de archivos del servidor):
 * solo las cinco entidades de siempre (&lt; &gt; &amp; &quot; &apos;) y los caracteres numéricos (&#233; &#xE9;).
 */
export interface NodoXml {
  /** Nombre sin prefijo de espacio de nombres: `ds:Signature` → `Signature`. */
  nombre: string;
  atributos: Record<string, string>;
  hijos: NodoXml[];
  texto: string;
}

export class ErrorXml extends Error {}

const MAX_PROFUNDIDAD = 64;
const MAX_NODOS = 100_000;
const NOMBRE = /^[A-Za-z_][\w.\-:]*/;
const ENTIDADES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodificar(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);|&/g, (m, ent: string | undefined) => {
    if (!ent) throw new ErrorXml('El XML trae un & suelto.');
    if (ent.startsWith('#')) {
      const codigo = ent.startsWith('#x') ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      if (!(codigo > 0 && codigo <= 0x10ffff)) throw new ErrorXml('El XML trae un carácter que no existe.');
      return String.fromCodePoint(codigo);
    }
    const v = ENTIDADES[ent];
    if (v === undefined) throw new ErrorXml(`El XML usa una entidad desconocida (&${ent};).`);
    return v;
  });
}

const sinPrefijo = (n: string) => n.slice(n.indexOf(':') + 1);

/** Lee el texto de un XML y devuelve su elemento raíz. */
export function leerXml(entrada: string): NodoXml {
  const s = entrada.replace(/^\uFEFF/, '');
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new ErrorXml('El XML trae declaraciones (DOCTYPE) que no se aceptan.');
  const pila: NodoXml[] = [];
  let raiz: NodoXml | null = null;
  let nodos = 0;
  let i = 0;
  const fin = (marca: string, desde: number) => {
    const j = s.indexOf(marca, desde);
    if (j < 0) throw new ErrorXml('El XML está cortado o mal formado.');
    return j;
  };
  while (i < s.length) {
    if (s[i] !== '<') {
      const j = s.indexOf('<', i);
      const texto = s.slice(i, j < 0 ? s.length : j);
      if (pila.length) pila[pila.length - 1].texto += decodificar(texto);
      else if (texto.trim()) throw new ErrorXml('El XML trae texto fuera del elemento principal.');
      i = j < 0 ? s.length : j;
      continue;
    }
    if (s.startsWith('<?', i)) {
      i = fin('?>', i + 2) + 2;
      continue;
    }
    if (s.startsWith('<!--', i)) {
      i = fin('-->', i + 4) + 3;
      continue;
    }
    if (s.startsWith('<![CDATA[', i)) {
      const j = fin(']]>', i + 9);
      if (!pila.length) throw new ErrorXml('El XML trae datos fuera del elemento principal.');
      pila[pila.length - 1].texto += s.slice(i + 9, j);
      i = j + 3;
      continue;
    }
    if (s.startsWith('</', i)) {
      const j = fin('>', i + 2);
      const nombre = s.slice(i + 2, j).trim();
      const abierto = pila.pop();
      if (!abierto || sinPrefijo(nombre) !== abierto.nombre) throw new ErrorXml('El XML está mal formado (una etiqueta no cierra bien).');
      i = j + 1;
      continue;
    }
    // Etiqueta de apertura: <Nombre atributo="valor" ...> o <Nombre ... />
    const nombre = NOMBRE.exec(s.slice(i + 1, i + 201))?.[0];
    if (!nombre) throw new ErrorXml('El XML está mal formado.');
    if (raiz && !pila.length) throw new ErrorXml('El XML trae más de un elemento principal.');
    let k = i + 1 + nombre.length;
    const atributos: Record<string, string> = {};
    for (;;) {
      while (/\s/.test(s[k] ?? '')) k++;
      if (s[k] === '>' || s.startsWith('/>', k)) break;
      const atr = NOMBRE.exec(s.slice(k, k + 201))?.[0];
      if (!atr) throw new ErrorXml('El XML está mal formado (un atributo).');
      k += atr.length;
      while (/\s/.test(s[k] ?? '')) k++;
      if (s[k] !== '=') throw new ErrorXml('El XML está mal formado (un atributo sin valor).');
      k++;
      while (/\s/.test(s[k] ?? '')) k++;
      const comilla = s[k];
      if (comilla !== '"' && comilla !== "'") throw new ErrorXml('El XML está mal formado (un valor sin comillas).');
      const cierre = fin(comilla, k + 1);
      atributos[atr] = decodificar(s.slice(k + 1, cierre));
      k = cierre + 1;
    }
    const vacio = s.startsWith('/>', k);
    const nodo: NodoXml = { nombre: sinPrefijo(nombre), atributos, hijos: [], texto: '' };
    if (++nodos > MAX_NODOS) throw new ErrorXml('El XML es demasiado grande.');
    if (pila.length) pila[pila.length - 1].hijos.push(nodo);
    else raiz = nodo;
    if (!vacio) {
      pila.push(nodo);
      if (pila.length > MAX_PROFUNDIDAD) throw new ErrorXml('El XML está demasiado anidado.');
    }
    i = k + (vacio ? 2 : 1);
  }
  if (!raiz || pila.length) throw new ErrorXml('El XML está cortado o mal formado.');
  return raiz;
}

/** El primer hijo con ese nombre (sin prefijo). */
export const hijo = (n: NodoXml | undefined, nombre: string): NodoXml | undefined => n?.hijos.find((h) => h.nombre === nombre);
/** Todos los hijos con ese nombre. */
export const hijos = (n: NodoXml | undefined, nombre: string): NodoXml[] => n?.hijos.filter((h) => h.nombre === nombre) ?? [];
/** El texto (sin espacios a los lados) del hijo con ese nombre, o null si no está o viene vacío. */
export function texto(n: NodoXml | undefined, ...ruta: string[]): string | null {
  let actual = n;
  for (const parte of ruta) actual = hijo(actual, parte);
  const t = actual?.texto.trim();
  return t ? t : null;
}
