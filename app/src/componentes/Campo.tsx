import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { armar, formularioDe, formularioVacio, normalizar, productoVacio, UNIDADES, type Formulario, type ProductoForm, type Unidad } from '../campo/armar.js';
import { bajarDatosCampo, type DatosCampo } from '../campo/datos.js';
import { reducirImagen } from '../documentos/reducir.js';
import { conMayuscula, diaLargo, fechaLegible, horaCR } from '../fechas.js';
import { esPesa, guardarCorregido, type AvisoCampo, type Cola, type FotoPendiente, type Pendiente, type RegistroPendiente, type TipoRegistro } from '../manga/cola.js';
import { conGenero, NOMBRE_TIPO, textoRegistroMandado } from '../manga/enviar.js';
import { Icono, type NombreIcono } from './Iconos.js';
import { aplicacionesDe, AvisoRetiro, Linea, LineasTratamiento, Pastilla, tituloTratamiento } from './Piezas.js';

const TIPOS: { tipo: TipoRegistro; icono: NombreIcono; ayuda: string }[] = [
  { tipo: 'tratamiento', icono: 'jeringa', ayuda: 'Vitaminas, desparasitante, vacuna' },
  { tipo: 'movimiento', icono: 'mover', ayuda: 'Pasar animales a otra zona' },
  { tipo: 'muerte', icono: 'baja', ayuda: 'Un animal que murió' },
  { tipo: 'nota', icono: 'nota', ayuda: 'Algo que hay que recordar' },
];

const nuevaClave = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Fecha (AAAA-MM-DD) y hora (HH:MM) de ese momento en Costa Rica. */
export function ahoraCR(d: Date): { fecha: string; hora: string } {
  const fecha = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(d);
  const hora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Costa_Rica', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return { fecha, hora };
}

const iconoDe = (p: Pendiente): NombreIcono => (esPesa(p) ? 'balanza' : TIPOS.find((t) => t.tipo === p.tipo)!.icono);

/** Un renglón de un grupo del formulario: a la izquierda qué es, a la derecha lo que se llena; si el nombre es largo, va arriba (`entero`). Se toca entero. */
function Campito({ nombre, entero = false, children }: { nombre: string; entero?: boolean; children: ReactNode }) {
  return <label className={entero ? 'campito entero' : 'campito'}><span>{nombre}</span>{children}</label>;
}

/** Cómo se llama en la tarjeta lo que se va a guardar, y sus datos uno por renglón. */
function tarjetaDe(tipo: TipoRegistro, datos: Record<string, unknown>): { titulo: string; lineas: [string, string][] } {
  const d = datos as { aretes?: string[]; arete?: string; zona?: string; lugar?: string; motivo?: string; obs?: string; texto?: string; tema?: string };
  const con = (l: [string, string | undefined][]) => l.filter((x): x is [string, string] => Boolean(x[1]));
  if (tipo === 'movimiento') return { titulo: `Movimiento a ${d.zona}`, lineas: con([[d.aretes?.length === 1 ? 'Arete' : 'Aretes', d.aretes?.join(', ')]]) };
  if (tipo === 'muerte') return { titulo: `Muerte de ${d.arete}`, lineas: con([['Motivo', d.motivo], ['Lugar', d.lugar], ['Observaciones', d.obs]]) };
  return { titulo: 'Nota', lineas: con([['Tema', d.tema], ['Arete', d.arete], ['Zona', d.zona]]) };
}

type Paso = { paso: 'elegir' } | { paso: 'formulario'; tipo: TipoRegistro } | { paso: 'confirmar'; tipo: TipoRegistro };

/** En qué va un registro: por mandar, ya en la finca, o la finca no lo aceptó. */
export type EstadoRegistro = 'espera' | 'enviado' | 'rechazado';

/**
 * Anotar en el campo, con o sin señal: tratamientos, movimientos, muertes y notas con formularios simples, sin IA.
 * Antes de guardar se muestra lo que se va a mandar (esa es la confirmación de la persona). Se guarda en la cola del
 * teléfono, la misma de la manga, y la manda el chat en orden cuando hay señal.
 */
export function Campo({ usuarioId, empresaId, cola, editar, ahora = () => new Date(), reducir = reducirImagen, estadoDe = () => 'espera', onCerrar, onGuardado }: {
  usuarioId: string; empresaId: string; cola: Cola;
  /** Un registro que la finca rechazó: se abre para corregirlo y se manda con la misma clave. */
  editar?: RegistroPendiente;
  ahora?: () => Date;
  reducir?: (f: File) => Promise<FotoPendiente>;
  /** El estado de lo que se acaba de anotar: mientras esta pantalla sigue abierta, el chat lo puede haber mandado. */
  estadoDe?: (clave: string) => EstadoRegistro;
  onCerrar(): void;
  onGuardado(aviso: AvisoCampo): void;
}) {
  const [datos, setDatos] = useState<DatosCampo | null>(null);
  const [sinSenal, setSinSenal] = useState(false);
  const [error, setError] = useState('');
  const [paso, setPaso] = useState<Paso>(editar ? { paso: 'formulario', tipo: editar.tipo } : { paso: 'elegir' });
  const [f, setF] = useState<Formulario>(() => {
    if (editar) return formularioDe(editar.tipo, editar.datos, editar.ocurridoEn);
    const { fecha, hora } = ahoraCR(ahora());
    return formularioVacio(fecha, hora);
  });
  const [fotos, setFotos] = useState<FotoPendiente[]>(editar?.fotos ?? []);
  const [guardado, setGuardado] = useState<{ registro: RegistroPendiente; texto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [porMandar, setPorMandar] = useState<Pendiente[]>([]);

  useEffect(() => {
    let vivo = true;
    void bajarDatosCampo({ usuarioId, empresaId }).then((r) => {
      if (!vivo) return;
      setDatos(r.datos);
      setSinSenal(r.sinSenal);
      if (r.error) setError(r.error);
    });
    return () => { vivo = false; };
  }, [usuarioId, empresaId]);

  const tipo = paso.paso === 'elegir' ? null : paso.tipo;
  const armado = useMemo(() => (tipo ? armar(tipo, f, datos, ahora()) : null), [tipo, f, datos, ahora]);
  const poner = <K extends keyof Formulario>(k: K, v: Formulario[K]) => setF((x) => ({ ...x, [k]: v }));
  const ponerProducto = (i: number, cambio: Partial<ProductoForm>) => setF((x) => ({ ...x, productos: x.productos.map((p, j) => (j === i ? { ...p, ...cambio } : p)) }));
  const catalogo = useMemo(() => new Map((datos?.medicamentos ?? []).map((m) => [normalizar(m.nombre), m.retiroDias])), [datos]);

  function empezar(t: TipoRegistro) {
    const { fecha, hora } = ahoraCR(ahora());
    setF(formularioVacio(fecha, hora));
    setFotos([]);
    setGuardado(null);
    setPaso({ paso: 'formulario', tipo: t });
  }

  async function agregarFotos(archivos: FileList | null) {
    if (!archivos?.length) return;
    setError('');
    try {
      const nuevas: FotoPendiente[] = [];
      for (const a of Array.from(archivos)) nuevas.push(await reducir(a));
      setFotos((x) => [...x, ...nuevas]);
    } catch (e) {
      setError((e as Error).message || 'No se pudo usar esa foto.');
    }
  }

  async function guardar() {
    if (!tipo || !armado?.datos || guardando) return;
    setGuardando(true);
    try {
      const registro: RegistroPendiente = {
        clave: editar?.clave ?? nuevaClave(), usuarioId, empresaId, creada: editar?.creada ?? new Date().toISOString(),
        tipo, ocurridoEn: armado.ocurridoEn, datos: armado.datos, resumen: armado.resumen,
        ...(fotos.length ? { fotos } : {}), ...(editar?.fotosSubidas ? { fotosSubidas: editar.fotosSubidas } : {}),
      };
      if (editar) await guardarCorregido(cola, registro);
      else await cola.guardar(registro);
      const texto = `${NOMBRE_TIPO[tipo]} ${conGenero(tipo, 'guardado')} en el teléfono: ${armado.resumen[0].replace(/\.?$/, '.')} Se manda a la finca en cuanto haya señal.`;
      onGuardado({ icono: 'libreta', texto, espera: registro.clave });
      if (editar) return onCerrar();
      setGuardado({ registro, texto });
      setPaso({ paso: 'elegir' });
    } catch (e) {
      setError(`No se pudo guardar en el teléfono: ${(e as Error).message}`);
    } finally {
      setGuardando(false);
    }
  }

  const estado = guardado && estadoDe(guardado.registro.clave);
  // Lo que sigue en el teléfono: se vuelve a leer al guardar y cuando el chat manda lo que había.
  useEffect(() => {
    let vivo = true;
    void cola.pendientes().then((ps) => { if (vivo) setPorMandar(ps.filter((p) => p.usuarioId === usuarioId && p.empresaId === empresaId && !p.error)); }).catch(() => undefined);
    return () => { vivo = false; };
  }, [cola, usuarioId, empresaId, guardado, estado]);
  const zonas = datos?.zonas ?? [];
  const campoZona = (etiqueta: string, opcional = false) => (
    <Campito nombre={etiqueta}>
      {zonas.length ? (
        <select aria-label={etiqueta} value={f.zona} onChange={(e) => poner('zona', e.target.value)}>
          <option value="">{opcional ? 'Ninguna' : 'Elija la zona'}</option>
          {zonas.map((z) => <option key={z.id} value={z.nombre}>{z.nombre}</option>)}
        </select>
      ) : <input aria-label={etiqueta} value={f.zona} onChange={(e) => poner('zona', e.target.value)} />}
    </Campito>
  );
  const campoTexto = (nombre: string, k: 'aretes' | 'arete' | 'motivo' | 'lugar' | 'obs' | 'tema', pista = '', arete = false) => (
    <Campito nombre={nombre}>
      <input aria-label={nombre} value={f[k]} placeholder={pista} onChange={(e) => poner(k, e.target.value)} autoComplete="off"
        {...(arete ? { list: 'aretes-campo', autoCapitalize: 'characters' } : {})} />
    </Campito>
  );
  const listaAretes = datos?.animales.length
    ? <datalist id="aretes-campo">{datos.animales.map((a) => <option key={a.arete} value={a.arete}>{a.tipo}</option>)}</datalist>
    : null;
  const retiroDe = (nombre: string) => catalogo.get(normalizar(nombre));

  if (paso.paso === 'elegir') {
    return (
      <div className="capa-catalogo" role="dialog" aria-label="Anotar en el campo">
        <div className="catalogo campo">
          <div className="catalogo-cabeza">
            <h2>Anotar</h2>
            {sinSenal && <Pastilla tono="dorado" icono="sinsenal">Sin señal</Pastilla>}
          </div>
          <p className="suave catalogo-sub">{sinSenal ? 'Anote tranquilo: queda en el teléfono y se manda solo.' : '¿Qué pasó en el campo?'}</p>
          {sinSenal && !datos && <p className="aviso-senal">Este teléfono no tiene la lista de zonas, aretes y medicamentos: ábralo una vez con señal. Igual se puede anotar escribiendo los nombres.</p>}
          {error && <p role="alert" className="aviso-chat error">{error}</p>}
          {guardado && (estado === 'espera' ? <p className="aviso-senal" role="status">{guardado.texto}</p>
            : estado === 'enviado' ? <p className="aviso-guardado" role="status">{textoRegistroMandado(guardado.registro)}</p>
              : <p className="aviso-chat" role="alert">{`La finca no aceptó lo que anotó: ${NOMBRE_TIPO[guardado.registro.tipo].toLowerCase()}. Toque «Agente» abajo: ahí está el motivo y cómo corregirlo.`}</p>)}
          <ul className="fichas-campo">
            {TIPOS.map((t) => (
              <li key={t.tipo}><button type="button" className="ficha-campo" onClick={() => empezar(t.tipo)}>
                <span className={t.tipo === 'muerte' ? 'icono-doc gris' : t.tipo === 'nota' ? 'icono-doc dorado' : 'icono-doc'} aria-hidden="true"><Icono nombre={t.icono} tam={24} /></span>
                <span><strong>{NOMBRE_TIPO[t.tipo]}</strong>{' '}<small>{t.ayuda}</small></span>
              </button></li>
            ))}
          </ul>
          {porMandar.length > 0 && (
            <section className="seccion" aria-label="Por mandar">
              <h3>Por mandar</h3>
              <ul className="lista-docs">
                {porMandar.map((p) => (
                  <li key={p.clave} className="fila-doc">
                    <span className="icono-doc dorado" aria-hidden="true"><Icono nombre={iconoDe(p)} /></span>
                    <span className="fila-texto">
                      <span className="nombre-doc">{esPesa(p) ? `Pesa de ${p.zonaNombre}` : (p.resumen[0] ?? NOMBRE_TIPO[p.tipo]).replace(/\.$/, '')}</span>{' '}
                      <span className="suave meta-doc">{esPesa(p) ? `${conMayuscula(fechaLegible(p.fecha))} · ${p.lineas.length} ${p.lineas.length === 1 ? 'animal' : 'animales'}` : `${conMayuscula(fechaLegible(p.ocurridoEn.slice(0, 10)))}, ${horaCR(p.ocurridoEn)}`}</span>
                    </span>
                    <Pastilla tono="dorado">En espera</Pastilla>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    );
  }

  const confirmando = paso.paso === 'confirmar' && Boolean(armado?.datos);
  const volver = () => (confirmando ? setPaso({ paso: 'formulario', tipo: paso.tipo }) : editar ? onCerrar() : setPaso({ paso: 'elegir' }));
  const aplicaciones = armado?.datos && paso.tipo === 'tratamiento' ? aplicacionesDe(armado.datos.aplicaciones) : null;
  const retiro = Math.max(0, ...(aplicaciones ?? []).flatMap((a) => a.productos.map((p) => p.retiroDias ?? retiroDe(p.producto) ?? 0)));
  const tarjeta = armado?.datos && !aplicaciones ? tarjetaDe(paso.tipo, armado.datos) : null;

  // El formulario usa toda la pantalla, con «Revisar» siempre a la vista abajo.
  return (
    <div className="capa-catalogo capa-entera" role="dialog" aria-label="Anotar en el campo">
      <div className="catalogo campo">
        <header className="cabeza-volver">
          <button type="button" className="boton-icono vidrio" aria-label={editar && !confirmando ? 'Cerrar' : 'Volver'} onClick={volver}><Icono nombre={editar && !confirmando ? 'cerrar' : 'atras'} tam={24} /></button>
          <h2>{confirmando ? 'Revise antes de guardar' : NOMBRE_TIPO[paso.tipo]}</h2>
        </header>
        {sinSenal && !confirmando && <p className="aviso-senal con-icono"><Icono nombre="sinsenal" /><span>Sin señal: queda en el teléfono y se manda solo cuando vuelva.</span></p>}
        {error && <p role="alert" className="aviso-chat error">{error}</p>}
        {editar?.error && <p className="aviso-chat error">{`La finca lo rechazó: ${editar.error}`}</p>}

        {!confirmando && armado && (
          <form className="form-campo" onSubmit={(e) => { e.preventDefault(); if (!armado.falta) setPaso({ paso: 'confirmar', tipo: paso.tipo }); }}>
            {listaAretes}
            {paso.tipo === 'tratamiento' && (
              <>
                <div className="opciones-modo" role="radiogroup" aria-label="A quiénes">
                  <label><input type="radio" name="modo" checked={f.modo === 'aretes'} onChange={() => poner('modo', 'aretes')} /><span><Icono nombre="listo" />Por aretes</span></label>
                  <label><input type="radio" name="modo" checked={f.modo === 'zona'} onChange={() => poner('modo', 'zona')} /><span><Icono nombre="listo" />Toda una zona</span></label>
                </div>
                <div className="grupo-campos">{f.modo === 'aretes' ? campoTexto('Aretes', 'aretes', '5560 5561', true) : campoZona('Zona')}</div>
                {f.productos.map((p, i) => {
                  const delCatalogo = retiroDe(p.producto);
                  return (
                    <fieldset key={i} className="seccion">
                      <legend>{`Producto ${f.productos.length > 1 ? i + 1 : ''}`.trim()}</legend>
                      <div className="grupo-campos">
                        <Campito nombre="Qué se aplicó"><input aria-label={`Qué se aplicó ${i + 1}`} list="medicamentos-campo" value={p.producto} onChange={(e) => ponerProducto(i, { producto: e.target.value })} placeholder="Ivermectina" autoComplete="off" /></Campito>
                        <div className="campito">
                          <span>Cantidad</span>
                          <span className="campito-doble">
                            <input aria-label={`Cantidad ${i + 1}`} inputMode="decimal" value={p.cantidad} onChange={(e) => ponerProducto(i, { cantidad: e.target.value })} placeholder="10" />
                            <select aria-label={`Unidad ${i + 1}`} value={p.unidad} onChange={(e) => ponerProducto(i, { unidad: e.target.value as Unidad })}>
                              {UNIDADES.map((u) => <option key={u} value={u}>{u}</option>)}
                            </select>
                          </span>
                        </div>
                        {p.producto.trim() && (delCatalogo === undefined || p.retiroDias)
                          ? <Campito entero nombre="Días de retiro para carne (dice la etiqueta; 0 si no tiene)"><input aria-label={`Días de retiro ${i + 1}`} inputMode="numeric" value={p.retiroDias} onChange={(e) => ponerProducto(i, { retiroDias: e.target.value })} placeholder="35" /></Campito>
                          : delCatalogo !== undefined && (
                            <div className="campito"><span>Retiro</span>{delCatalogo > 0 ? <Pastilla tono="dorado">{`${delCatalogo} ${delCatalogo === 1 ? 'día' : 'días'}, según el catálogo`}</Pastilla> : <Pastilla tono="gris">Sin retiro, según el catálogo</Pastilla>}</div>
                          )}
                      </div>
                    </fieldset>
                  );
                })}
                <datalist id="medicamentos-campo">{(datos?.medicamentos ?? []).map((m) => <option key={m.nombre} value={m.nombre} />)}</datalist>
                <button type="button" className="siguiente" onClick={() => setF((x) => ({ ...x, productos: [...x.productos, productoVacio()] }))}>Agregar otro producto</button>
              </>
            )}
            {paso.tipo === 'movimiento' && <div className="grupo-campos">{campoTexto('Aretes', 'aretes', '5560 5561', true)}{campoZona('Pasan a')}</div>}
            {paso.tipo === 'muerte' && <div className="grupo-campos">{campoTexto('Arete', 'arete', '5560', true)}{campoTexto('Motivo', 'motivo', 'Culebra, timpanismo…')}{campoTexto('Lugar', 'lugar', 'Opcional')}</div>}
            {paso.tipo === 'nota' && (
              <div className="grupo-campos">
                <Campito entero nombre="Qué hay que recordar"><textarea aria-label="Qué hay que recordar" rows={3} value={f.texto} onChange={(e) => poner('texto', e.target.value)} /></Campito>
              </div>
            )}
            <section className="seccion" aria-label="Detalles">
              <h3>Detalles</h3>
              <div className="grupo-campos">
                {paso.tipo === 'tratamiento' && campoTexto('Motivo', 'motivo', 'Rutina, herida, cojera…')}
                {paso.tipo === 'nota' && <>{campoTexto('Tema', 'tema', 'Cercas, agua…')}{campoTexto('Arete', 'arete', 'Si es de un animal', true)}{campoZona('Zona', true)}</>}
                {/* Cada una en su renglón: juntas no cabían en un teléfono angosto con la letra grande. */}
                <Campito nombre="Fecha"><input aria-label="Fecha" type="date" value={f.fecha} onChange={(e) => poner('fecha', e.target.value)} /></Campito>
                <Campito nombre="Hora"><input aria-label="Hora" type="time" value={f.hora} onChange={(e) => poner('hora', e.target.value)} /></Campito>
                {(paso.tipo === 'tratamiento' || paso.tipo === 'muerte') && campoTexto('Observaciones', 'obs', 'Opcional')}
                <div className="campito">
                  <span>{fotos.length === 0 ? 'Fotos' : fotos.length === 1 ? '1 foto lista para subir' : `${fotos.length} fotos listas para subir`}</span>
                  {fotos.length > 0 && <button type="button" className="enlace" onClick={() => setFotos([])}>Quitar fotos</button>}
                  <label className="boton-foto"><Icono nombre="foto" />{fotos.length ? 'Otra' : 'Tomar foto'}
                    <input className="oculto" aria-label="Fotos" type="file" accept="image/*" capture="environment" multiple onChange={(e) => { void agregarFotos(e.target.files); e.target.value = ''; }} />
                  </label>
                </div>
              </div>
            </section>
            {armado.avisos.map((a) => <p key={a} className="aviso-senal">{a}</p>)}
            <div className="barra-accion">
              {armado.falta && <p className="suave" role="status">{armado.falta}</p>}
              <button type="submit" className="boton" disabled={Boolean(armado.falta)}>Revisar</button>
            </div>
          </form>
        )}

        {confirmando && armado?.datos && (
          <section className="confirmacion" aria-label="Lo que se va a guardar">
            <div className="confirmacion-cabeza">
              <div>
                <h3 className="confirmacion-titulo">{aplicaciones ? tituloTratamiento(aplicaciones) : tarjeta?.titulo}</h3>
                <p className="suave confirmacion-sub">{`${conMayuscula(fechaLegible(f.fecha))} · ${horaCR(armado.ocurridoEn)}`}</p>
              </div>
              <Pastilla tono="dorado">Sin guardar</Pastilla>
            </div>
            {paso.tipo === 'nota' && <p className="confirmacion-nota">{String(armado.datos.texto)}</p>}
            {aplicaciones && <LineasTratamiento aplicaciones={aplicaciones} retiroDe={retiroDe} />}
            {(Boolean(tarjeta?.lineas.length) || fotos.length > 0) && (
              <div className="lineas">
                {tarjeta?.lineas.map(([k, v]) => <Linea key={k} nombre={k} valor={v} />)}
                {fotos.length > 0 && <Linea nombre="Fotos" valor={String(fotos.length)} />}
              </div>
            )}
            {retiro > 0 && <AvisoRetiro dias={retiro} hasta={diaLargo(f.fecha, retiro)} />}
            {armado.avisos.map((a) => <p key={a} className="aviso-senal">{a}</p>)}
            <div className="acciones-confirmar">
              <button type="button" className="boton" disabled={guardando} onClick={() => void guardar()}>Guardar</button>
              <button type="button" className="boton texto" onClick={volver}>Corregir</button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
