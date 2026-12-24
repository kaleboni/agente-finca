import { useEffect, useMemo, useState } from 'react';
import {
  armar, formularioDe, formularioVacio, LECTURAS_COMEDERO, normalizar, productoVacio, tieneEstabulado, UNIDADES, zonasComedero,
  type ComederoForm, type Formulario, type ProductoForm, type Unidad,
} from '../campo/armar.js';
import { bajarDatosCampo, type DatosCampo } from '../campo/datos.js';
import { reducirImagen } from '../documentos/reducir.js';
import { guardarCorregido, type Cola, type FotoPendiente, type RegistroPendiente, type TipoRegistro } from '../manga/cola.js';
import { conGenero, fechaHora, NOMBRE_TIPO } from '../manga/enviar.js';

const TIPOS: { tipo: TipoRegistro; icono: string; ayuda: string }[] = [
  { tipo: 'tratamiento', icono: '💉', ayuda: 'Vitaminas, desparasitante, vacuna, baño…' },
  { tipo: 'movimiento', icono: '🔀', ayuda: 'Pasar animales a otra zona' },
  { tipo: 'muerte', icono: '✝️', ayuda: 'Un animal que murió' },
  { tipo: 'nota', icono: '📝', ayuda: 'Algo que hay que recordar' },
  { tipo: 'comedero', icono: '🥣', ayuda: 'Cómo quedó el comedero del estabulado' },
];

const nuevaClave = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Fecha (AAAA-MM-DD) y hora (HH:MM) de ese momento en Costa Rica. */
export function ahoraCR(d: Date): { fecha: string; hora: string } {
  const fecha = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(d);
  const hora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Costa_Rica', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return { fecha, hora };
}

type Paso = { paso: 'elegir' } | { paso: 'formulario'; tipo: TipoRegistro } | { paso: 'confirmar'; tipo: TipoRegistro };

/**
 * Anotar en el campo, con o sin señal: tratamientos, movimientos, muertes, notas y la lectura de comedero, con formularios simples, sin IA.
 * Antes de guardar se muestra lo que se va a mandar (esa es la confirmación de la persona). Se guarda en la cola del
 * teléfono, la misma de la manga, y la manda el chat en orden cuando hay señal.
 */
export function Campo({ usuarioId, empresaId, cola, editar, ahora = () => new Date(), reducir = reducirImagen, onCerrar, onGuardado }: {
  usuarioId: string; empresaId: string; cola: Cola;
  /** Un registro que la finca rechazó: se abre para corregirlo y se manda con la misma clave. */
  editar?: RegistroPendiente;
  ahora?: () => Date;
  reducir?: (f: File) => Promise<FotoPendiente>;
  onCerrar(): void;
  onGuardado(texto: string): void;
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
  const [guardado, setGuardado] = useState('');
  const [guardando, setGuardando] = useState(false);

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
  const ponerComedero = (zona: string, cambio: Partial<ComederoForm>) => setF((x) => ({
    ...x, comedero: { ...x.comedero, [zona]: { ...(x.comedero[zona] ?? { lectura: '', sobra: '' }), ...cambio } },
  }));
  const catalogo = useMemo(() => new Map((datos?.medicamentos ?? []).map((m) => [normalizar(m.nombre), m.retiroDias])), [datos]);

  function empezar(t: TipoRegistro) {
    const { fecha, hora } = ahoraCR(ahora());
    setF(formularioVacio(fecha, hora));
    setFotos([]);
    setGuardado('');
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
      onGuardado(texto);
      if (editar) return onCerrar();
      setGuardado(texto);
      setPaso({ paso: 'elegir' });
    } catch (e) {
      setError(`No se pudo guardar en el teléfono: ${(e as Error).message}`);
    } finally {
      setGuardando(false);
    }
  }

  const zonas = datos?.zonas ?? [];
  const campoZona = (etiqueta: string, opcional = false) => (
    <label className="campo-form">{etiqueta}
      {zonas.length ? (
        <select aria-label={etiqueta} value={f.zona} onChange={(e) => poner('zona', e.target.value)}>
          <option value="">{opcional ? 'Ninguna' : 'Elija la zona'}</option>
          {zonas.map((z) => <option key={z.id} value={z.nombre}>{z.nombre}</option>)}
        </select>
      ) : <input aria-label={etiqueta} value={f.zona} onChange={(e) => poner('zona', e.target.value)} />}
    </label>
  );
  const listaAretes = datos?.animales.length
    ? <datalist id="aretes-campo">{datos.animales.map((a) => <option key={a.arete} value={a.arete}>{a.tipo}</option>)}</datalist>
    : null;

  return (
    <div className="capa-catalogo" role="dialog" aria-label="Anotar en el campo">
      <div className="catalogo manga campo">
        <div className="catalogo-cabeza">
          <h2>{tipo ? NOMBRE_TIPO[tipo] : 'Anotar en el campo'}</h2>
          <button type="button" className="enlace" onClick={onCerrar}>Cerrar</button>
        </div>
        {sinSenal && <p className="aviso-senal">Sin señal: se guarda en el teléfono y se manda solo cuando vuelva.</p>}
        {sinSenal && !datos && <p className="suave">Este teléfono no tiene la lista de zonas, aretes y medicamentos: ábralo una vez con señal. Igual se puede anotar escribiendo los nombres.</p>}
        {error && <p role="alert" className="error">{error}</p>}
        {editar?.error && paso.paso !== 'elegir' && <p className="error">{`La finca lo rechazó: ${editar.error}`}</p>}

        {paso.paso === 'elegir' && (
          <>
            {guardado && <p className="aviso-guardado" role="status">{guardado}</p>}
            <ul className="lista-docs">
              {/* Sin estabulado no hay comedero que leer (si el teléfono no sabe, se ofrece y la finca decide). */}
              {TIPOS.filter((t) => t.tipo !== 'comedero' || tieneEstabulado(datos) !== false).map((t) => (
                <li key={t.tipo}><button type="button" className="fila-doc" onClick={() => empezar(t.tipo)}>
                  <span className="icono-doc" aria-hidden="true">{t.icono}</span><span className="nombre-doc">{NOMBRE_TIPO[t.tipo]}</span><span className="meta-doc suave">{t.ayuda}</span>
                </button></li>
              ))}
            </ul>
          </>
        )}

        {paso.paso === 'formulario' && armado && (
          <form className="form-campo" onSubmit={(e) => { e.preventDefault(); if (!armado.falta) setPaso({ paso: 'confirmar', tipo: paso.tipo }); }}>
            {listaAretes}
            {paso.tipo === 'tratamiento' && (
              <>
                <div className="opciones-modo" role="radiogroup" aria-label="A quiénes">
                  <label><input type="radio" name="modo" checked={f.modo === 'aretes'} onChange={() => poner('modo', 'aretes')} /> Por aretes</label>
                  <label><input type="radio" name="modo" checked={f.modo === 'zona'} onChange={() => poner('modo', 'zona')} /> Toda una zona</label>
                </div>
                {f.modo === 'aretes'
                  ? <label className="campo-form">Aretes<input aria-label="Aretes" list="aretes-campo" autoCapitalize="characters" value={f.aretes} onChange={(e) => poner('aretes', e.target.value)} placeholder="5560 5561" /></label>
                  : campoZona('Zona')}
                {f.productos.map((p, i) => {
                  const delCatalogo = catalogo.get(normalizar(p.producto));
                  return (
                    <fieldset key={i} className="producto-campo">
                      <legend>{`Producto ${f.productos.length > 1 ? i + 1 : ''}`.trim()}</legend>
                      <input aria-label={`Qué se aplicó ${i + 1}`} list="medicamentos-campo" value={p.producto} onChange={(e) => ponerProducto(i, { producto: e.target.value })} placeholder="Ivermectina" />
                      <div className="fila-cantidad">
                        <input aria-label={`Cantidad ${i + 1}`} inputMode="decimal" value={p.cantidad} onChange={(e) => ponerProducto(i, { cantidad: e.target.value })} placeholder="Cantidad" />
                        <select aria-label={`Unidad ${i + 1}`} value={p.unidad} onChange={(e) => ponerProducto(i, { unidad: e.target.value as Unidad })}>
                          {UNIDADES.map((u) => <option key={u} value={u}>{u}</option>)}
                        </select>
                      </div>
                      {p.producto.trim() && (delCatalogo === undefined || p.retiroDias)
                        ? <label className="campo-form">Días de retiro para carne (dice la etiqueta; 0 si no tiene)
                          <input aria-label={`Días de retiro ${i + 1}`} inputMode="numeric" value={p.retiroDias} onChange={(e) => ponerProducto(i, { retiroDias: e.target.value })} />
                        </label>
                        : delCatalogo !== undefined && <p className="suave">{`${delCatalogo} días de retiro, según el catálogo de la finca.`}</p>}
                    </fieldset>
                  );
                })}
                <datalist id="medicamentos-campo">{(datos?.medicamentos ?? []).map((m) => <option key={m.nombre} value={m.nombre} />)}</datalist>
                <button type="button" className="enlace" onClick={() => setF((x) => ({ ...x, productos: [...x.productos, productoVacio()] }))}>Agregar otro producto</button>
                <label className="campo-form">Motivo<input aria-label="Motivo" value={f.motivo} onChange={(e) => poner('motivo', e.target.value)} placeholder="Rutina, herida, cojera…" /></label>
              </>
            )}
            {paso.tipo === 'movimiento' && (
              <>
                <label className="campo-form">Aretes<input aria-label="Aretes" list="aretes-campo" autoCapitalize="characters" value={f.aretes} onChange={(e) => poner('aretes', e.target.value)} placeholder="5560 5561" /></label>
                {campoZona('Pasan a')}
              </>
            )}
            {paso.tipo === 'muerte' && (
              <>
                <label className="campo-form">Arete<input aria-label="Arete" list="aretes-campo" autoCapitalize="characters" value={f.arete} onChange={(e) => poner('arete', e.target.value)} /></label>
                <label className="campo-form">Motivo<input aria-label="Motivo" value={f.motivo} onChange={(e) => poner('motivo', e.target.value)} placeholder="Culebra, timpanismo…" /></label>
                <label className="campo-form">Lugar<input aria-label="Lugar" value={f.lugar} onChange={(e) => poner('lugar', e.target.value)} /></label>
              </>
            )}
            {paso.tipo === 'comedero' && (
              <>
                <p className="suave">Antes de servir el mixer: ¿cómo quedó lo de ayer?</p>
                {zonasComedero(datos).map((zona) => {
                  const nombre = zona || 'Estabulado';
                  const l = f.comedero[zona];
                  return (
                    <fieldset key={zona} className="producto-campo">
                      <legend>{nombre}</legend>
                      <div className="opciones-modo" role="radiogroup" aria-label={`Comedero de ${nombre}`}>
                        {LECTURAS_COMEDERO.map((o) => (
                          <label key={o.valor} title={o.ayuda}>
                            <input type="radio" name={`comedero-${zona}`} checked={l?.lectura === o.valor} onChange={() => ponerComedero(zona, { lectura: o.valor })} /> {o.nombre}
                          </label>
                        ))}
                      </div>
                      {l?.lectura === 'sobra' && (
                        <label className="campo-form">Cuánto sobró, a ojo (% de lo servido, opcional)
                          <input aria-label={`Cuánto sobró en ${nombre}`} inputMode="numeric" value={l.sobra} onChange={(e) => ponerComedero(zona, { sobra: e.target.value })} placeholder="25" />
                        </label>
                      )}
                    </fieldset>
                  );
                })}
                <p className="suave">Vacío: no quedó nada. Justo: migajas o una capa delgada. Sobró: un cuarto o más.</p>
              </>
            )}
            {paso.tipo === 'nota' && (
              <>
                <label className="campo-form">Qué hay que recordar<textarea aria-label="Qué hay que recordar" rows={3} value={f.texto} onChange={(e) => poner('texto', e.target.value)} /></label>
                <label className="campo-form">Tema<input aria-label="Tema" value={f.tema} onChange={(e) => poner('tema', e.target.value)} placeholder="Cercas, agua, veterinario…" /></label>
                <label className="campo-form">Arete (si es de un animal)<input aria-label="Arete" list="aretes-campo" autoCapitalize="characters" value={f.arete} onChange={(e) => poner('arete', e.target.value)} /></label>
                {campoZona('Zona (si es de una zona)', true)}
              </>
            )}
            {(paso.tipo === 'tratamiento' || paso.tipo === 'muerte') && (
              <label className="campo-form">Observaciones<input aria-label="Observaciones" value={f.obs} onChange={(e) => poner('obs', e.target.value)} /></label>
            )}
            <div className="fila-cantidad">
              <label className="campo-form">Fecha<input aria-label="Fecha" type="date" value={f.fecha} onChange={(e) => poner('fecha', e.target.value)} /></label>
              <label className="campo-form">Hora<input aria-label="Hora" type="time" value={f.hora} onChange={(e) => poner('hora', e.target.value)} /></label>
            </div>
            <label className="campo-form">Fotos (opcional)
              <input aria-label="Fotos" type="file" accept="image/*" capture="environment" multiple onChange={(e) => { void agregarFotos(e.target.files); e.target.value = ''; }} />
            </label>
            {fotos.length > 0 && (
              <p className="suave">{`${fotos.length === 1 ? '1 foto' : `${fotos.length} fotos`} lista${fotos.length === 1 ? '' : 's'} para subir. `}
                <button type="button" className="enlace" onClick={() => setFotos([])}>Quitar fotos</button></p>
            )}
            {armado.avisos.map((a) => <p key={a} className="aviso-senal">{a}</p>)}
            {armado.falta && <p className="suave">{armado.falta}</p>}
            <div className="acciones-visor">
              {!editar && <button type="button" className="boton" onClick={() => setPaso({ paso: 'elegir' })}>Volver</button>}
              <button type="submit" className="boton" disabled={Boolean(armado.falta)}>Revisar</button>
            </div>
          </form>
        )}

        {paso.paso === 'confirmar' && armado?.datos && (
          <div className="confirmacion-campo">
            <p><strong>Esto se va a guardar:</strong></p>
            <ul>
              {armado.resumen.map((l) => <li key={l}>{l}</li>)}
              <li>{`Pasó el ${fechaHora(armado.ocurridoEn)}`.replace(/\.?$/, ".")}</li>
              {fotos.length > 0 && <li>{fotos.length === 1 ? 'Con 1 foto.' : `Con ${fotos.length} fotos.`}</li>}
            </ul>
            {armado.avisos.map((a) => <p key={a} className="aviso-senal">{a}</p>)}
            <div className="acciones-visor">
              <button type="button" className="boton" onClick={() => setPaso({ paso: 'formulario', tipo: paso.tipo })}>Corregir</button>
              <button type="button" className="boton" disabled={guardando} onClick={() => void guardar()}>Guardar</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
