import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { unirDictado, useDictado } from '../dictado.js';
import { aDataUrl, subirDocumento } from '../documentos/api.js';
import { reducirImagen } from '../documentos/reducir.js';
import { tokenVigente } from '../sesion.js';
import { Icono, iconoDeArchivo } from './Iconos.js';

export type ParteMensaje = { type: 'text'; text: string } | { type: 'file'; data: string; mediaType: string; filename: string };

export interface Envio {
  partes: ParteMensaje[];
  documentos: { id: string; nombre: string; sinArchivo?: boolean; xml?: boolean }[];
}

interface Adjunto {
  clave: string;
  archivo: File;
  estado: 'listo' | 'subiendo' | 'error';
  error?: string;
  subido?: { id: string; nombre: string; cuerpo: Blob; mediaType: string; xml: boolean };
}

/** Tope de lo que se le manda al modelo: por archivo y por mensaje (los archivos del catálogo llegan a 20 MB). */
// El mensaje al agente pasa por una función de Vercel, que no acepta pedidos de más de 4,5 MB, y los archivos van en
// base64 (un tercio más grandes): 3 MB de archivos son unos 4 MB de mensaje. Lo que no cabe queda solo en el catálogo.
const MAX_POR_ARCHIVO = 3 * 1024 * 1024;
const MAX_POR_MENSAJE = 3 * 1024 * 1024;
// El XML es la factura electrónica de Hacienda (el MCP revisa que lo sea); en el celular suele venir sin tipo, por eso va también .xml.
const ACEPTA = 'image/jpeg,image/png,image/webp,application/pdf,.xml,application/xml,text/xml';
let siguiente = 0;

/**
 * El campo de escribir del chat, con 📎 para adjuntar (cámara, o foto, PDF o XML de Hacienda). Al mandar, primero sube cada adjunto
 * al catálogo (las fotos reducidas) y después entrega al chat el texto, los archivos para el agente y los ids de documento.
 * Si una subida falla, no se manda nada y la ficha lo dice.
 */
export function Compositor({ empresaId, conversacion, deshabilitado, onMandar, yaSubidos = [], onQuitarYaSubido }: {
  empresaId: string; conversacion?: string; deshabilitado: boolean; onMandar: (e: Envio) => Promise<void> | void;
  /** Documentos del catálogo que se mandan por su id (el agente los puede vincular; no se vuelven a subir). */
  yaSubidos?: { id: string; nombre: string; xml?: boolean }[]; onQuitarYaSubido?(id: string): void;
}) {
  const [texto, setTexto] = useState('');
  const [adjuntos, setAdjuntos] = useState<Adjunto[]>([]);
  const [menu, setMenu] = useState(false);
  const [mandando, setMandando] = useState(false);
  const camara = useRef<HTMLInputElement>(null);
  const archivo = useRef<HTMLInputElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const crecer = () => {
    const t = campo.current;
    if (!t) return;
    // Crece con el texto hasta un tope (el CSS pone el máximo).
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight}px`;
  };
  const dictado = useDictado((frase) => {
    setTexto((t) => unirDictado(t, frase));
    requestAnimationFrame(crecer);
  });

  const agregar = (lista: FileList | null) => {
    if (!lista?.length) return;
    // Copiarlos ya: el campo se vacía enseguida (para poder elegir el mismo archivo otra vez) y la FileList se vacía con él.
    // React puede correr el actualizador después, y entonces no encontraba ningún archivo.
    const archivos = [...lista];
    setAdjuntos((a) => [...a, ...archivos.map((f) => ({ clave: `a${siguiente++}`, archivo: f, estado: 'listo' as const }))]);
    setMenu(false);
  };
  const cambiar = (clave: string, c: Partial<Adjunto>) => setAdjuntos((a) => a.map((x) => (x.clave === clave ? { ...x, ...c } : x)));

  async function mandar() {
    const limpio = texto.trim();
    if ((!limpio && !adjuntos.length && !yaSubidos.length) || deshabilitado || mandando) return;
    if (dictado.escuchando) dictado.detener();
    setMandando(true);
    try {
      const partes: ParteMensaje[] = [{ type: 'text', text: limpio || 'Le mando este documento.' }];
      const documentos: Envio['documentos'] = [...yaSubidos];
      let paraElModelo = 0;
      for (const a of adjuntos) {
        try {
          // Ya subido en un intento anterior: no se vuelve a subir.
          let listo = a.subido;
          if (!listo) {
            cambiar(a.clave, { estado: 'subiendo', error: undefined });
            const esFoto = a.archivo.type.startsWith('image/');
            const reducido = esFoto ? await reducirImagen(a.archivo) : null;
            const cuerpo = reducido?.archivo ?? a.archivo;
            const nombre = esFoto ? a.archivo.name.replace(/\.[^.]+$/, '') + '.jpg' : a.archivo.name;
            const d = await subirDocumento({
              token: await tokenVigente(), empresaId, conversacion, archivo: cuerpo, nombre, miniatura: reducido?.miniatura,
              tipo: esFoto ? 'foto' : undefined,
            });
            // El tipo lo decide el MCP por los bytes: un XML de Hacienda vuelve como application/xml.
            listo = { id: d.id, nombre: d.nombre, cuerpo, mediaType: esFoto ? 'image/jpeg' : d.mime || a.archivo.type || 'application/pdf', xml: d.mime === 'application/xml' };
            a.subido = listo;
            cambiar(a.clave, { estado: 'listo', subido: listo });
          }
          // La factura electrónica no se le manda al modelo: la lee leer_factura_electronica con los datos exactos.
          if (listo.xml) {
            documentos.push({ id: listo.id, nombre: listo.nombre, xml: true });
            continue;
          }
          // Lo que ve el modelo tiene tope (eve lo reenvía en cada llamada): lo más grande queda solo en el catálogo.
          const cabe = listo.cuerpo.size <= MAX_POR_ARCHIVO && paraElModelo + listo.cuerpo.size <= MAX_POR_MENSAJE;
          if (cabe) {
            paraElModelo += listo.cuerpo.size;
            documentos.push({ id: listo.id, nombre: listo.nombre });
            partes.push({ type: 'file', data: await aDataUrl(listo.cuerpo), mediaType: listo.mediaType, filename: listo.nombre });
          } else {
            documentos.push({ id: listo.id, nombre: listo.nombre, sinArchivo: true });
          }
        } catch (e) {
          cambiar(a.clave, { estado: 'error', error: (e as Error).message });
          return;
        }
      }
      try {
        await onMandar({ partes, documentos });
      } catch {
        // El chat ya muestra el error; los adjuntos quedan listos (ya subidos) para reintentar.
        return;
      }
      setTexto('');
      if (campo.current) campo.current.style.height = '';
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
    // Enter baja de línea (en el celular no hay Shift+Enter); se manda con el botón o, en la computadora, con Ctrl/Cmd+Enter.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void mandar();
    }
  };

  const conMicrofono = dictado.disponible && (dictado.escuchando || (!texto.trim() && !adjuntos.length && !yaSubidos.length && !mandando));
  const visible = conMicrofono ? (dictado.escuchando ? 'detener' : 'microfono') : mandando ? '' : 'enviar';
  // Los dibujos están uno encima del otro y solo se ve el que toca: al cambiar, uno se desvanece en el otro. El botón responde de una vez.
  const dibujo = (
    <span className="dibujos">
      {(['microfono', 'detener', 'enviar'] as const).map((n) => <span key={n} className={n === visible ? 'visible' : undefined}><Icono nombre={n} tam={24} /></span>)}
      {mandando && <span className="visible"><span className="girando" aria-hidden="true" /></span>}
    </span>
  );

  return (
    <form className="chat-escribir" onSubmit={enviar}>
      {yaSubidos.length > 0 && (
        <ul className="fichas">
          {yaSubidos.map((d) => (
            <li key={d.id} className="ficha">
              <Icono nombre={iconoDeArchivo(d.nombre, d.xml ? 'application/xml' : '')} tam={16} /><span className="nombre-ficha">{d.nombre}</span>
              <button type="button" className="quitar" aria-label={`Quitar ${d.nombre}`} onClick={() => onQuitarYaSubido?.(d.id)}><Icono nombre="cerrar" tam={16} /></button>
            </li>
          ))}
        </ul>
      )}
      {adjuntos.length > 0 && (
        <ul className="fichas">
          {adjuntos.map((a) => (
            <li key={a.clave} className={`ficha ${a.estado}`}>
              <Icono nombre={iconoDeArchivo(a.archivo.name, a.archivo.type)} tam={16} />
              <span className="nombre-ficha">{a.archivo.name}</span>
              {a.estado === 'subiendo' && <span className="suave"> · subiendo…</span>}
              {a.error && <span className="error"> {a.error}</span>}
              <button type="button" className="quitar" aria-label={`Quitar ${a.archivo.name}`} onClick={() => setAdjuntos((l) => l.filter((x) => x.clave !== a.clave))}><Icono nombre="cerrar" tam={16} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="fila-escribir vidrio">
        <div className="adjuntar">
          <button type="button" className="clip" aria-label="Adjuntar" aria-expanded={menu} onClick={() => setMenu((m) => !m)} disabled={deshabilitado}><Icono nombre="clip" tam={24} /></button>
          {menu && (
            <div className="menu-adjuntar">
              <button type="button" onClick={() => camara.current?.click()}>Cámara</button>
              <button type="button" onClick={() => archivo.current?.click()}>Foto, PDF o XML</button>
            </div>
          )}
          <input ref={camara} className="oculto" type="file" accept="image/*" capture="environment" aria-label="Cámara" onChange={(e) => { agregar(e.target.files); e.target.value = ''; }} />
          <input ref={archivo} className="oculto" type="file" accept={ACEPTA} multiple aria-label="Foto, PDF o XML" onChange={(e) => { agregar(e.target.files); e.target.value = ''; }} />
        </div>
        <label htmlFor="mensaje" className="oculto">Mensaje</label>
        <textarea
          id="mensaje"
          ref={campo}
          rows={1}
          enterKeyHint="enter"
          placeholder={deshabilitado ? 'Abriendo el chat…' : dictado.escuchando ? 'Hable con calma…' : 'Pregunte o cuente'}
          value={texto}
          onChange={(e) => {
            setTexto(e.target.value);
            crecer();
          }}
          onKeyDown={teclas}
          disabled={deshabilitado}
        />
        {conMicrofono ? (
          <button type="button" className={`enviar microfono${dictado.escuchando ? ' grabando' : ''}`} disabled={deshabilitado}
            aria-label={dictado.escuchando ? 'Dejar de dictar' : 'Dictar por voz'} title={dictado.escuchando ? 'Dejar de dictar' : 'Dictar por voz'}
            aria-pressed={dictado.escuchando} onClick={() => (dictado.escuchando ? dictado.detener() : dictado.empezar())}>
            {dibujo}
          </button>
        ) : (
          <button type="submit" className="enviar" aria-label="Mandar" title="Mandar" disabled={deshabilitado || mandando || (!texto.trim() && !adjuntos.length && !yaSubidos.length)}>
            {dibujo}
          </button>
        )}
      </div>
      {dictado.escuchando && (
        <p className="dictando" role="status"><span className="punto-vivo" aria-hidden="true" />{dictado.oyendo || 'Escuchando… cuente todo lo que pasó, después lo revisa y lo manda.'}</p>
      )}
      {dictado.error && (
        <p className="error-dictado" role="alert">{dictado.error} <button type="button" onClick={dictado.limpiarError}>Entendido</button></p>
      )}
    </form>
  );
}
