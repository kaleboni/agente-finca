import { useEffect, useState } from 'react';
import { bajarArchivo, detalleDocumento, listarDocumentos, type DocumentoResumen, type Pestana } from '../documentos/api.js';
import { tokenVigente } from '../sesion.js';
import { Icono } from './Iconos.js';
import { VisorDocumento } from './VisorDocumento.js';

const PESTANAS: { clave: Pestana; nombre: string }[] = [
  { clave: 'documentos', nombre: 'Documentos' }, { clave: 'fotos', nombre: 'Fotos' },
  { clave: 'generados', nombre: 'Generados' }, { clave: 'recibidos', nombre: 'Recibidos' },
];

export const TIPOS: Record<string, string> = {
  factura_compra: 'Factura de compra', factura_insumo: 'Factura de insumo', factura_gasto: 'Factura de gasto', liquidacion_venta: 'Liquidación de venta',
  guia: 'Guía', planilla: 'Planilla', liquidacion_laboral: 'Liquidación laboral', reporte: 'Reporte', foto: 'Foto', otro: 'Otro',
};

const fecha = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: '2-digit', year: 'numeric' });
export const fechaCorta = (iso: string) => fecha.format(new Date(iso));
export const tamano = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);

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
    <button type="button" className="miniatura" onClick={onAbrir} aria-label={`Abrir ${d.nombre}`}>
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

  useEffect(() => {
    if (!abrirId) return;
    let vivo = true;
    tokenVigente()
      .then((t) => detalleDocumento(t, empresaId, abrirId))
      .then((d) => vivo && setAbierto(d))
      .catch((e: Error) => vivo && setError(e.message));
    return () => {
      vivo = false;
    };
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
      <VisorDocumento empresaId={empresaId} documento={abierto} onVolver={() => setAbierto(null)}
        onBorrado={() => { setAbierto(null); setVersion((v) => v + 1); }}
        onUsarEnChat={(d) => { onUsarEnChat(d); onCerrar(); }}
        puedeIrA={puedeIrA} onIrA={onIrA && ((c) => { onIrA(c); onCerrar(); })} />
    );
  }

  return (
    <section className="catalogo" aria-label="Catálogo de documentos">
      <header className="catalogo-cabeza">
        <h2>Documentos</h2>
        <button type="button" className="enlace" onClick={onCerrar}>Volver al chat</button>
      </header>
      <div role="tablist" className="pestanas">
        {PESTANAS.map((p) => (
          <button key={p.clave} type="button" role="tab" aria-selected={pestana === p.clave} className={pestana === p.clave ? 'activa' : ''} onClick={() => setPestana(p.clave)}>
            {p.nombre}
          </button>
        ))}
      </div>
      <div className="filtros">
        <label htmlFor="buscar-doc" className="oculto">Buscar</label>
        <input id="buscar-doc" type="search" placeholder="Buscar…" value={texto} onChange={(e) => setTexto(e.target.value)} />
        <label htmlFor="tipo-doc" className="oculto">Tipo</label>
        <select id="tipo-doc" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">Todos los tipos</option>
          {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      {docs?.length === 0 && <p className="suave vacio">No hay documentos aquí todavía.</p>}
      {docs && pestana === 'fotos' ? (
        <div className="cuadricula">
          {docs.map((d) => <Miniatura key={d.id} empresaId={empresaId} d={d} onAbrir={() => setAbierto(d)} />)}
        </div>
      ) : (
        <ul className="lista-docs">
          {docs?.map((d) => (
            <li key={d.id}>
              <button type="button" className="fila-doc" onClick={() => setAbierto(d)}>
                {d.mime.startsWith('image/') ? <span className="icono-doc gris" aria-hidden="true"><Icono nombre="foto" tam={20} /></span>
                  : d.mime === 'application/pdf' ? <span className="icono-doc gris" aria-hidden="true"><Icono nombre="pdf" tam={20} /></span>
                    : d.mime === 'application/xml' ? <span className="icono-doc" aria-hidden="true"><Icono nombre="factura" tam={20} /></span>
                      : <span className="icono-doc gris" aria-hidden="true"><Icono nombre="tabla" tam={20} /></span>}
                <span className="fila-texto"><span className="nombre-doc">{d.nombre}</span>{' '}
                <span className="suave meta-doc">{TIPOS[d.tipo] ?? d.tipo} · {fechaCorta(d.creadoEn)} · {tamano(d.tamano)}{d.recibido ? ' · recibido' : ''}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
