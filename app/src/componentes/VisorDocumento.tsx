import { useEffect, useState } from 'react';
import { bajarArchivo, borrarDocumento, detalleDocumento, enviarDocumento, miembros, type DetalleDocumento, type DocumentoResumen, type ResumenHacienda } from '../documentos/api.js';
import { TIPOS, tamano } from '../documentos/nombres.js';
import { tokenVigente } from '../sesion.js';
import { PUESTO } from './ElegirFinca.js';
import { HojaAcciones } from './Hoja.js';
import { conMayuscula, diaCorto } from '../fechas.js';
import { Icono, type NombreIcono } from './Iconos.js';
import { Pastilla } from './Piezas.js';

const colones = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const dinero = (monto: number, moneda: string | null) => (!moneda || moneda === 'CRC' ? colones.format(monto)
  : new Intl.NumberFormat('es-CR', { style: 'currency', currency: moneda, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(monto));

/** La factura electrónica como un recibo: de quién, cuánto, qué respondió Hacienda, si ya se registró y las líneas. */
function FacturaHacienda({ h }: { h: ResumenHacienda }) {
  return (
    <div className="factura-xml">
      {h.emisor && <p className="factura-de">{h.emisor}</p>}
      {h.total !== null && <p className="factura-total" aria-label={`Total: ${dinero(h.total, h.moneda)}`}>{dinero(h.total, h.moneda)}</p>}
      {h.moneda && h.moneda !== 'CRC' && h.totalCrc !== null && <p className="suave">{`Son ${colones.format(h.totalCrc)}`}</p>}
      <div className="pastillas">
        {h.estadoHacienda && <Pastilla tono={h.estadoHacienda === 'aceptado' ? 'verde' : 'rojo'} icono={h.estadoHacienda === 'aceptado' ? 'listo' : 'alerta'}>{h.estadoHacienda === 'aceptado' ? 'Aceptada por Hacienda' : 'Rechazada por Hacienda'}</Pastilla>}
        <Pastilla tono={h.registrada ? 'verde' : 'dorado'} icono={h.registrada ? 'listo' : undefined}>{h.registrada ? 'Registrada' : 'Sin registrar'}</Pastilla>
      </div>
      {h.detalleHacienda && <p className={h.estadoHacienda === 'rechazado' ? 'error' : 'suave'}>{h.detalleHacienda}</p>}
      {h.lineas.length > 0 && (
        <div className="lineas">
          {h.lineas.map((l) => (
            <div key={l.numero} className="linea"><span className="linea-texto"><strong>{l.descripcion}</strong><small>{l.cantidad.toLocaleString('es-CR')} {l.unidad}</small></span><span className="linea-monto">{dinero(l.total, h.moneda)}</span></div>
          ))}
        </div>
      )}
      <p className="suave factura-pie">{h.registrada ? `Registrada el ${h.registrada.el} (${h.registrada.como}).` : h.clase === 'comprobante' ? 'Todavía no está registrada: úsela en el chat y pídale al agente que la registre.' : 'La factura de esta respuesta todavía no está registrada.'}<span>N.º {h.consecutivo}</span></p>
    </div>
  );
}

/** Lo que se hace con el archivo: el dibujo en su círculo y la palabra debajo. */
function Herramienta({ icono, nombre, etiqueta, ...b }: { icono: NombreIcono; nombre: string; etiqueta?: string; disabled?: boolean; onClick(): void }) {
  return <button type="button" className="herramienta" aria-label={etiqueta} {...b}><span><Icono nombre={icono} tam={24} /></span>{nombre}</button>;
}

const TIPOS_PEQ: Record<string, string> = { compras: 'Compra', gastos: 'Gasto', insumo_compras: 'Compra de insumo', ventas_lotes: 'Venta' };

/** Ver un documento y lo que se puede hacer con él: bajar, compartir, mandar a alguien, usarlo en el chat, ir a la conversación, borrar. */
export function VisorDocumento({ empresaId, documento, onVolver, onBorrado, onUsarEnChat, puedeIrA, onIrA }: {
  empresaId: string; documento: DocumentoResumen; onVolver(): void; onBorrado(): void; onUsarEnChat(d: { id: string; nombre: string; xml?: boolean }): void;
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
  const esXml = documento.mime === 'application/xml';

  return (
    <section className="catalogo visor" aria-label={documento.nombre}>
      <header className="cabeza-volver">
        <button type="button" className="boton-icono vidrio" aria-label="Volver a Documentos" onClick={onVolver}><Icono nombre="atras" tam={24} /></button>
        <h2>{detalle?.hacienda ? detalle.hacienda.tipo : (TIPOS[documento.tipo] ?? conMayuscula(documento.tipo))}<small>{diaCorto(detalle?.hacienda?.fecha ?? documento.creadoEn)}</small></h2>
      </header>
      <div className="vista">
        {!archivo && !error && <p className="suave" role="status">Abriendo…</p>}
        {archivo && esImagen && <img src={archivo.url} alt={documento.nombre} />}
        {archivo && esPdf && <iframe src={archivo.url} title={documento.nombre} />}
        {esXml && detalle?.hacienda && <FacturaHacienda h={detalle.hacienda} />}
        {archivo && !esImagen && !esPdf && !(esXml && detalle?.hacienda) && <p className="suave">Este archivo se abre al descargarlo.</p>}
      </div>
      <p className="suave nombre-visor">{documento.nombre} · {tamano(documento.tamano)}</p>
      {detalle?.vinculos.length ? (
        <div className="vinculos">
          <p className="suave">Vinculado a:</p>
          <ul>{detalle.vinculos.map((v) => <li key={v.id}>{v.texto} <span className="suave">({TIPOS_PEQ[v.tabla] ?? v.tabla})</span></li>)}</ul>
        </div>
      ) : null}
      {aviso && <p className="aviso-guardado" role="status">{aviso}</p>}
      {error && <p role="alert" className="aviso-chat error">{error}</p>}
      <button type="button" className="boton con-dibujo" onClick={() => onUsarEnChat({ id: documento.id, nombre: documento.nombre, ...(esXml ? { xml: true } : {}) })}><Icono nombre="charla" />Usar en el chat</button>
      <div className="herramientas">
        <Herramienta icono="descargar" nombre="Descargar" onClick={descargar} disabled={!archivo} />
        <Herramienta icono="compartir" nombre="Compartir" onClick={() => void compartir()} disabled={!archivo} />
        <Herramienta icono="enviar" nombre="Mandar a…" onClick={() => void abrirLista()} />
        {documento.conversacion && onIrA && puedeIrA?.(documento.conversacion) && (
          <Herramienta icono="charla" nombre="Dónde se habló" etiqueta="Ir a la conversación" onClick={() => onIrA(documento.conversacion!)} />
        )}
      </div>
      {/* Borrar va solo y de último: lejos de lo que se toca todos los días. */}
      {documento.propio && !detalle?.vinculos.length && (
        <div className="de-ultimo"><button type="button" className="boton texto peligro con-dibujo" onClick={() => setPreguntarBorrar(true)}><Icono nombre="basurero" />Borrar documento</button></div>
      )}
      {preguntarBorrar && (
        <HojaAcciones alerta etiqueta="Borrar documento" onCancelar={() => setPreguntarBorrar(false)}>
          <p className="suave">Se borra del catálogo de la finca para todos. No se puede deshacer.</p>
          <button type="button" className="accion-peligro" onClick={() => { setPreguntarBorrar(false); void borrar(); }}>Borrar {documento.nombre}</button>
        </HojaAcciones>
      )}
      {lista && (
        <HojaAcciones etiqueta="Mandar a" onCancelar={() => setLista(null)}>
          {lista.length === 0 && <p className="suave">No hay otros miembros en la finca.</p>}
          {lista.map((m) => (
            <button key={m.usuarioId} type="button" className="fila-finca" onClick={() => void mandarA(m)}>
              {m.email} <span className="suave">· {PUESTO[m.rol] ?? m.rol}</span>
            </button>
          ))}
        </HojaAcciones>
      )}
    </section>
  );
}
