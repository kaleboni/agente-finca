import { showsActivity } from 'eve/events';
import { useEveAgent, type EveMessage, type EveToolPart } from 'eve/react';
import { useEffect, useRef, useState } from 'react';
import { tokenVigente } from '../sesion.js';
import { Actividad } from './Actividad.js';
import { Avisos } from './Avisos.js';
import { guardarConversacion, listaConversaciones, tituloDe, type Conversacion } from '../conversaciones.js';
import { Catalogo } from './Catalogo.js';
import { Conversaciones } from './Conversaciones.js';
import { Compositor, type Envio } from './Compositor.js';
import { DocumentoChip } from './DocumentoChip.js';
import { Confirmacion, datosDeLlamada, nombreLegible } from './Confirmacion.js';
import { Consumo } from './Consumo.js';
import { PUESTO, type Finca } from './ElegirFinca.js';
import { Manga } from './Manga.js';
import { Mensaje } from './Mensaje.js';
import { abrirCola, programarReintentos, sincronizar, sumarAvisos, type Cola, type PesaPendiente } from '../manga/cola.js';
import { PesasRechazadas } from './PesasRechazadas.js';
import { mandarPesa, textoMandada } from '../manga/enviar.js';

type CursorSesion = NonNullable<Parameters<typeof useEveAgent>[0]>['initialSession'];

/** La conversación guardada es de un usuario en una finca; salir() borra todas (prefijo finca.chat.). */
export const claveChat = (usuarioId: string, empresaId: string) => `finca.chat.${usuarioId}.${empresaId}`;

function cursorGuardado(clave: string): CursorSesion | undefined {
  try {
    const v = localStorage.getItem(clave);
    return v ? (JSON.parse(v) as CursorSesion) : undefined;
  } catch {
    return undefined;
  }
}

function guardarCursor(clave: string, cursor: CursorSesion | undefined) {
  try {
    if (cursor) localStorage.setItem(clave, JSON.stringify(cursor));
    else localStorage.removeItem(clave);
  } catch {
    // sin almacenamiento: la conversación no sobrevive a la recarga
  }
}

/**
 * La herramienta de verdad y sus datos. Solo se desenvuelve la llamada de eve (eve__tool) cuando trae
 * exactamente { name, arguments }; cualquier otra forma se muestra entera, tal como se va a ejecutar.
 */
export function llamadaVisible(p: EveToolPart): { nombre: string; datos: unknown } {
  const entrada = 'input' in p ? p.input : undefined;
  if (p.name === 'eve__tool' && entrada && typeof entrada === 'object' && !Array.isArray(entrada)) {
    const e = entrada as Record<string, unknown>;
    const llaves = Object.keys(e).sort().join(',');
    if (typeof e.name === 'string' && (llaves === 'arguments,name' || llaves === 'name')) {
      return { nombre: e.name, datos: e.arguments ?? {} };
    }
  }
  return { nombre: p.name, datos: datosDeLlamada(entrada) };
}

const SUGERENCIAS: Record<string, string[]> = {
  peon: ['¿Qué hay pendiente hoy?', '¿Cuántas pacas quedan?', '¿Qué potreros están listos?'],
  otro: ['¿Cómo está la finca?', '¿Qué hay pendiente?', '¿Cuánto cuesta el estabulado por cabeza?'],
};

export default Chat;

export function Chat({ usuarioId, finca, onCambiarFinca, onSalir, puedeCambiar, onReiniciar }: { usuarioId: string; finca: Finca; onCambiarFinca(): void; onSalir(): void; puedeCambiar: boolean; onReiniciar(): void }) {
  const clave = claveChat(usuarioId, finca.empresaId);
  const [inicial] = useState(() => cursorGuardado(clave));
  const agente = useEveAgent({
    auth: { bearer: () => tokenVigente() },
    headers: { 'X-Empresa': finca.empresaId },
    initialSession: inicial,
    resume: Boolean(inicial),
    onSessionChange: (s) => guardarCursor(clave, s),
    onError: (e) => {
      if (/venció|401|authentication_required/i.test(e.message)) onSalir();
    },
  });
  const [errorEnvio, setErrorEnvio] = useState('');
  const [catalogo, setCatalogo] = useState<{ abrirId?: string } | null>(null);
  const [yaSubidos, setYaSubidos] = useState<{ id: string; nombre: string }[]>([]);
  const [verConversaciones, setVerConversaciones] = useState(false);
  const [manga, setManga] = useState(false);
  const [cola, setCola] = useState<Cola | null>(null);
  const [avisosManga, setAvisosManga] = useState<string[]>([]);
  const [pendientes, setPendientes] = useState(0);

  // Pesas de la manga guardadas sin señal: se mandan al abrir, cada minuto, al volver a la app y cuando vuelve la red.
  const [rechazadas, setRechazadas] = useState<PesaPendiente[]>([]);
  const [ajenas, setAjenas] = useState(0);
  const reintentar = useRef<() => void>(() => undefined);
  useEffect(() => {
    let vivo = true;
    let c: Cola | null = null;
    let enCurso = false;
    const mia = (p: PesaPendiente) => p.usuarioId === usuarioId && p.empresaId === finca.empresaId;
    const mandarPendientes = async () => {
      if (!c || enCurso) return;
      enCurso = true;
      try {
        const hechas: string[] = [];
        await sincronizar(c, async (p) => { hechas.push(textoMandada(await mandarPesa(p))); }, mia).catch(() => undefined);
        const todas = await c.pendientes();
        const quedan = todas.filter(mia);
        if (!vivo) return;
        setAjenas(todas.length - quedan.length);
        setPendientes(quedan.filter((p) => !p.error).length);
        setRechazadas(quedan.filter((p) => p.error));
        if (hechas.length) setAvisosManga((a) => sumarAvisos(a, hechas));
      } finally {
        enCurso = false;
      }
    };
    reintentar.current = () => void mandarPendientes();
    abrirCola().then((x) => { c = x; if (vivo) setCola(x); return mandarPendientes(); }).catch(() => undefined);
    const parar = programarReintentos(() => void mandarPendientes());
    return () => { vivo = false; parar(); };
  }, [usuarioId, finca.empresaId]);
  const fin = useRef<HTMLDivElement>(null);
  const ocupado = agente.status === 'busy';
  const reanudando = agente.status === 'resuming';

  useEffect(() => {
    fin.current?.scrollIntoView?.({ block: 'end' });
  }, [agente.messages]);

  // Cada conversación con mensajes queda en la lista (título: el primer mensaje del usuario).
  const sesionId = agente.session?.sessionId;
  const primerMensaje = agente.messages.find((m) => m.role === 'user')?.parts.find((p) => p.type === 'text') as { text?: string } | undefined;
  useEffect(() => {
    if (!sesionId || !primerMensaje?.text) return;
    guardarConversacion(usuarioId, finca.empresaId, {
      id: sesionId, cursor: agente.session, titulo: tituloDe(primerMensaje.text), actualizada: new Date().toISOString(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sesionId, primerMensaje?.text, agente.messages.length, usuarioId, finca.empresaId]);

  /** Retoma otra conversación: deja su cursor como el actual y vuelve a montar el chat. */
  function abrirConversacion(c: Conversacion) {
    guardarCursor(clave, c.cursor as CursorSesion);
    onReiniciar();
  }

  /** Manda al agente: solo texto, o texto con archivos (que el modelo ve) y sus ids de documento en el contexto. */
  async function mandarEnvio({ partes, documentos }: Envio) {
    if (reanudando) return;
    setErrorEnvio('');
    try {
      const soloTexto = partes.length === 1 && partes[0].type === 'text';
      await agente.send(soloTexto ? (partes[0] as { text: string }).text : partes, documentos.length ? { clientContext: { documentos } } : undefined);
    } catch (e) {
      setErrorEnvio((e as Error).message);
      throw e;
    }
  }

  const mandar = (texto: string) => mandarEnvio({ partes: [{ type: 'text', text: texto }], documentos: [] }).catch(() => undefined);

  function responder(interactionId: string, aprobar: boolean, correccion?: string) {
    const respuesta = aprobar ? { interactionId, optionId: 'approve' } : { interactionId, optionId: 'deny', text: correccion };
    agente.respond([respuesta]).catch((e: Error) => setErrorEnvio(e.message));
  }

  function nuevaConversacion() {
    guardarCursor(clave, undefined);
    agente.newSession();
  }

  const partesDe = (m: EveMessage) => m.parts.map((p, i) => {
    if (p.type !== 'tool') return null;
    if (p.kind === 'control' || !showsActivity(p)) return null;
    const { nombre, datos } = llamadaVisible(p);
    const pedido = p.interaction;
    if (pedido && pedido.status === 'open' && pedido.request.kind === 'approval') {
      return (
        <Confirmacion
          key={pedido.interactionId}
          titulo={nombreLegible(nombre)}
          datos={datos}
          deshabilitado={reanudando}
          onConfirmar={() => responder(pedido.interactionId, true)}
          onCorregir={(t) => responder(pedido.interactionId, false, t)}
        />
      );
    }
    if (p.state === 'rejected') return <p key={p.callId ?? i} className="actividad">· no se guardó {nombreLegible(nombre)}</p>;
    const salida = 'output' in p ? p.output : undefined;
    if (p.state === 'completed' && salida) {
      return <DocumentoChip key={p.callId ?? i} salida={salida} onAbrir={(id) => setCatalogo({ abrirId: id })} />;
    }
    return <Actividad key={p.callId ?? i} nombre={nombre} estado={p.state} />;
  });

  const sugerencias = SUGERENCIAS[finca.rol === 'peon' ? 'peon' : 'otro'];

  return (
    <div className="chat">
      <header className="chat-cabeza">
        <div>
          <strong>{finca.nombre}</strong>
          <span className="suave"> · {PUESTO[finca.rol] ?? finca.rol}</span>
        </div>
        <button type="button" className="campana" aria-label="Documentos" onClick={() => setCatalogo({})}>📁</button>
        {cola && (finca.rol === 'dueno' || finca.rol === 'administrador') && <button type="button" className="campana" aria-label="Manga" onClick={() => setManga(true)}>⚖️</button>}
        <Avisos empresaId={finca.empresaId} />
        <nav className="chat-menu">
          <button type="button" className="enlace" onClick={() => setVerConversaciones(true)}>Conversaciones</button>
          <button type="button" className="enlace" onClick={nuevaConversacion}>Nueva conversación</button>
          {puedeCambiar && <button type="button" className="enlace" onClick={onCambiarFinca}>Cambiar finca</button>}
          <button type="button" className="enlace" onClick={onSalir}>Salir</button>
        </nav>
      </header>
      <Consumo empresaId={finca.empresaId} rol={finca.rol} />
      {cola && <PesasRechazadas cola={cola} pesas={rechazadas} ajenas={ajenas} onCambio={() => reintentar.current()} />}
      {(pendientes > 0 || avisosManga.length > 0) && (
        <div className="avisos-manga" role="status">
          {pendientes > 0 && <p>⚖️ {pendientes === 1 ? '1 pesa pendiente de mandar' : `${pendientes} pesas pendientes de mandar`}: se manda sola cuando haya señal.</p>}
          {avisosManga.map((t) => <p key={t}>⚖️ {t}</p>)}
          {avisosManga.length > 0 && <button type="button" className="enlace" onClick={() => setAvisosManga([])}>Listo</button>}
        </div>
      )}

      <div className="chat-mensajes" aria-live="polite">
        {agente.messages.length === 0 && !reanudando && (
          <div className="chat-vacio">
            <p>Pregúntele lo que quiera de la finca, o dígale qué registrar.</p>
            <div className="sugerencias">
              {sugerencias.map((s) => (
                <button key={s} type="button" className="boton secundario" onClick={() => void mandar(s)}>{s}</button>
              ))}
            </div>
          </div>
        )}
        {agente.messages.map((m) => (
          <article key={m.id} className={m.role === 'user' ? 'turno usuario' : 'turno agente'}>
            <Mensaje partes={m.parts} deUsuario={m.role === 'user'} />
            {m.role === 'assistant' && partesDe(m)}
            {m.metadata?.status === 'failed' && <p className="error">No se pudo mandar. Revise la señal e intente de nuevo.</p>}
          </article>
        ))}
        {ocupado && <p className="actividad">· pensando…</p>}
        {agente.error && <p role="alert" className="error">{agente.error.message}</p>}
        {errorEnvio && <p role="alert" className="error">{errorEnvio}</p>}
        <div ref={fin} />
      </div>

      <Compositor empresaId={finca.empresaId} conversacion={agente.session?.sessionId} deshabilitado={reanudando} onMandar={mandarEnvio}
        yaSubidos={yaSubidos} onQuitarYaSubido={(id) => setYaSubidos((l) => l.filter((d) => d.id !== id))} />
      {verConversaciones && (
        <div className="capa-catalogo">
          <Conversaciones usuarioId={usuarioId} empresaId={finca.empresaId} actual={sesionId}
            onElegir={(c) => (c.id === sesionId ? setVerConversaciones(false) : abrirConversacion(c))}
            onNueva={() => { setVerConversaciones(false); nuevaConversacion(); }} onCerrar={() => setVerConversaciones(false)} />
        </div>
      )}
      {manga && cola && (
        <Manga usuarioId={usuarioId} empresaId={finca.empresaId} cola={cola} hoy={new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' })}
          onCerrar={() => setManga(false)}
          onResultado={(t) => { setAvisosManga((a) => sumarAvisos(a, [t])); reintentar.current(); }} />
      )}
      {catalogo && (
        <div className="capa-catalogo">
          <Catalogo empresaId={finca.empresaId} abrirId={catalogo.abrirId} onCerrar={() => setCatalogo(null)}
            puedeIrA={(id) => listaConversaciones(usuarioId, finca.empresaId).some((c) => c.id === id)}
            onIrA={(id) => { const c = listaConversaciones(usuarioId, finca.empresaId).find((x) => x.id === id); if (c) abrirConversacion(c); }}
            onUsarEnChat={(d) => setYaSubidos((l) => (l.some((x) => x.id === d.id) ? l : [...l, d]))} />
        </div>
      )}
    </div>
  );
}
