import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { bajarArchivo, detalleDocumento, listarDocumentos, type DocumentoResumen, type Pestana } from '../documentos/api.js';
import { TIPOS } from '../documentos/nombres.js';
import { tokenVigente } from '../sesion.js';
import { agrupar, diaCorto, mesDe } from '../fechas.js';
import { Icono, iconoDeArchivo } from './Iconos.js';
import { Esqueleto, Nada } from './Piezas.js';
import { VisorDocumento } from './VisorDocumento.js';

const PESTANAS: { clave: Pestana; nombre: string }[] = [
  { clave: 'documentos', nombre: 'Documentos' }, { clave: 'fotos', nombre: 'Fotos' },
  { clave: 'generados', nombre: 'Generados' }, { clave: 'recibidos', nombre: 'Recibidos' },
];

/** Qué va en cada pestaña cuando todavía no hay nada, y cómo llega. */
const VACIO: Record<Pestana, [string, string]> = {
  documentos: ['Aquí van sus papeles', 'Mándele al agente la foto de una factura o una guía, y queda guardada con su fecha y su tipo.'],
  fotos: ['Aquí van sus fotos', 'Mándele al agente la foto de un animal o un potrero, y queda guardada.'],
  generados: ['Aquí quedan los reportes', 'Pídale al agente la carpeta del mes o un Excel, y queda guardado.'],
  recibidos: ['Aquí llega lo que le manden', 'Lo que otra persona de la finca le mande sale en esta lista.'],
};

/** "XML", "Excel", "PDF": la clase de archivo como la llama la gente. */
const formato = (d: DocumentoResumen) => (d.mime.startsWith('image/') ? 'Foto' : /sheet|excel/.test(d.mime) ? 'Excel' : (/\.([a-z0-9]{2,4})$/i.exec(d.nombre)?.[1] ?? 'Archivo').toUpperCase());

/** Miniatura de una foto, bajada con el token (sin URL pública) y liberada al salir. */
function Miniatura({ empresaId, d, onAbrir }: { empresaId: string; d: DocumentoResumen; onAbrir: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    let creado: string | null = null;
    if (d.conMiniatura) {
      tokenVigente()
        .then((t) => bajarArchivo(t, empresaId, d.id, true))
        .then((b) => {
          creado = URL.createObjectURL(b);
          if (vivo) setUrl(creado);
        })
        .catch(() => undefined);
    }
    return () => {
      vivo = false;
      if (creado) URL.revokeObjectURL(creado);
    };
  }, [empresaId, d.id, d.conMiniatura]);
  return (
    <button type="button" className="miniatura" data-documento={d.id} onClick={onAbrir} aria-label={`Abrir ${d.nombre}`}>
      {url ? <img src={url} alt={d.nombre} /> : <Icono nombre="foto" tam={24} />}
    </button>
  );
}

/** El catálogo de documentos: lo que la persona subió o generó, lo que le mandaron y lo vinculado que su puesto puede ver. */
export function Catalogo({ empresaId, abrirId, onCerrar, onUsarEnChat, puedeIrA, onIrA }: {
  empresaId: string; abrirId?: string; onCerrar(): void; onUsarEnChat(d: { id: string; nombre: string; xml?: boolean }): void;
  puedeIrA?: (conversacion: string) => boolean; onIrA?: (conversacion: string) => void;
}) {
  const [pestana, setPestana] = useState<Pestana>('documentos');
  const [texto, setTexto] = useState('');
  const [tipo, setTipo] = useState('');
  const [docs, setDocs] = useState<DocumentoResumen[] | null>(null);
  const [error, setError] = useState('');
  const [abierto, setAbierto] = useState<DocumentoResumen | null>(null);
  const [version, setVersion] = useState(0);
  /** En qué parte de la lista iba la persona y qué fila tocó: el archivo abre arriba, y al volver sigue donde estaba. */
  const raiz = useRef<HTMLDivElement>(null);
  const lugar = useRef<{ alto: number; id: string } | null>(null);
  const capa = () => raiz.current?.closest('.capa-catalogo');
  const abrir = (d: DocumentoResumen) => {
    lugar.current = { alto: capa()?.scrollTop ?? 0, id: d.id };
    setAbierto(d);
  };
  useLayoutEffect(() => {
    const c = capa();
    if (!lugar.current) return;
    if (c) c.scrollTop = abierto ? 0 : lugar.current.alto;
    if (abierto) return;
    // Quien usa teclado o lector de pantalla también vuelve a su fila.
    [...raiz.current!.querySelectorAll<HTMLElement>('[data-documento]')].find((e) => e.dataset.documento === lugar.current!.id)?.focus({ preventScroll: true });
    lugar.current = null;
  }, [abierto]);
  /** Otra pestaña u otro tipo es otra lista: mientras llega se ve su forma, no la lista de antes. */
  const cambiar = (hacer: () => void) => { setDocs(null); setError(''); hacer(); };

  useEffect(() => {
    if (!abrirId) return;
    let vivo = true;
    tokenVigente()
      .then((t) => detalleDocumento(t, empresaId, abrirId))
      .then((d) => vivo && abrir(d))
      .catch((e: Error) => vivo && setError(e.message));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaId, abrirId]);

  useEffect(() => {
    let vivo = true;
    const espera = setTimeout(() => {
      tokenVigente()
        .then((t) => listarDocumentos(t, empresaId, { pestana, texto, tipo: tipo || undefined }))
        .then((d) => vivo && (setDocs(d), setError('')))
        .catch((e: Error) => vivo && setError(e.message));
    }, texto ? 250 : 0);
    return () => {
      vivo = false;
      clearTimeout(espera);
    };
  }, [empresaId, pestana, texto, tipo, version]);

  if (abierto) {
    return (
      <div ref={raiz}>
        <VisorDocumento empresaId={empresaId} documento={abierto} onVolver={() => setAbierto(null)}
          onBorrado={() => { setDocs((l) => l && l.filter((d) => d.id !== abierto.id)); setAbierto(null); setVersion((v) => v + 1); }}
          onUsarEnChat={(d) => { onUsarEnChat(d); onCerrar(); }}
          puedeIrA={puedeIrA} onIrA={onIrA && ((c) => { onIrA(c); onCerrar(); })} />
      </div>
    );
  }

  return (
    <div ref={raiz}>
      <section className="catalogo" aria-label="Catálogo de documentos">
        <header className="catalogo-cabeza">
          <h2>Documentos</h2>
        </header>
        <div className="busca">
          <Icono nombre="buscar" />
          <input type="search" aria-label="Buscar" placeholder="Buscar" value={texto} onChange={(e) => setTexto(e.target.value)} />
          <label className={tipo ? 'busca-tipo puesto' : 'busca-tipo'}>
            <Icono nombre="filtro" /><span aria-hidden="true">Tipo</span>
            <select aria-label="Tipo" value={tipo} onChange={(e) => cambiar(() => setTipo(e.target.value))}>
              <option value="">Todos los tipos</option>
              {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        <div role="tablist" className="segmentos">
          {PESTANAS.map((p) => (
            <button key={p.clave} type="button" role="tab" aria-selected={pestana === p.clave} onClick={() => p.clave !== pestana && cambiar(() => setPestana(p.clave))}>{p.nombre}</button>
          ))}
        </div>
        {tipo && <button type="button" className="siguiente filtro-puesto" aria-label={`Quitar el filtro: ${TIPOS[tipo]}`} onClick={() => cambiar(() => setTipo(''))}><Icono nombre="cerrar" tam={16} />{TIPOS[tipo]}</button>}
        {error && docs && <p role="alert" className="aviso-chat error">{error}</p>}
        {error && !docs && <Nada fallo titulo="No se pudieron traer" boton="Intentar de nuevo" onBoton={() => cambiar(() => setVersion((v) => v + 1))}>{error} Lo guardado no se pierde.</Nada>}
        {!docs && !error && <Esqueleto texto="Buscando los documentos…" />}
        {docs?.length === 0 && (texto || tipo
          ? <Nada titulo="Nada con esa búsqueda" boton="Ver todos" onBoton={() => cambiar(() => { setTexto(''); setTipo(''); })}>Pruebe con otra palabra o con otro tipo.</Nada>
          : <Nada titulo={VACIO[pestana][0]} boton={pestana === 'recibidos' ? undefined : 'Ir al agente'} onBoton={onCerrar}>{VACIO[pestana][1]}</Nada>)}
        {docs && agrupar(docs, (d) => mesDe(d.creadoEn)).map((mes) => (
          <section key={mes.nombre} className="seccion" aria-label={mes.nombre}>
            <h3>{mes.nombre}</h3>
            {pestana === 'fotos' ? (
              <div className="cuadricula">
                {mes.de.map((d) => <Miniatura key={d.id} empresaId={empresaId} d={d} onAbrir={() => abrir(d)} />)}
              </div>
            ) : (
              <ul className="lista-docs">
                {mes.de.map((d) => (
                  <li key={d.id}>
                    <button type="button" className="fila-doc" data-documento={d.id} onClick={() => abrir(d)}>
                      <span className={d.mime === 'application/xml' ? 'icono-doc' : 'icono-doc gris'} aria-hidden="true"><Icono nombre={iconoDeArchivo(d.nombre, d.mime)} tam={20} /></span>
                      <span className="fila-texto"><span className="nombre-doc">{d.nombre}</span>{' '}
                        <span className="suave meta-doc">{TIPOS[d.tipo] ?? d.tipo} · {diaCorto(d.creadoEn)} · {formato(d)}{d.recibido ? ' · recibido' : ''}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </section>
    </div>
  );
}
