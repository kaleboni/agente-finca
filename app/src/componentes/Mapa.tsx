import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ErrorSesion } from '../api.js';
import { colorDe, enEscala, fechaDia, lineasVerde, NIVELES, textoNdvi, type Poligono, type ZonaMapa } from '../mapa/colores.js';
import { crearLienzo, type Lienzo } from '../mapa/lienzo.js';
import { salir, tokenVigente } from '../sesion.js';
import { HojaAcciones } from './Hoja.js';
import { Icono } from './Iconos.js';
import { Esqueleto } from './Piezas.js';

interface DatosMapa {
  zonas: ZonaMapa[];
  centro: [number, number] | null;
  puedeDibujar: boolean;
  llaveEsri: string | null;
  epoca: { epoca: 'seca' | 'lluviosa'; momento: string; texto: string };
}

type Fondo = { estado: 'cargando' } | { estado: 'listo'; texto: string } | { estado: 'falta' | 'error'; texto: string };
type Modo = 'ver' | 'dibujando' | 'dibujado' | 'corrigiendo' | 'borrar';

const numero = new Intl.NumberFormat('es-CR', { maximumFractionDigits: 2 });

/** La foto de Sentinel-2 que arma el MCP; con la ubicación del teléfono, va en el cuerpo (no en la dirección). */
async function bajarFondo(empresaId: string, punto: [number, number] | null) {
  const token = await tokenVigente();
  const r = await fetch('/api/mapa/fondo', {
    method: punto ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'X-Empresa': empresaId, ...(punto ? { 'Content-Type': 'application/json' } : {}) },
    body: punto ? JSON.stringify({ lon: punto[0], lat: punto[1] }) : undefined,
  });
  if (r.status === 401) {
    salir();
    throw new ErrorSesion('Su sesión venció. Vuelva a entrar.');
  }
  if (!r.ok) {
    const cuerpo = (await r.json().catch(() => null)) as { error?: string } | null;
    throw Object.assign(new Error(cuerpo?.error ?? 'No pude bajar la foto del satélite.'), { estado: r.status });
  }
  return { blob: await r.blob(), caja: JSON.parse(r.headers.get('X-Caja') ?? '[]') as [number, number, number, number], fecha: r.headers.get('X-Fecha') ?? '' };
}

/** La escala del verde, de pelado a muy verde. Con un potrero elegido dice dónde está hoy y, con la rayita, dónde anda siempre. */
function Escala({ ndvi, promedio, nivel }: { ndvi?: number; promedio?: number | null; nivel?: string | null }) {
  return (
    <div className="escala">
      <div className="escala-barra" aria-hidden="true">
        {ndvi !== undefined && promedio != null && <u style={{ left: `${enEscala(promedio)}%` }} />}
        {ndvi !== undefined && <i style={{ left: `${enEscala(ndvi)}%`, background: NIVELES.find((n) => n.nivel === nivel)?.color }} />}
      </div>
      <ul aria-label="Qué quiere decir cada color">
        {[...NIVELES].reverse().map((n) => <li key={n.nivel} aria-current={n.nivel === nivel ? 'true' : undefined}><b style={{ background: n.color }} aria-hidden="true" />{n.nivel}</li>)}
      </ul>
    </div>
  );
}

/** El mapa de potreros: cada zona dibujada pintada por su verde (NDVI del satélite); el dueño y el administrador dibujan. */
export default function Mapa({ empresaId, onCerrar, onPreguntar }: { empresaId: string; onCerrar(): void; onPreguntar(texto: string): void }) {
  const div = useRef<HTMLDivElement>(null);
  const lienzo = useRef<Lienzo | null>(null);
  const [datos, setDatos] = useState<DatosMapa | null>(null);
  const [error, setError] = useState('');
  const [fondo, setFondo] = useState<Fondo>({ estado: 'cargando' });
  const [sel, setSel] = useState<string | null>(null);
  const [modo, setModo] = useState<Modo>('ver');
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState<{ texto: string; error: boolean } | null>(null);
  const [ubicando, setUbicando] = useState(false);
  const [opciones, setOpciones] = useState(false);
  const centrado = useRef(false);
  const urlFondo = useRef<string | null>(null);
  // Lo que el lienzo (creado una vez) necesita leer al momento: si se está editando, y si la pantalla sigue abierta.
  const modoActual = useRef<Modo>('ver');
  modoActual.current = modo;
  const abierto = useRef(true);

  /** Elegir otra zona: no mientras se dibuja o corrige (el dibujo en curso es de la zona elegida). */
  const elegir = useCallback((id: string) => {
    const m = modoActual.current;
    if (m === 'dibujando' || m === 'dibujado' || m === 'corrigiendo') return;
    setSel(id);
    setModo('ver');
    setMensaje(null);
  }, []);

  const cargar = useCallback(async () => {
    try {
      setDatos(await api<DatosMapa>('/mapa', { token: await tokenVigente(), empresaId }));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [empresaId]);

  useEffect(() => {
    if (!div.current) return;
    abierto.current = true;
    lienzo.current = crearLienzo(div.current, { alTocar: elegir });
    void cargar();
    return () => {
      abierto.current = false;
      lienzo.current?.destruir();
      lienzo.current = null;
      if (urlFondo.current) URL.revokeObjectURL(urlFondo.current);
    };
  }, [cargar, elegir]);

  const ponerFoto = useCallback(async (punto: [number, number] | null) => {
    setFondo({ estado: 'cargando' });
    try {
      const f = await bajarFondo(empresaId, punto);
      // Si cerraron el mapa mientras bajaba, la foto no se usa (y no queda un objeto en memoria sin liberar).
      if (!abierto.current) return;
      if (urlFondo.current) URL.revokeObjectURL(urlFondo.current);
      urlFondo.current = URL.createObjectURL(f.blob);
      lienzo.current?.fondoImagen(urlFondo.current, f.caja);
      setFondo({ estado: 'listo', texto: `Foto del satélite Sentinel-2 del ${f.fecha.split('-').reverse().join('/')} (cuadros de 10 m).` });
    } catch (e) {
      if (!abierto.current) return;
      setFondo({ estado: (e as { estado?: number }).estado === 404 ? 'falta' : 'error', texto: (e as Error).message });
    }
  }, [empresaId]);

  // Al llegar los datos: el fondo (Esri con llave, si no la foto de Sentinel-2) y el centro, una sola vez.
  const hayDatos = datos !== null;
  useEffect(() => {
    if (!datos || centrado.current) return;
    centrado.current = true;
    lienzo.current?.pintar(datos.zonas, sel);
    lienzo.current?.centrar(datos.centro);
    if (datos.llaveEsri) {
      lienzo.current?.fondoEsri(datos.llaveEsri);
      setFondo({ estado: 'listo', texto: 'Imagen satelital de Esri.' });
    } else void ponerFoto(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hayDatos]);

  useEffect(() => {
    if (datos && modo !== 'corrigiendo') lienzo.current?.pintar(datos.zonas, sel);
  }, [datos, sel, modo]);

  const zona = datos?.zonas.find((z) => z.id === sel) ?? null;

  function ubicarme() {
    if (!navigator.geolocation) {
      setMensaje({ texto: 'Este teléfono no da la ubicación.', error: true });
      return;
    }
    setUbicando(true);
    navigator.geolocation.getCurrentPosition((p) => {
      setUbicando(false);
      const punto: [number, number] = [p.coords.longitude, p.coords.latitude];
      lienzo.current?.marcarUbicacion(punto);
      if (!datos?.llaveEsri && fondo.estado !== 'listo') void ponerFoto(punto);
    }, () => {
      setUbicando(false);
      setMensaje({ texto: 'No pude saber dónde está: revise que la app tenga permiso de ubicación.', error: true });
    }, { enableHighAccuracy: true, timeout: 15_000 });
  }

  async function guardar(geometria: Poligono | null) {
    if (!zona) return;
    setGuardando(true);
    setMensaje(null);
    try {
      const r = await api<{ areaHa: number | null; verdeBorrado?: boolean }>(`/zonas/${encodeURIComponent(zona.id)}/geometria`, {
        token: await tokenVigente(), empresaId, method: 'PUT', body: { geometria },
      });
      lienzo.current?.cancelar();
      setModo('ver');
      const relectura = r.verdeBorrado ? ' Su verde se vuelve a leer con el dibujo nuevo el próximo lunes o jueves.' : '';
      setMensaje({
        texto: geometria ? `Guardado: ${zona.nombre}, ${numero.format(r.areaHa ?? 0)} ha.${relectura}` : `Se borró el dibujo de ${zona.nombre}.`,
        error: false,
      });
      await cargar();
    } catch (e) {
      setMensaje({ texto: (e as Error).message, error: true });
    } finally {
      setGuardando(false);
    }
  }

  function empezar(m: 'dibujando' | 'corrigiendo') {
    if (!zona) return;
    setMensaje(null);
    setModo(m);
    if (m === 'dibujando') lienzo.current?.dibujar(() => setModo('dibujado'));
    else lienzo.current?.corregir(zona.id);
  }

  function cancelar() {
    lienzo.current?.cancelar();
    setModo('ver');
    setMensaje(null);
  }

  const editando = modo === 'dibujando' || modo === 'dibujado' || modo === 'corrigiendo';
  const dibujadas = datos?.zonas.filter((z) => z.geometria) ?? [];
  const sinDibujo = datos?.zonas.filter((z) => !z.geometria && z.tipo === 'potrero') ?? [];

  return (
    <section className={editando ? 'mapa editando' : 'mapa'} aria-label="Mapa de potreros">
      <header className="mapa-cabeza">
        <h2 className="vidrio">Mapa de potreros</h2>
        <button type="button" className="boton-icono vidrio" aria-label="Cerrar el mapa" onClick={onCerrar}><Icono nombre="cerrar" tam={24} /></button>
      </header>
      <div className="mapa-cuerpo">
        <div ref={div} className="mapa-lienzo" data-testid="lienzo" />
        <button type="button" className="boton-icono vidrio mapa-ubicarme" aria-label={ubicando ? 'Buscando su ubicación' : 'Mi ubicación'} onClick={ubicarme} disabled={ubicando}>
          {ubicando ? <span className="girando" aria-hidden="true" /> : <Icono nombre="ubicacion" tam={24} />}
        </button>
        {fondo.estado === 'cargando' && hayDatos && <p className="mapa-estado" role="status">Bajando la foto del satélite…</p>}
        {/* Al dibujar o corregir se quita lo que ya se leyó: tapaba las esquinas de arriba, que hay que arrastrar. */}
        {(fondo.estado === 'error' || (fondo.estado === 'falta' && !editando)) && <p className="mapa-estado aviso" role="status">{fondo.texto}</p>}
      </div>

      <div className="mapa-panel">
        {error && <p role="alert" className="aviso-chat error">{error}</p>}
        {!datos && !error && <Esqueleto texto="Abriendo el mapa…" />}
        {datos && (
          <>
            {zona ? (
              <article className="mapa-zona" aria-label={zona.nombre}>
                <div className="mapa-zona-cabeza">
                  <div>
                    <h3>{zona.nombre}</h3>
                    <p className="suave">{[zona.areaHa !== null && `${numero.format(zona.areaHa)} ha`, zona.verde?.ultima && `foto del ${fechaDia(zona.verde.ultima.fecha)}`].filter(Boolean).join(' · ')}</p>
                  </div>
                  {zona.geometria && zona.verde?.ultima && <p className="mapa-ndvi"><strong>{textoNdvi(zona.verde.ultima.ndvi)}</strong>{' '}<small>{zona.nivel}</small></p>}
                  {!editando && <button type="button" className="boton-icono" aria-label="Quitar selección" onClick={() => { cancelar(); setSel(null); }}><Icono nombre="cerrar" tam={20} /></button>}
                </div>
                {!editando && zona.geometria && zona.verde?.ultima && <Escala ndvi={zona.verde.ultima.ndvi} promedio={zona.verde.promedio} nivel={zona.nivel} />}
                {/* El verde y su fecha ya están arriba en grande: aquí va solo lo que falta decir. */}
                {!editando && lineasVerde(zona).slice(zona.geometria && zona.verde?.ultima ? 1 : 0).map((l) => <p key={l}>{l}</p>)}
                {modo === 'dibujando' && <p className="mapa-instruccion">Toque cada esquina del potrero en el mapa. Para cerrarlo, toque la primera esquina.</p>}
                {modo === 'dibujado' && <p className="mapa-instruccion">Si hace falta, arrastre las esquinas. Después toque «Guardar dibujo».</p>}
                {modo === 'corrigiendo' && <p className="mapa-instruccion">Arrastre las esquinas a su lugar y toque «Guardar cambios».</p>}
                {mensaje && <p role={mensaje.error ? 'alert' : 'status'} className={mensaje.error ? 'aviso-chat error' : 'aviso-guardado'}>{mensaje.texto}</p>}
                <div className="mapa-acciones">
                  {!editando && datos.puedeDibujar && !zona.geometria && <button type="button" className="boton" onClick={() => empezar('dibujando')}>Dibujar {zona.nombre}</button>}
                  {!editando && (
                    <button type="button" className={datos.puedeDibujar && !zona.geometria ? 'boton secundario con-dibujo' : 'boton con-dibujo'} onClick={() => onPreguntar(`¿Cómo está el pasto de ${zona.nombre}? ¿Ya está listo para entrar?`)}>
                      <Icono nombre="charla" tam={20} />Preguntar al agente
                    </button>
                  )}
                  {/* Corregir o borrar el dibujo pasa una vez al año: va detrás de un botón y no al lado de lo de todos los días. */}
                  {!editando && datos.puedeDibujar && zona.geometria && <button type="button" className="boton secundario mapa-mas" aria-label="Corregir o borrar el dibujo" onClick={() => setOpciones(true)}><Icono nombre="mas" tam={24} /></button>}
                  {editando && <button type="button" className="boton secundario" disabled={guardando} onClick={cancelar}>Cancelar</button>}
                  {modo === 'dibujado' && <button type="button" className="boton" disabled={guardando} onClick={() => void guardar(lienzo.current?.dibujoActual() ?? null)}>{guardando ? 'Guardando…' : 'Guardar dibujo'}</button>}
                  {modo === 'corrigiendo' && <button type="button" className="boton" disabled={guardando} onClick={() => void guardar(lienzo.current?.dibujoActual() ?? null)}>{guardando ? 'Guardando…' : 'Guardar cambios'}</button>}
                </div>
              </article>
            ) : (
              <>
                <p className="suave">
                  {dibujadas.length ? 'Toque un potrero en el mapa o en la lista para ver su verde.'
                    : datos.puedeDibujar ? 'Todavía no hay potreros dibujados. Elija uno de la lista y dibújelo tocando sus esquinas en el mapa.'
                      : 'Todavía no hay potreros dibujados: el dueño o el administrador los dibuja.'}
                </p>
                {dibujadas.length > 0 && <Escala />}
              </>
            )}
            {mensaje && !zona && <p role={mensaje.error ? 'alert' : 'status'} className={mensaje.error ? 'aviso-chat error' : 'aviso-guardado'}>{mensaje.texto}</p>}

            {!editando && (
              <>
                <ul className="mapa-lista" aria-label="Zonas">
                  {[...dibujadas, ...sinDibujo].map((z) => (
                    <li key={z.id}>
                      <button type="button" className="mapa-fila" aria-current={z.id === sel ? 'true' : undefined} onClick={() => elegir(z.id)}>
                        <i className={colorDe(z) ? 'mapa-color' : 'mapa-color vacio-color'} style={{ background: colorDe(z) ?? undefined }} aria-hidden="true" />
                        <span>{z.nombre}</span>
                        <span className="suave">{!z.geometria ? 'sin dibujar' : z.verde?.ultima ? `${textoNdvi(z.verde.ultima.ndvi)} ${z.nivel}` : z.verde?.ultimaImagen ? 'sin dato (nubes)' : 'sin foto todavía'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <details className="mapa-epoca">
                  <summary>Época: {datos.epoca.momento}</summary>
                  <p>{datos.epoca.texto}</p>
                </details>
                {fondo.estado === 'listo' && <p className="suave mapa-fuente">{fondo.texto}</p>}
              </>
            )}
          </>
        )}
      </div>
      {opciones && zona && (
        <HojaAcciones etiqueta={`El dibujo de ${zona.nombre}`} onCancelar={() => setOpciones(false)}>
          <button type="button" className="accion-hoja" onClick={() => { setOpciones(false); empezar('corrigiendo'); }}>Corregir dibujo</button>
          <button type="button" className="accion-peligro" onClick={() => { setOpciones(false); setModo('borrar'); }}>Borrar dibujo</button>
        </HojaAcciones>
      )}
      {modo === 'borrar' && zona && (
        <HojaAcciones alerta etiqueta="Borrar dibujo" onCancelar={() => setModo('ver')}>
          <p className="suave">¿Borrar el dibujo de {zona.nombre}? También se borra su verde del satélite.</p>
          <button type="button" className="accion-peligro" disabled={guardando} onClick={() => { setModo('ver'); void guardar(null); }}>Sí, borrar el dibujo</button>
        </HojaAcciones>
      )}
    </section>
  );
}
