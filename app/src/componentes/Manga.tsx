import { useEffect, useMemo, useState } from 'react';
import { api, ErrorSesion } from '../api.js';
import { esPesa, guardarZona, sincronizar, zonaGuardada, zonasGuardadas, type AvisoCampo, type Cola, type LineaPesa, type ZonaManga } from '../manga/cola.js';
import { fmt, mandarPesa, textoMandada, type PesaMandada } from '../manga/enviar.js';
import { ErrorSinConexion, tokenVigente } from '../sesion.js';
import { Hoja } from './Hoja.js';
import { Icono } from './Iconos.js';
import { Esqueleto, Pastilla } from './Piezas.js';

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
/** Cambio contra la última pesa que pide revisar antes de anotar. */
const CAMBIO_RARO = 0.2;

/**
 * Modo manga: pesar uno por uno con teclado grande, sin gastar IA y sin señal. La lista de la zona se baja cuando
 * hay señal y queda en el teléfono; la pesa se guarda primero en la cola del teléfono y se manda cuando se puede.
 */
export function Manga({ usuarioId, empresaId, cola, hoy, onCerrar, onResultado }: {
  usuarioId: string; empresaId: string; cola: Cola; hoy: string; onCerrar(): void;
  /** Cómo quedó la pesa. Sin aviso si la finca no la aceptó: eso ya sale en rojo arriba del chat, con su motivo. */
  onResultado(aviso: AvisoCampo | null): void;
}) {
  const [zonas, setZonas] = useState<ZonaLista[] | null>(null);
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
  // Escribir el arete: cuando no está entre los de la fila, o para buscarlo por sus últimos números.
  const [escribir, setEscribir] = useState(false);
  const [verPesados, setVerPesados] = useState(false);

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
    setRetomada(`Seguimos con la pesa de ${z.zona.nombre} que quedó sin terminar (${b.lineas.length} ${b.lineas.length === 1 ? 'animal' : 'animales'}).`);
  }, [usuarioId, empresaId]);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await api<{ zonas: ZonaLista[] }>('/manga/zonas', { token: await tokenVigente(), empresaId });
        if (vivo) setZonas(r.zonas);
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

  async function elegir(id: string) {
    setError('');
    try {
      const r = await api<Omit<ZonaManga, 'bajada'>>(`/manga/zona/${id}`, { token: await tokenVigente(), empresaId });
      const z = { ...r, bajada: hoy };
      guardarZona(z, { usuarioId, empresaId });
      setZona(z);
    } catch (e) {
      if (e instanceof ErrorSesion) return setError(e.message);
      const z = zonaGuardada(id, { usuarioId, empresaId });
      if (z) {
        if (esSinSenal(e)) setSinSenal(true);
        else setError(`${(e as Error).message} Uso la lista guardada en el teléfono.`);
        setZona(z);
      } else setError(esSinSenal(e) ? 'Sin señal, y esta zona no se ha bajado antes. Ábrala una vez con señal.' : (e as Error).message);
    }
  }

  // El arete como lo escriban: completo, con o sin guiones, o los últimos 4 dígitos o más si solo un animal termina así.
  const animal = useMemo(() => {
    if (!zona || !arete.trim()) return null;
    const exacto = zona.animales.find((a) => claveArete(a.arete) === claveArete(arete));
    if (exacto) return exacto;
    const final = soloDigitos(arete);
    if (final.length < 4 || final.length !== arete.replace(/[\s.\-–]/g, '').length) return null;
    const terminan = zona.animales.filter((a) => soloDigitos(a.arete).endsWith(final));
    return terminan.length === 1 ? terminan[0] : null;
  }, [zona, arete]);
  const peso = Number(kilos.replace(',', '.'));
  const repetido = animal ? lineas.some((l) => l.arete === animal.arete) : false;
  const kilosMal = peso >= 3000 ? `Revise los kilos: ${kilos} kg es demasiado.` : '';
  const problema = (!arete.trim() ? '' : !animal ? `${arete.trim()} no está en esta zona` : repetido ? `${animal.arete} ya se pesó` : '') || kilosMal;
  const puedeAnotar = Boolean(animal) && !repetido && peso > 0 && peso < 3000;
  const diferencia = animal && peso > 0 ? peso - animal.ultimoPesoKg : null;
  const diasDesde = animal ? dias(animal.ultimaFecha, fecha) : 0;
  // Se puede anotar igual, pero primero se ve: un animal pesado hoy o un peso muy distinto del último.
  const aviso = !puedeAnotar || !animal ? ''
    : animal.ultimaFecha === fecha ? `${animal.arete} ya tiene una pesa de hoy.`
      : animal.ultimoPesoKg > 0 && Math.abs(diferencia ?? 0) / animal.ultimoPesoKg > CAMBIO_RARO
        ? `Revise: ${fmt(peso)} kg es ${Math.round((Math.abs(diferencia ?? 0) / animal.ultimoPesoKg) * 100)} % ${(diferencia ?? 0) < 0 ? 'menos' : 'más'} que la última pesa (${fmt(animal.ultimoPesoKg)} kg).`
        : '';
  const pendientesDeZona = zona ? zona.animales.filter((a) => !lineas.some((l) => l.arete === a.arete)) : [];

  function anotar() {
    if (!animal || !puedeAnotar) return;
    setLineas((ls) => [...ls, { arete: animal.arete, pesoKg: peso }]);
    setArete('');
    setKilos('');
    setEscribir(false);
    setRetomada('');
  }

  async function terminar() {
    if (!zona || !lineas.length || guardando) return;
    setGuardando(true);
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
    else onResultado({ icono: 'balanza', texto: `Pesa de ${zona.zona.nombre}: ${lineas.length} animales (pendiente de mandar).`, espera: pesa.clave });
    onCerrar();
  }

  const ultima = lineas.at(-1);
  const conCampo = escribir || (zona !== null && pendientesDeZona.length === 0);
  const cambio = diferencia === null ? '' : `${diferencia >= 0 ? '+' : ''}${fmt(Math.round(diferencia * 10) / 10)} kg ${diasDesde === 0 ? 'desde la pesa de hoy' : `en ${diasDesde} días`}`;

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
                      <li key={z.id}><button type="button" className="fila-doc" onClick={() => void elegir(z.id)}>
                        <span className="icono-doc" aria-hidden="true"><Icono nombre="vaca" /></span><span className="fila-texto"><span className="nombre-doc">{z.nombre}</span>{' '}<span className="meta-doc suave">{z.cabezas} animales</span></span><span className="fila-ir"><Icono nombre="adelante" tam={16} /></span>
                      </button></li>
                    ))}
                  </ul>
                  {!sinSenal && (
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
      <header className="pesa-cabeza">
        <button type="button" className="boton-icono vidrio" aria-label="Cerrar; lo anotado queda guardado en el teléfono" onClick={onCerrar}><Icono nombre="cerrar" tam={24} /></button>
        <button type="button" className="pesa-zona" disabled={!lineas.length} onClick={() => setVerPesados(true)}>
          <strong>{zona.zona.nombre}</strong>{' '}
          <small>{`${lineas.length} de ${zona.animales.length} pesados`}</small>
          {sinSenal && <small className="sin-senal">Sin señal</small>}
        </button>
        {pendientesDeZona.length > 0
          ? <button type="button" className="enlace" disabled={!lineas.length || guardando} onClick={() => void terminar()}>Terminar</button>
          : <span className="pesa-hueco" />}
      </header>
      <span className="barra-avance" aria-hidden="true"><span style={{ width: `${zona.animales.length ? (lineas.length / zona.animales.length) * 100 : 0}%` }} /></span>
      <div className="aretes-pendientes" role="group" aria-label="Por pesar">
        {pendientesDeZona.map((a) => (
          <button key={a.id} type="button" className={animal?.id === a.id ? 'arete-chip elegido' : 'arete-chip'} aria-label={`Pesar ${a.arete}`}
            aria-pressed={animal?.id === a.id} onClick={() => { setArete(a.arete); setEscribir(false); }}>{a.arete}</button>
        ))}
        {pendientesDeZona.length > 0 && (
          <button type="button" className="arete-chip" aria-label="Escribir otro arete" aria-pressed={escribir} onClick={() => { setArete(''); setEscribir(true); }}>Otro</button>
        )}
      </div>
      <div className="pesa-cuerpo">
        {retomada && <p className="aviso-senal" role="status">{retomada}</p>}
        {error && <p role="alert" className="aviso-chat error">{error}</p>}
        {conCampo && (
          <input className="pesa-arete" aria-label="Arete" inputMode="text" autoCapitalize="characters" value={arete} onChange={(e) => setArete(e.target.value)} autoComplete="off"
            autoFocus={escribir} placeholder="Escriba el arete" />
        )}
        {animal ? <p className="suave"><strong>{animal.arete}</strong>{` · última pesa ${fmt(animal.ultimoPesoKg)} kg`}</p>
          : !conCampo && <p className="suave">Toque el arete que está en la manga.</p>}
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
        {ultima ? <><span>{`${ultima.arete}: ${fmt(ultima.pesoKg)} kg`}</span><button type="button" className="enlace" aria-label="Deshacer el último" onClick={() => setLineas((ls) => ls.slice(0, -1))}>Deshacer</button></>
          : <span>Los kilos quedan en el teléfono hasta terminar.</span>}
      </p>
      {verPesados && (
        <Hoja titulo={`Pesados en ${zona.zona.nombre}`} onCerrar={() => setVerPesados(false)}>
          <ul className="grupo">{[...lineas].reverse().map((l) => <li key={l.arete} className="fila-pesado"><strong>{l.arete}</strong><span>{fmt(l.pesoKg)} kg</span></li>)}</ul>
        </Hoja>
      )}
    </div>
  );
}
