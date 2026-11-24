import { showsActivity } from 'eve/events';
import { useEveAgent, type EveMessage, type EveToolPart } from 'eve/react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { tokenVigente } from '../sesion.js';
import { Actividad } from './Actividad.js';
import { Confirmacion, datosDeLlamada, nombreLegible } from './Confirmacion.js';
import { PUESTO, type Finca } from './ElegirFinca.js';
import { Mensaje } from './Mensaje.js';

type CursorSesion = NonNullable<Parameters<typeof useEveAgent>[0]>['initialSession'];

const claveChat = (empresaId: string) => `finca.chat.${empresaId}`;

function cursorGuardado(empresaId: string): CursorSesion | undefined {
  try {
    const v = localStorage.getItem(claveChat(empresaId));
    return v ? (JSON.parse(v) as CursorSesion) : undefined;
  } catch {
    return undefined;
  }
}

function guardarCursor(empresaId: string, cursor: CursorSesion | undefined) {
  try {
    if (cursor) localStorage.setItem(claveChat(empresaId), JSON.stringify(cursor));
    else localStorage.removeItem(claveChat(empresaId));
  } catch {
    // sin almacenamiento: la conversación no sobrevive a la recarga
  }
}

/** La herramienta de verdad y sus datos: si el agente la llamó por medio de eve__tool, viene envuelta. */
function llamada(p: EveToolPart): { nombre: string; datos: unknown } {
  const entrada = 'input' in p ? p.input : undefined;
  if (/(^|__)tool$/.test(p.name) && entrada && typeof entrada === 'object' && typeof (entrada as { name?: unknown }).name === 'string') {
    const e = entrada as { name: string; arguments?: unknown; input?: unknown };
    return { nombre: e.name, datos: e.arguments ?? e.input ?? {} };
  }
  return { nombre: p.name, datos: datosDeLlamada(entrada) };
}

const SUGERENCIAS: Record<string, string[]> = {
  peon: ['¿Qué hay pendiente hoy?', '¿Cuántas pacas quedan?', '¿Qué potreros están listos?'],
  otro: ['¿Cómo está la finca?', '¿Qué hay pendiente?', '¿Cuánto cuesta el estabulado por cabeza?'],
};

export function Chat({ finca, onCambiarFinca, onSalir, puedeCambiar }: { finca: Finca; onCambiarFinca(): void; onSalir(): void; puedeCambiar: boolean }) {
  const [inicial] = useState(() => cursorGuardado(finca.empresaId));
  const agente = useEveAgent({
    auth: { bearer: () => tokenVigente() },
    headers: { 'X-Empresa': finca.empresaId },
    initialSession: inicial,
    resume: Boolean(inicial),
    onSessionChange: (s) => guardarCursor(finca.empresaId, s),
    onError: (e) => {
      if (/venció|401|authentication_required/i.test(e.message)) onSalir();
    },
  });
  const [texto, setTexto] = useState('');
  const [errorEnvio, setErrorEnvio] = useState('');
  const fin = useRef<HTMLDivElement>(null);
  const ocupado = agente.status === 'busy';
  const reanudando = agente.status === 'resuming';

  useEffect(() => {
    fin.current?.scrollIntoView?.({ block: 'end' });
  }, [agente.messages]);

  async function mandar(mensaje: string) {
    const limpio = mensaje.trim();
    if (!limpio || reanudando) return;
    setErrorEnvio('');
    setTexto('');
    try {
      await agente.send(limpio);
    } catch (e) {
      setErrorEnvio((e as Error).message);
      setTexto(limpio);
    }
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    void mandar(texto);
  }

  function teclas(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void mandar(texto);
    }
  }

  function responder(interactionId: string, aprobar: boolean, correccion?: string) {
    const respuesta = aprobar ? { interactionId, optionId: 'approve' } : { interactionId, optionId: 'deny', text: correccion };
    agente.respond([respuesta]).catch((e: Error) => setErrorEnvio(e.message));
  }

  function nuevaConversacion() {
    guardarCursor(finca.empresaId, undefined);
    agente.newSession();
  }

  const partesDe = (m: EveMessage) => m.parts.map((p, i) => {
    if (p.type !== 'tool') return null;
    if (p.kind === 'control' || !showsActivity(p)) return null;
    const { nombre, datos } = llamada(p);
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
        <nav className="chat-menu">
          <button type="button" className="enlace" onClick={nuevaConversacion}>Nueva conversación</button>
          {puedeCambiar && <button type="button" className="enlace" onClick={onCambiarFinca}>Cambiar finca</button>}
          <button type="button" className="enlace" onClick={onSalir}>Salir</button>
        </nav>
      </header>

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

      <form className="chat-escribir" onSubmit={enviar}>
        <label htmlFor="mensaje" className="oculto">Mensaje</label>
        <textarea
          id="mensaje"
          rows={1}
          placeholder={reanudando ? 'Recuperando la conversación…' : 'Escriba aquí…'}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={teclas}
          disabled={reanudando}
        />
        <button type="submit" className="boton" disabled={reanudando || !texto.trim()}>Mandar</button>
      </form>
    </div>
  );
}
