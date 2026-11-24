import { showsActivity } from 'eve/events';
import { useEveAgent, type EveMessage, type EveToolPart } from 'eve/react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { tokenVigente } from '../sesion.js';
import { Actividad } from './Actividad.js';
import { Avisos } from './Avisos.js';
import { Confirmacion, datosDeLlamada, nombreLegible } from './Confirmacion.js';
import { Consumo } from './Consumo.js';
import { PUESTO, type Finca } from './ElegirFinca.js';
import { Mensaje } from './Mensaje.js';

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

export function Chat({ usuarioId, finca, onCambiarFinca, onSalir, puedeCambiar }: { usuarioId: string; finca: Finca; onCambiarFinca(): void; onSalir(): void; puedeCambiar: boolean }) {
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
        <Avisos empresaId={finca.empresaId} />
        <nav className="chat-menu">
          <button type="button" className="enlace" onClick={nuevaConversacion}>Nueva conversación</button>
          {puedeCambiar && <button type="button" className="enlace" onClick={onCambiarFinca}>Cambiar finca</button>}
          <button type="button" className="enlace" onClick={onSalir}>Salir</button>
        </nav>
      </header>
      <Consumo empresaId={finca.empresaId} rol={finca.rol} />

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
