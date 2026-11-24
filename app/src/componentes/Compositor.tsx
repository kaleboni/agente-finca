import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { aDataUrl, subirDocumento } from '../documentos/api.js';
import { reducirImagen } from '../documentos/reducir.js';
import { tokenVigente } from '../sesion.js';

export type ParteMensaje = { type: 'text'; text: string } | { type: 'file'; data: string; mediaType: string; filename: string };

export interface Envio {
  partes: ParteMensaje[];
  documentos: { id: string; nombre: string }[];
}

interface Adjunto {
  clave: string;
  archivo: File;
  estado: 'listo' | 'subiendo' | 'error';
  error?: string;
}

const ACEPTA = 'image/jpeg,image/png,image/webp,application/pdf';
let siguiente = 0;

/**
 * El campo de escribir del chat, con 📎 para adjuntar (cámara, o foto o PDF). Al mandar, primero sube cada adjunto
 * al catálogo (las fotos reducidas) y después entrega al chat el texto, los archivos para el agente y los ids de documento.
 * Si una subida falla, no se manda nada y la ficha lo dice.
 */
export function Compositor({ empresaId, conversacion, deshabilitado, onMandar, yaSubidos = [], onQuitarYaSubido }: {
  empresaId: string; conversacion?: string; deshabilitado: boolean; onMandar: (e: Envio) => Promise<void> | void;
  /** Documentos del catálogo que se mandan por su id (el agente los puede vincular; no se vuelven a subir). */
  yaSubidos?: { id: string; nombre: string }[]; onQuitarYaSubido?(id: string): void;
}) {
  const [texto, setTexto] = useState('');
  const [adjuntos, setAdjuntos] = useState<Adjunto[]>([]);
  const [menu, setMenu] = useState(false);
  const [mandando, setMandando] = useState(false);
  const camara = useRef<HTMLInputElement>(null);
  const archivo = useRef<HTMLInputElement>(null);

  const agregar = (lista: FileList | null) => {
    if (!lista?.length) return;
    setAdjuntos((a) => [...a, ...[...lista].map((f) => ({ clave: `a${siguiente++}`, archivo: f, estado: 'listo' as const }))]);
    setMenu(false);
  };
  const cambiar = (clave: string, c: Partial<Adjunto>) => setAdjuntos((a) => a.map((x) => (x.clave === clave ? { ...x, ...c } : x)));

  async function mandar() {
    const limpio = texto.trim();
    if ((!limpio && !adjuntos.length && !yaSubidos.length) || deshabilitado || mandando) return;
    setMandando(true);
    try {
      const partes: ParteMensaje[] = [{ type: 'text', text: limpio || 'Le mando este documento.' }];
      const documentos: Envio['documentos'] = [...yaSubidos];
      for (const a of adjuntos) {
        cambiar(a.clave, { estado: 'subiendo', error: undefined });
        try {
          const esFoto = a.archivo.type.startsWith('image/');
          const reducido = esFoto ? await reducirImagen(a.archivo) : null;
          const cuerpo = reducido?.archivo ?? a.archivo;
          const nombre = esFoto ? a.archivo.name.replace(/\.[^.]+$/, '') + '.jpg' : a.archivo.name;
          const d = await subirDocumento({
            token: await tokenVigente(), empresaId, conversacion, archivo: cuerpo, nombre, miniatura: reducido?.miniatura,
            tipo: esFoto ? 'foto' : undefined,
          });
          documentos.push({ id: d.id, nombre: d.nombre });
          partes.push({ type: 'file', data: await aDataUrl(cuerpo), mediaType: esFoto ? 'image/jpeg' : a.archivo.type || 'application/pdf', filename: d.nombre });
        } catch (e) {
          cambiar(a.clave, { estado: 'error', error: (e as Error).message });
          return;
        }
      }
      await onMandar({ partes, documentos });
      setTexto('');
      setAdjuntos([]);
      for (const d of yaSubidos) onQuitarYaSubido?.(d.id);
    } finally {
      setMandando(false);
    }
  }

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    void mandar();
  };
  const teclas = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void mandar();
    }
  };

  return (
    <form className="chat-escribir" onSubmit={enviar}>
      {yaSubidos.length > 0 && (
        <ul className="fichas">
          {yaSubidos.map((d) => (
            <li key={d.id} className="ficha">
              <span aria-hidden="true">📁 </span><span className="nombre-ficha">{d.nombre}</span>
              <button type="button" className="quitar" aria-label={`Quitar ${d.nombre}`} onClick={() => onQuitarYaSubido?.(d.id)}>✕</button>
            </li>
          ))}
        </ul>
      )}
      {adjuntos.length > 0 && (
        <ul className="fichas">
          {adjuntos.map((a) => (
            <li key={a.clave} className={`ficha ${a.estado}`}>
              <span aria-hidden="true">{a.archivo.type.startsWith('image/') ? '🖼' : '📄'} </span>
              <span className="nombre-ficha">{a.archivo.name}</span>
              {a.estado === 'subiendo' && <span className="suave"> · subiendo…</span>}
              {a.error && <span className="error"> {a.error}</span>}
              <button type="button" className="quitar" aria-label={`Quitar ${a.archivo.name}`} onClick={() => setAdjuntos((l) => l.filter((x) => x.clave !== a.clave))}>✕</button>
            </li>
          ))}
        </ul>
      )}
      <div className="fila-escribir">
        <div className="adjuntar">
          <button type="button" className="clip" aria-label="Adjuntar" aria-expanded={menu} onClick={() => setMenu((m) => !m)} disabled={deshabilitado}>📎</button>
          {menu && (
            <div className="menu-adjuntar">
              <button type="button" onClick={() => camara.current?.click()}>Cámara</button>
              <button type="button" onClick={() => archivo.current?.click()}>Foto o PDF</button>
            </div>
          )}
          <input ref={camara} className="oculto" type="file" accept="image/*" capture="environment" aria-label="Cámara" onChange={(e) => { agregar(e.target.files); e.target.value = ''; }} />
          <input ref={archivo} className="oculto" type="file" accept={ACEPTA} multiple aria-label="Foto o PDF" onChange={(e) => { agregar(e.target.files); e.target.value = ''; }} />
        </div>
        <label htmlFor="mensaje" className="oculto">Mensaje</label>
        <textarea
          id="mensaje"
          rows={1}
          placeholder={deshabilitado ? 'Recuperando la conversación…' : 'Escriba aquí…'}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={teclas}
          disabled={deshabilitado}
        />
        <button type="submit" className="boton" disabled={deshabilitado || mandando || (!texto.trim() && !adjuntos.length && !yaSubidos.length)}>Mandar</button>
      </div>
    </form>
  );
}
