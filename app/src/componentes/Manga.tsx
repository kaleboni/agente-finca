import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ErrorSesion } from '../api.js';
import { listaCorta } from '../campo/armar.js';
import { diaCorto } from '../fechas.js';
import { esPesa, guardarZona, sincronizar, zonaGuardada, zonasGuardadas, type AnimalZona, type AvisoCampo, type Cola, type LineaPesa, type ZonaManga } from '../manga/cola.js';
import { cuantosAnimales, fmt, mandarPesa, textoMandada, type PesaMandada } from '../manga/enviar.js';
import { ErrorSinConexion, tokenVigente } from '../sesion.js';
import { Hoja } from './Hoja.js';
import { Icono } from './Iconos.js';
import { enDias, Esqueleto, Pastilla } from './Piezas.js';

type ZonaLista = { id: string; nombre: string; cabezas: number };

const DIA = 86_400_000;
const dias = (desde: string, hasta: string) => Math.max(0, Math.round((Date.parse(hasta) - Date.parse(desde)) / DIA));
const nuevaClave = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
/** Sin señal de verdad (no llegó al servidor), a diferencia de un error que el servidor sí contestó. */
const esSinSenal = (e: unknown) => e instanceof TypeError || e instanceof ErrorSinConexion;
const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0'];

/**
 * El arete para comparar, con la misma regla del servidor (normalizarArete en mcp/src/herramientas/comun.ts):
 * el de SENASA (9 dígitos) sin espacios, puntos ni guiones; cualquier otro, en mayúsculas.
 */
const claveArete = (s: string) => {
  const d = s.replace(/[\s.\-–]/g, '');
  return /^\d{9}$/.test(d) ? d : s.trim().replace(/\s+/g, ' ').toUpperCase();
};
const soloDigitos = (s: string) => s.replace(/\D/g, '');

/** Lo anotado y sin terminar: queda en el teléfono aunque se cierre la app o se vaya la señal. */
interface Borrador { zonaId: string; fecha: string; lineas: LineaPesa[] }
const claveBorrador = (usuarioId: string, empresaId: string) => `manga-borrador:${empresaId}:${usuarioId}`;
function leerBorrador(usuarioId: string, empresaId: string): Borrador | null {
  try {
    const t = localStorage.getItem(claveBorrador(usuarioId, empresaId));
    return t ? (JSON.parse(t) as Borrador) : null;
  } catch {
    return null;
  }
}
function guardarBorrador(usuarioId: string, empresaId: string, b: Borrador | null): void {
  try {
    if (b && b.lineas.length) localStorage.setItem(claveBorrador(usuarioId, empresaId), JSON.stringify(b));
    else localStorage.removeItem(claveBorrador(usuarioId, empresaId));
  } catch { /* sin almacenamiento */ }
}
/**
 * La lista nueva sobre la que ya está en pantalla: lo que sigue conserva su puesto y lo nuevo va al final. Así nada se corre
 * debajo del dedo cuando la respuesta llega tarde.
 */
function enSuPuesto<T extends { id: string }>(antes: T[], ahora: T[]): T[] {
  const porId = new Map(ahora.map((x) => [x.id, x]));
  const estaban = new Set(antes.map((x) => x.id));
  return [...antes.flatMap((x) => porId.get(x.id) ?? []), ...ahora.filter((x) => !estaban.has(x.id))];
}
/** Cambio contra la última pesa que pide revisar antes de anotar. */
const CAMBIO_RARO = 0.2;

/**
 * Modo manga: pesar uno por uno con teclado grande, sin gastar IA y sin señal. La lista de la zona se baja cuando
 * hay señal y queda en el teléfono; la pesa se guarda primero en la cola del teléfono y se manda cuando se puede.
 * Lo que ya está en el teléfono se muestra de una vez y se pone al día por detrás: nadie espera la señal para empezar.
 */
export function Manga({ usuarioId, empresaId, cola, hoy, onCerrar, onResultado }: {
  usuarioId: string; empresaId: string; cola: Cola; hoy: string; onCerrar(): void;
  /** Cómo quedó la pesa. Sin aviso si la finca no la aceptó: eso ya sale en rojo arriba del chat, con su motivo. */
  onResultado(aviso: AvisoCampo | null): void;
}) {
  // Las zonas del teléfono salen de una vez; solo sin ninguna guardada se ve el esqueleto.
  const [zonas, setZonas] = useState<ZonaLista[] | null>(() => {
    const guardadas = zonasGuardadas({ usuarioId, empresaId });
    return guardadas.length ? guardadas : null;
  });
  const [buscandoZonas, setBuscandoZonas] = useState(true);
  const [sinSenal, setSinSenal] = useState(false);
  const [zona, setZona] = useState<ZonaManga | null>(null);
  const [error, setError] = useState('');
  const [lineas, setLineas] = useState<LineaPesa[]>([]);
  const [arete, setArete] = useState('');
  const [kilos, setKilos] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [fecha, setFecha] = useState(hoy);
  const [retomada, setRetomada] = useState('');
  const [bajando, setBajando] = useState('');
  /** La zona que se tocó y todavía no está en el teléfono: su fila dice que se está bajando. */
  const [abriendo, setAbriendo] = useState('');
  /** El animal que estaba puesto cuando llegó la lista nueva: sigue siendo él mientras no se cambie el arete. */
  const [fijo, setFijo] = useState<{ texto: string; animal: AnimalZona } | null>(null);
  /** Cuenta lo recién anotado, para resaltarlo un instante; en 0 no se resalta nada. */
  const [recien, setRecien] = useState(0);
  // Escribir el arete: cuando no está entre los de la fila, o para buscarlo por sus últimos números.
  const [escribir, setEscribir] = useState(false);
  const [verPesados, setVerPesados] = useState(false);
  /** La última zona que se tocó: una respuesta que llega tarde solo vale si sigue siendo esa. */
  const pedida = useRef('');
  const abierta = useRef(true);
  useEffect(() => {
    abierta.current = true;
    return () => { abierta.current = false; };
  }, []);

  // Cada pesa anotada queda en el teléfono hasta Terminar.
  useEffect(() => {
    if (zona) guardarBorrador(usuarioId, empresaId, { zonaId: zona.zona.id, fecha, lineas });
  }, [usuarioId, empresaId, zona, fecha, lineas]);

  // Si quedó una pesa sin terminar en una zona guardada en el teléfono, se sigue ahí.
  useEffect(() => {
    const b = leerBorrador(usuarioId, empresaId);
    const z = b && zonaGuardada(b.zonaId, { usuarioId, empresaId });
    if (!b || !z) return;
    setZona(z);
    setLineas(b.lineas);
    setFecha(b.fecha);
    setRetomada(`Seguimos con la pesa de ${z.zona.nombre} que quedó sin terminar (${cuantosAnimales(b.lineas.length)}).`);
    pedida.current = b.zonaId;
    // Una pesa de otro día sigue con la lista de ese día: la de hoy podría no traer animales que ese día sí estaban.
    if (b.fecha === hoy) void ponerAlDia(b.zonaId, z);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usuarioId, empresaId]);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await api<{ zonas: ZonaLista[] }>('/manga/zonas', { token: await tokenVigente(), empresaId });
        if (vivo) setZonas((antes) => enSuPuesto(antes ?? [], r.zonas));
      } catch (e) {
        if (!vivo) return;
        if (e instanceof ErrorSesion) {
          setError(e.message);
          setZonas([]);
          return;
        }
        if (esSinSenal(e)) setSinSenal(true);
        else setError((e as Error).message);
        setZonas(zonasGuardadas({ usuarioId, empresaId }));
      } finally {
        if (vivo) setBuscandoZonas(false);
      }
    })();
    return () => { vivo = false; };
  }, [usuarioId, empresaId]);

  /** Baja la lista de todas las zonas al teléfono, para pesar después sin señal. */
  async function prepararTodas() {
    if (!zonas?.length) return;
    setBajando('Bajando las zonas…');
    let listas = 0;
    for (const z of zonas) {
      try {
        const r = await api<Omit<ZonaManga, 'bajada'>>(`/manga/zona/${z.id}`, { token: await tokenVigente(), empresaId });
        guardarZona({ ...r, bajada: hoy }, { usuarioId, empresaId });
        listas++;
      } catch {
        // la que falle se baja al abrirla
      }
    }
    setBajando(listas === zonas.length
      ? `Listo: las ${listas} zonas quedan en el teléfono para pesar sin señal.`
      : `Se bajaron ${listas} de ${zonas.length} zonas. Las demás se bajan al abrirlas con señal.`);
  }

  /** Abre la zona: si está en el teléfono, de una vez; si no, cuando baje. */
  function elegir(id: string) {
    pedida.current = id;
    setError('');
    const copia = zonaGuardada(id, { usuarioId, empresaId });
    if (copia) setZona(copia);
    setAbriendo(copia ? '' : id);
    void ponerAlDia(id, copia);
  }

  /**
   * Baja la lista de la zona y la pone sobre la que ya se está usando. Puede llegar tarde, a media pesa: no borra lo pesado,
   * no cambia el animal que está puesto y no reemplaza la zona si la persona ya se fue a otra.
   */
  async function ponerAlDia(id: string, copia: ZonaManga | null) {
    const sigueAqui = () => abierta.current && pedida.current === id;
    const enPantalla = () => (ahora.current.zona?.zona.id === id ? ahora.current.zona : copia);
    try {
      const r = await api<Omit<ZonaManga, 'bajada'>>(`/manga/zona/${id}`, { token: await tokenVigente(), empresaId });
      if (!abierta.current) return;
      const nueva = { ...r, bajada: hoy };
      guardarZona(nueva, { usuarioId, empresaId });
      if (!sigueAqui()) return;
      const antes = enPantalla();
      const { animal: puesto, arete: texto } = ahora.current;
      setSinSenal(false);
      if (!antes) return setZona(nueva);
      if (puesto) setFijo({ texto, animal: puesto });
      // Si en la finca le corrigieron el arete a uno ya pesado, su pesa sigue siendo de él.
      const corregidos = new Map(antes.animales.flatMap((a): [string, string][] => {
        const b = nueva.animales.find((x) => x.id === a.id);
        return b && b.arete !== a.arete ? [[a.arete, b.arete]] : [];
      }));
      if (corregidos.size) setLineas((ls) => ls.map((l) => ({ ...l, arete: corregidos.get(l.arete) ?? l.arete })));
      setZona({ ...nueva, animales: enSuPuesto(antes.animales, nueva.animales) });
    } catch (e) {
      if (!sigueAqui()) return;
      if (e instanceof ErrorSesion) return setError(e.message);
      if (esSinSenal(e)) setSinSenal(true);
      if (enPantalla()) {
        if (!esSinSenal(e)) setError(`${(e as Error).message} Uso la lista guardada en el teléfono.`);
      } else setError(esSinSenal(e) ? 'Sin señal, y esta zona no se ha bajado antes. Ábrala una vez con señal.' : (e as Error).message);
    } finally {
      if (sigueAqui()) setAbriendo('');
    }
  }

  // El arete como lo escriban: completo, con o sin guiones, o los últimos 4 dígitos o más si solo un animal termina así.
  const animal = useMemo(() => {
    if (!zona || !arete.trim()) return null;
    if (fijo && fijo.texto === arete) return zona.animales.find((a) => a.id === fijo.animal.id) ?? fijo.animal;
    const exacto = zona.animales.find((a) => claveArete(a.arete) === claveArete(arete));
    if (exacto) return exacto;
    const final = soloDigitos(arete);
    if (final.length < 4 || final.length !== arete.replace(/[\s.\-–]/g, '').length) return null;
    const terminan = zona.animales.filter((a) => soloDigitos(a.arete).endsWith(final));
    return terminan.length === 1 ? terminan[0] : null;
  }, [zona, arete, fijo]);
  const ahora = useRef({ zona, animal, arete });
  ahora.current = { zona, animal, arete };
  const peso = Number(kilos.replace(',', '.'));
  const repetido = animal ? lineas.some((l) => l.arete === animal.arete) : false;
  const kilosMal = peso >= 3000 ? `Revise los kilos: ${kilos} kg es demasiado.` : '';
  const problema = (!arete.trim() ? '' : !animal ? `${arete.trim()} no está en esta zona` : repetido ? `${animal.arete} ya se pesó` : '') || kilosMal;
  const puedeAnotar = Boolean(animal) && !repetido && peso > 0 && peso < 3000;
  const diferencia = animal && peso > 0 ? peso - animal.ultimoPesoKg : null;
  const diasDesde = animal ? dias(animal.ultimaFecha, fecha) : 0;
  // Se puede anotar igual, pero primero se ve: un animal pesado hoy o un peso muy distinto del último.
  const yaNoEsta = Boolean(zona && animal && !zona.animales.some((a) => a.id === animal.id));
  const aviso = !puedeAnotar || !animal ? ''
    : yaNoEsta ? `La finca dice que ${animal.arete} ya no está en ${zona!.zona.nombre}.`
      : animal.ultimaFecha === fecha ? `${animal.arete} ya tiene una pesa de hoy.`
      : animal.ultimoPesoKg > 0 && Math.abs(diferencia ?? 0) / animal.ultimoPesoKg > CAMBIO_RARO
        ? `Revise ${animal.arete}: ${fmt(peso)} kg es ${Math.round((Math.abs(diferencia ?? 0) / animal.ultimoPesoKg) * 100)} % ${(diferencia ?? 0) < 0 ? 'menos' : 'más'} que la última pesa (${fmt(animal.ultimoPesoKg)} kg).`
        : '';
  const pendientesDeZona = zona ? [...(yaNoEsta && animal && !repetido ? [animal] : []), ...zona.animales.filter((a) => !lineas.some((l) => l.arete === a.arete))] : [];
  /** Ya pesados que no vienen en la lista nueva: lo pesado se queda, pero se avisa antes de terminar. */
  const pesadosFuera = zona ? lineas.map((l) => l.arete).filter((a) => !zona.animales.some((x) => x.arete === a)) : [];
  const total = (zona?.animales.length ?? 0) + pesadosFuera.length;

  function anotar() {
    if (!animal || !puedeAnotar) return;
    setLineas((ls) => [...ls, { arete: animal.arete, pesoKg: peso }]);
    setArete('');
    setKilos('');
    setEscribir(false);
    setRetomada('');
    setFijo(null);
    setRecien((n) => n + 1);
  }

  async function terminar() {
    if (!zona || !lineas.length || guardando) return;
    setGuardando(true);
    // Desde aquí una lista que llegue tarde ya no toca nada: volvería a guardar el borrador de una pesa que ya está en la cola.
    pedida.current = '';
    const pesa = { clave: nuevaClave(), usuarioId, empresaId, zonaId: zona.zona.id, zonaNombre: zona.zona.nombre, fecha, lineas, creada: new Date().toISOString() };
    await cola.guardar(pesa);
    // Ya está en la cola del teléfono: el borrador sobra.
    guardarBorrador(usuarioId, empresaId, null);
    let mandada: PesaMandada | null = null;
    // Solo la pesa recién hecha: las demás pendientes las manda el chat, cada una con la sesión de quien la hizo.
    await sincronizar(cola, async (p) => { if (esPesa(p)) mandada = await mandarPesa(p); }, (p) => p.clave === pesa.clave).catch(() => undefined);
    const quedo = (await cola.pendientes()).find((p) => p.clave === pesa.clave);
    if (mandada) onResultado({ icono: 'balanza', texto: textoMandada(mandada) });
    else if (quedo?.error) onResultado(null);
    else onResultado({ icono: 'balanza', texto: `Pesa de ${zona.zona.nombre}: ${cuantosAnimales(lineas.length)} (pendiente de mandar).`, espera: pesa.clave });
    onCerrar();
  }

  const ultima = lineas.at(-1);
  const entreAnimales = !arete.trim() && !kilos;
  // En un teléfono muy bajo lo del medio corre: el aviso de este peso se tiene que ver antes de tocar «Anotar igual».
  const cuerpo = useRef<HTMLDivElement>(null);
  // Lo mismo los kilos, si se escriben antes de tocar el arete.
  const porRevisar = aviso || kilosMal || (kilos && 'kilos');
  useEffect(() => { if (porRevisar && cuerpo.current) cuerpo.current.scrollTop = cuerpo.current.scrollHeight; }, [porRevisar]);
  const conCampo = escribir || (zona !== null && pendientesDeZona.length === 0);
  const cambio = diferencia === null ? '' : `${diferencia >= 0 ? '+' : ''}${fmt(Math.round(diferencia * 10) / 10)} kg ${diasDesde === 0 ? 'desde la pesa de hoy' : `en ${enDias(diasDesde)}`}`;

  if (!zona) {
    return (
      <div className="capa-catalogo" role="dialog" aria-label="Manga">
        <div className="catalogo">
          <div className="catalogo-cabeza">
            <h2>Manga</h2>
            {sinSenal && <Pastilla tono="dorado" icono="sinsenal">Sin señal</Pastilla>}
          </div>
          <p className="suave catalogo-sub">¿Qué zona va a pesar?</p>
          {error && <p role="alert" className="aviso-chat error">{error}</p>}
          {zonas === null ? <Esqueleto texto="Buscando las zonas…" />
            : zonas.length === 0 ? (error ? null : <p className="vacio suave">{sinSenal ? 'Sin señal y no hay zonas bajadas. Abra la manga una vez con señal.' : 'No hay animales en ninguna zona.'}</p>)
              : (
                <>
                  <ul className="lista-docs">
                    {zonas.map((z) => (
                      <li key={z.id}><button type="button" className="fila-doc" aria-busy={abriendo === z.id || undefined} onClick={() => elegir(z.id)}>
                        <span className="icono-doc" aria-hidden="true"><Icono nombre="vaca" /></span><span className="fila-texto"><span className="nombre-doc">{z.nombre}</span>{' '}<span className="meta-doc suave">{abriendo === z.id ? 'Bajando la lista…' : cuantosAnimales(z.cabezas)}</span></span><span className="fila-ir">{abriendo === z.id ? <span className="girando" aria-hidden="true" /> : <Icono nombre="adelante" tam={16} />}</span>
                      </button></li>
                    ))}
                  </ul>
                  {buscandoZonas && <p className="suave" role="status">Buscando si hay más zonas…</p>}
                  {!sinSenal && !buscandoZonas && (
                    <button type="button" className="boton secundario con-dibujo" disabled={bajando === 'Bajando las zonas…'} onClick={() => void prepararTodas()}><Icono nombre="descargar" />Bajar todas para pesar sin señal</button>
                  )}
                  {bajando && <p className="suave" role="status">{bajando}</p>}
                </>
              )}
        </div>
      </div>
    );
  }

  // Al pesar todo cabe en una pantalla y la barra de abajo se quita: antes tapaba «Anotar» y había que correr la pantalla por cada animal.
  return (
    <div className="capa-pesa" role="dialog" aria-label="Manga">
      <div className="pesa">
      <header className="pesa-cabeza">
        <button type="button" className="boton-icono vidrio" aria-label="Cerrar; lo anotado queda guardado en el teléfono" onClick={onCerrar}><Icono nombre="cerrar" tam={24} /></button>
        <button type="button" className="pesa-zona" disabled={!lineas.length} onClick={() => setVerPesados(true)}>
          <strong>{zona.zona.nombre}</strong>{' '}
          <small>{`${lineas.length} de ${total} pesados`}</small>
          {sinSenal && <small className="sin-senal">Sin señal</small>}
        </button>
        {pendientesDeZona.length > 0
          ? <button type="button" className="enlace" disabled={!lineas.length || guardando} onClick={() => void terminar()}>Terminar</button>
          : <span className="pesa-hueco" />}
      </header>
      <span className="barra-avance" aria-hidden="true"><span style={{ width: `${total ? (lineas.length / total) * 100 : 0}%` }} /></span>
      <div className="aretes-pendientes" role="group" aria-label="Por pesar">
        {pendientesDeZona.map((a) => (
          <button key={a.id} type="button" className={animal?.id === a.id ? 'arete-chip elegido' : 'arete-chip'} aria-label={`Pesar ${a.arete}`}
            aria-pressed={animal?.id === a.id} onClick={() => { setArete(a.arete); setEscribir(false); }}>{a.arete}</button>
        ))}
        {pendientesDeZona.length > 0 && (
          <button type="button" className="arete-chip" aria-label="Escribir otro arete" aria-pressed={escribir} onClick={() => { setArete(''); setEscribir(true); }}>Otro</button>
        )}
      </div>
      <div className="pesa-cuerpo" ref={cuerpo}>
        {/* Lo general se dice entre un animal y el otro. Con un arete o unos kilos puestos, el lugar es para eso. */}
        {entreAnimales && retomada && !pesadosFuera.length && <p className="aviso-senal" role="status">{retomada}</p>}
        {entreAnimales && error && <p role="alert" className="aviso-chat error">{error}</p>}
        {entreAnimales && pesadosFuera.length > 0 && <p className="aviso-senal" role="status">{`La finca dice que ${listaCorta(pesadosFuera)} ya no ${pesadosFuera.length === 1 ? 'está' : 'están'} en ${zona.zona.nombre}: puede que no acepte esa pesa.`}</p>}
        {conCampo && (
          <input className="pesa-arete" aria-label="Arete" inputMode="text" autoCapitalize="characters" value={arete} onChange={(e) => setArete(e.target.value)} autoComplete="off"
            autoFocus={escribir} placeholder="Escriba el arete" />
        )}
        {animal ? <p className="suave pesa-animal"><strong>{animal.arete}</strong>{` · última pesa ${fmt(animal.ultimoPesoKg)} kg`}</p>
          : !conCampo && <p className="suave">{`Toque el arete que está en la manga.${zona.bajada === hoy ? '' : ` La lista es del ${diaCorto(zona.bajada)}.`}`}</p>}
        <output className="kilos" aria-label="Kilos">{kilos || '—'}<small> kg</small></output>
        {problema ? <p className="error">{problema}</p>
          : aviso ? <p className="aviso-retiro" role="note"><Icono nombre="alerta" /><span>{aviso}</span></p>
            : cambio && <Pastilla tono={(diferencia ?? 0) < 0 ? 'dorado' : 'verde'}>{cambio}</Pastilla>}
      </div>
      <div className="teclado">
        {TECLAS.map((t) => (
          <button key={t} type="button" className={t === ',' ? 'tecla-suelta' : undefined} onClick={() => setKilos((k) => (t === ',' && k.includes(',') ? k : (k + t).slice(0, 7)))}>{t}</button>
        ))}
        <button type="button" className="tecla-suelta" aria-label="Borrar" onClick={() => setKilos((k) => k.slice(0, -1))}><Icono nombre="retroceso" tam={24} /></button>
      </div>
      {/* Un solo botón lleno: «Anotar» mientras falten animales, y «Terminar» cuando ya se pesaron todos. */}
      {pendientesDeZona.length === 0 && !arete.trim()
        ? <button type="button" className="boton pesa-anotar" disabled={!lineas.length || guardando} onClick={() => void terminar()}>Terminar</button>
        : <button type="button" className="boton pesa-anotar" disabled={!puedeAnotar} onClick={anotar}>{aviso ? 'Anotar igual' : 'Anotar'}</button>}
      <p className="pesa-ultima suave">
        {ultima ? <><span key={recien} className={recien ? 'recien' : undefined}>{`${ultima.arete}: ${fmt(ultima.pesoKg)} kg`}</span><button type="button" className="enlace" aria-label="Deshacer el último" onClick={() => { setRecien(0); setLineas((ls) => ls.slice(0, -1)); }}>Deshacer</button></>
          : <span>Los kilos quedan en el teléfono hasta terminar.</span>}
      </p>
      {verPesados && (
        <Hoja titulo={`Pesados en ${zona.zona.nombre}`} onCerrar={() => setVerPesados(false)}>
          <ul className="grupo">{[...lineas].reverse().map((l) => <li key={l.arete} className="fila-pesado"><strong>{l.arete}</strong><span>{fmt(l.pesoKg)} kg</span></li>)}</ul>
        </Hoja>
      )}
      </div>
    </div>
  );
}
