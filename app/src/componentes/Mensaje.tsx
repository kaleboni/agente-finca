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
        : <Markdown key={p.id ?? i} remarkPlugins={[remarkGfm]} components={COMPONENTES} disallowedElements={SIN_IMAGENES} unwrapDisallowed>{separarSiguientes(p.text).cuerpo}</Markdown>)}
      {archivos.map((a, i) => (
        <p key={`f${i}`} className="ficha-archivo"><Icono nombre={iconoDeArchivo(a.filename ?? '', a.mediaType)} tam={16} /> {a.filename ?? 'archivo'}</p>
      ))}
    </div>
  );
}
