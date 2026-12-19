import { useEffect, useState } from 'react';
import { bajarArchivo, borrarDocumento, detalleDocumento, enviarDocumento, miembros, type DetalleDocumento, type DocumentoResumen } from '../documentos/api.js';
import { tokenVigente } from '../sesion.js';
import { PUESTO } from './ElegirFinca.js';

const TIPOS_PEQ: Record<string, string> = { compras: 'Compra', gastos: 'Gasto', insumo_compras: 'Compra de insumo', ventas_lotes: 'Venta' };

/** Ver un documento y lo que se puede hacer con él: bajar, compartir, mandar a alguien, usarlo en el chat, ir a la conversación, borrar. */
export function VisorDocumento({ empresaId, documento, onVolver, onBorrado, onUsarEnChat, puedeIrA, onIrA }: {
  empresaId: string; documento: DocumentoResumen; onVolver(): void; onBorrado(): void; onUsarEnChat(d: { id: string; nombre: string }): void;
  puedeIrA?: (c: string) => boolean; onIrA?: (c: string) => void;
}) {
  const [detalle, setDetalle] = useState<DetalleDocumento | null>(null);
  const [archivo, setArchivo] = useState<{ url: string; blob: Blob } | null>(null);
  const [preguntarBorrar, setPreguntarBorrar] = useState(false);
  const [aviso, setAviso] = useState('');
  const [error, setError] = useState('');
  const [lista, setLista] = useState<{ usuarioId: string; email: string; rol: string }[] | null>(null);

  useEffect(() => {
    let vivo = true;
    let url: string | null = null;
    (async () => {
      try {
        const t = await tokenVigente();
        const [d, b] = await Promise.all([detalleDocumento(t, empresaId, documento.id), bajarArchivo(t, empresaId, documento.id)]);
        if (!vivo) return;
        url = URL.createObjectURL(b);
        setDetalle(d);
        setArchivo({ url, blob: b });
      } catch (e) {
        if (vivo) setError((e as Error).message);
      }
    })();
    return () => {
      vivo = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [empresaId, documento.id]);

  async function compartir() {
    if (!archivo) return;
    const f = new File([archivo.blob], documento.nombre, { type: documento.mime });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [f] })) {
      await nav.share({ files: [f], title: documento.nombre }).catch(() => undefined);
    } else {
      descargar();
    }
  }

  function descargar() {
    if (!archivo) return;
    const a = document.createElement('a');
    a.href = archivo.url;
    a.download = documento.nombre;
    a.click();
  }

  async function abrirLista() {
    setError('');
    setAviso('');
    try {
      setLista(await miembros(await tokenVigente(), empresaId));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function mandarA(m: { usuarioId: string; email: string }) {
    setLista(null);
    try {
      await enviarDocumento(await tokenVigente(), empresaId, documento.id, m.usuarioId);
      setAviso(`Mandado a ${m.email}. Le aparece en Recibidos.`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function borrar() {
    try {
      await borrarDocumento(await tokenVigente(), empresaId, documento.id);
      onBorrado();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const esImagen = documento.mime.startsWith('image/');
  const esPdf = documento.mime === 'application/pdf';

  return (
    <section className="catalogo visor" aria-label={documento.nombre}>
      <header className="catalogo-cabeza">
        <button type="button" className="enlace" onClick={onVolver}>← Documentos</button>
      </header>
      <h2 className="nombre-visor">{documento.nombre}</h2>
      <div className="vista">
        {!archivo && !error && <p className="suave">Abriendo…</p>}
        {archivo && esImagen && <img src={archivo.url} alt={documento.nombre} />}
        {archivo && esPdf && <iframe src={archivo.url} title={documento.nombre} />}
        {archivo && !esImagen && !esPdf && <p className="suave">Este archivo se abre al descargarlo.</p>}
      </div>
      {detalle?.vinculos.length ? (
        <div className="vinculos">
          <p className="suave">Vinculado a:</p>
          <ul>{detalle.vinculos.map((v) => <li key={v.id}>{v.texto} <span className="suave">({TIPOS_PEQ[v.tabla] ?? v.tabla})</span></li>)}</ul>
        </div>
      ) : null}
      {aviso && <p className="nota">{aviso}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="acciones-visor">
        <button type="button" className="boton" onClick={descargar} disabled={!archivo}>Descargar</button>
        <button type="button" className="boton secundario" onClick={() => void compartir()} disabled={!archivo}>Compartir</button>
        <button type="button" className="boton secundario" onClick={() => void abrirLista()}>Mandar a…</button>
        <button type="button" className="boton secundario" onClick={() => onUsarEnChat({ id: documento.id, nombre: documento.nombre })}>Usar en el chat</button>
        {documento.conversacion && onIrA && puedeIrA?.(documento.conversacion) && (
          <button type="button" className="boton secundario" onClick={() => onIrA(documento.conversacion!)}>Ir a la conversación</button>
        )}
        {documento.propio && !detalle?.vinculos.length && <button type="button" className="boton secundario peligro" onClick={() => setPreguntarBorrar(true)}>Borrar</button>}
      </div>
      {preguntarBorrar && (
        <div className="hoja-acciones" role="alertdialog" aria-label="Borrar documento">
          <div className="grupo">
            <p className="suave">Se borra del catálogo de la finca para todos. No se puede deshacer.</p>
            <button type="button" className="accion-peligro" onClick={() => { setPreguntarBorrar(false); void borrar(); }}>Borrar {documento.nombre}</button>
          </div>
          <button type="button" className="accion-cancelar" onClick={() => setPreguntarBorrar(false)}>Cancelar</button>
        </div>
      )}
      {lista && (
        <div className="lista-miembros" role="dialog" aria-label="Mandar a">
          {lista.length === 0 && <p className="suave">No hay otros miembros en la finca.</p>}
          {lista.map((m) => (
            <button key={m.usuarioId} type="button" className="fila-finca" onClick={() => void mandarA(m)}>
              {m.email} <span className="suave">· {PUESTO[m.rol] ?? m.rol}</span>
            </button>
          ))}
          <button type="button" className="enlace" onClick={() => setLista(null)}>Cancelar</button>
        </div>
      )}
    </section>
  );
}
