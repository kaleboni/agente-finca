import type { EveMessage } from 'eve/react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Icono, iconoDeArchivo } from './Iconos.js';
import { separarSiguientes } from '../siguientes.js';

// Las tablas van dentro de una caja con scroll horizontal: en el teléfono una tabla ancha no rompe la pantalla.
const COMPONENTES: Components = {
  table: ({ children }) => (
    <div className="tabla-scroll" style={{ overflowX: 'auto' }}>
      <table>{children}</table>
    </div>
  ),
  a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
};

type Nodo = { type: string; tagName?: string; value?: string; children?: Nodo[]; properties?: Record<string, unknown> };
const textoDe = (n: Nodo): string => n.value ?? (n.children ?? []).map(textoDe).join('');
const hijos = (n: Nodo, etiqueta: string): Nodo[] => (n.children ?? []).flatMap((h) => (h.tagName === etiqueta ? [h] : hijos(h, etiqueta)));
/** Un número, con su signo, su ₡ o su unidad: «361,9 kg», «₡3 140», «+4 %». */
const ES_NUMERO = /^[-+−–]?\s?(?:₡|\$|US\$)?\s?\d[\d.,\s]*\s?(?:%|[a-záéíóú₡/²³]{1,12}(?: (?:por|al) [a-zá-ú]+)?)?$/i;

/** Las columnas de números van a la derecha, para compararlos de un vistazo; las de palabras se quedan a la izquierda. */
export function numerosALaDerecha() {
  return (arbol: Nodo) => {
    for (const tabla of hijos(arbol, 'table')) {
      const filas = hijos(tabla, 'tr').map((f) => (f.children ?? []).filter((c) => c.tagName === 'td' || c.tagName === 'th'));
      const cuerpo = filas.slice(1);
      filas[0]?.forEach((_, i) => {
        const datos = cuerpo.map((f) => (f[i] ? textoDe(f[i]).trim() : '')).filter((t) => t && t !== '—' && t !== '-');
        if (i > 0 && datos.length && datos.every((t) => ES_NUMERO.test(t))) for (const f of filas) if (f[i]) f[i].properties = { ...f[i].properties, className: ['numero'] };
      });
    }
  };
}

// Sin imágenes: una imagen en markdown haría que el teléfono pidiera una URL armada por el modelo (fuga de datos).
const SIN_IMAGENES = ['img'];

/** El texto de un mensaje: el del agente en markdown (con tablas), el del usuario tal como lo escribió. */
export function Mensaje({ partes, deUsuario }: { partes: EveMessage['parts']; deUsuario: boolean }) {
  const textos = partes.filter((p): p is Extract<typeof p, { type: 'text' }> => p.type === 'text');
  // Los archivos que mandó el usuario (fotos y PDF): una ficha con el nombre; el archivo está en el catálogo.
  const archivos = deUsuario
    ? partes.filter((p) => p.type === 'file').map((p) => p as unknown as { filename?: string; mediaType?: string })
    : [];
  if (!textos.length && !archivos.length) return null;
  return (
    <div className={deUsuario ? 'burbuja usuario' : 'respuesta'}>
      {textos.map((p, i) => deUsuario
        ? <p key={p.id ?? i} className="texto-usuario">{p.text}</p>
        : <Markdown key={p.id ?? i} remarkPlugins={[remarkGfm]} rehypePlugins={[numerosALaDerecha]} components={COMPONENTES} disallowedElements={SIN_IMAGENES} unwrapDisallowed>{separarSiguientes(p.text).cuerpo}</Markdown>)}
      {archivos.map((a, i) => (
        <p key={`f${i}`} className="ficha-archivo"><Icono nombre={iconoDeArchivo(a.filename ?? '', a.mediaType)} tam={16} /> {a.filename ?? 'archivo'}</p>
      ))}
    </div>
  );
}
