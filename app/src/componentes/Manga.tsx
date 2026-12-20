import { useEffect, useMemo, useState } from 'react';
import { api, ErrorSesion } from '../api.js';
import { esPesa, guardarZona, sincronizar, zonaGuardada, zonasGuardadas, type Cola, type LineaPesa, type ZonaManga } from '../manga/cola.js';
import { fmt, mandarPesa, textoMandada, type PesaMandada } from '../manga/enviar.js';
import { ErrorSinConexion, tokenVigente } from '../sesion.js';

type ZonaLista = { id: string; nombre: string; cabezas: number };

const DIA = 86_400_000;
const dias = (desde: string, hasta: string) => Math.max(0, Math.round((Date.parse(hasta) - Date.parse(desde)) / DIA));
const nuevaClave = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
/** Sin señal de verdad (no llegó al servidor), a diferencia de un error que el servidor sí contestó. */
const esSinSenal = (e: unknown) => e instanceof TypeError || e instanceof ErrorSinConexion;
const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0'];

/**
 * Modo manga: pesar uno por uno con teclado grande, sin gastar IA y sin señal. La lista de la zona se baja cuando
 * hay señal y queda en el teléfono; la pesa se guarda primero en la cola del teléfono y se manda cuando se puede.
 */
export function Manga({ usuarioId, empresaId, cola, hoy, onCerrar, onResultado }: {
  usuarioId: string; empresaId: string; cola: Cola; hoy: string; onCerrar(): void; onResultado(texto: string): void;
}) {
  const [zonas, setZonas] = useState<ZonaLista[] | null>(null);
  const [sinSenal, setSinSenal] = useState(false);
  const [zona, setZona] = useState<ZonaManga | null>(null);
  const [error, setError] = useState('');
  const [lineas, setLineas] = useState<LineaPesa[]>([]);
  const [arete, setArete] = useState('');
  const [kilos, setKilos] = useState('');
  const [guardando, setGuardando] = useState(false);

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

  const animal = useMemo(() => zona?.animales.find((a) => a.arete.trim().toUpperCase() === arete.trim().toUpperCase()) ?? null, [zona, arete]);
  const peso = Number(kilos.replace(',', '.'));
  const repetido = animal ? lineas.some((l) => l.arete.toUpperCase() === animal.arete.toUpperCase()) : false;
  const kilosMal = peso >= 3000 ? `Revise los kilos: ${kilos} kg es demasiado.` : '';
  const problema = (!arete.trim() ? '' : !animal ? `${arete.trim()} no está en esta zona` : repetido ? `${animal.arete} ya se pesó` : '') || kilosMal;
  const puedeAnotar = Boolean(animal) && !repetido && peso > 0 && peso < 3000;
  const diferencia = animal && peso > 0 ? peso - animal.ultimoPesoKg : null;

  function anotar() {
    if (!animal || !puedeAnotar) return;
    setLineas((ls) => [...ls, { arete: animal.arete, pesoKg: peso }]);
    setArete('');
    setKilos('');
  }

  async function terminar() {
    if (!zona || !lineas.length || guardando) return;
    setGuardando(true);
    const pesa = { clave: nuevaClave(), usuarioId, empresaId, zonaId: zona.zona.id, zonaNombre: zona.zona.nombre, fecha: hoy, lineas, creada: new Date().toISOString() };
    await cola.guardar(pesa);
    let mandada: PesaMandada | null = null;
    // Solo la pesa recién hecha: las demás pendientes las manda el chat, cada una con la sesión de quien la hizo.
    await sincronizar(cola, async (p) => { if (esPesa(p)) mandada = await mandarPesa(p); }, (p) => p.clave === pesa.clave).catch(() => undefined);
    const quedo = (await cola.pendientes()).find((p) => p.clave === pesa.clave);
    if (mandada) onResultado(textoMandada(mandada));
    else if (quedo?.error) onResultado(`Pesa de ${zona.zona.nombre}: no se guardó. ${quedo.error}`);
    else onResultado(`Pesa de ${zona.zona.nombre}: ${lineas.length} animales (pendiente de mandar).`);
    onCerrar();
  }

  return (
    <div className="capa-catalogo" role="dialog" aria-label="Manga">
      <div className="catalogo manga">
        <div className="catalogo-cabeza">
          <h2>⚖️ Manga{zona ? ` · ${zona.zona.nombre}` : ''}</h2>
          <button type="button" className="enlace" onClick={onCerrar}>Cerrar</button>
        </div>
        {sinSenal && <p className="aviso-senal">Sin señal: se guarda en el teléfono y se manda solo cuando vuelva.</p>}
        {error && <p role="alert" className="error">{error}</p>}

        {!zona && (
          zonas === null ? <p className="suave">Buscando las zonas…</p>
            : zonas.length === 0 ? (error ? null : <p className="vacio suave">{sinSenal ? 'Sin señal y no hay zonas bajadas. Abra la manga una vez con señal.' : 'No hay animales en ninguna zona.'}</p>)
              : (
                <ul className="lista-docs">
                  {zonas.map((z) => (
                    <li key={z.id}><button type="button" className="fila-doc" onClick={() => void elegir(z.id)}>
                      <span className="icono-doc">🐄</span><span className="nombre-doc">{z.nombre}</span><span className="meta-doc suave">{z.cabezas} animales</span>
                    </button></li>
                  ))}
                </ul>
              )
        )}

        {zona && (
          <>
            <p className="avance"><strong>{`${lineas.length} de ${zona.animales.length}`}</strong></p>
            <label className="campo-manga">Arete
              <input aria-label="Arete" inputMode="text" autoCapitalize="characters" list="aretes-zona" value={arete} onChange={(e) => setArete(e.target.value)} autoComplete="off" />
            </label>
            <datalist id="aretes-zona">{zona.animales.filter((a) => !lineas.some((l) => l.arete === a.arete)).map((a) => <option key={a.id} value={a.arete}>{a.tipo}</option>)}</datalist>
            <output className="kilos" aria-label="Kilos">{kilos || '—'} kg</output>
            {problema ? <p className="error">{problema}</p>
              : diferencia !== null && animal && (
                <p className="diferencia">{`${diferencia >= 0 ? '+' : ''}${fmt(Math.round(diferencia * 10) / 10)} kg en ${dias(animal.ultimaFecha, hoy)} días`}</p>
              )}
            <div className="teclado">
              {TECLAS.map((t) => (
                <button key={t} type="button" onClick={() => setKilos((k) => (t === ',' && k.includes(',') ? k : (k + t).slice(0, 7)))}>{t}</button>
              ))}
              <button type="button" aria-label="Borrar" onClick={() => setKilos((k) => k.slice(0, -1))}>⌫</button>
            </div>
            <button type="button" className="boton" disabled={!puedeAnotar} onClick={anotar}>Anotar</button>
            <div className="acciones-visor">
              <button type="button" className="boton" disabled={!lineas.length} onClick={() => setLineas((ls) => ls.slice(0, -1))}>Deshacer el último</button>
              <button type="button" className="boton" disabled={!lineas.length || guardando} onClick={() => void terminar()}>Terminar</button>
            </div>
            {lineas.length > 0 && (
              <ul className="pesados suave">{[...lineas].reverse().map((l) => <li key={l.arete}>{l.arete}: {fmt(l.pesoKg)} kg</li>)}</ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
