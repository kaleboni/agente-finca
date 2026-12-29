import { useState } from 'react';
import type { MensajeGuardado } from '../memoria.js';
import { Icono } from './Iconos.js';
import { Mensaje } from './Mensaje.js';

const A_LA_VISTA = 30;

/** Lo que se habló en la conversación que se cerró: se lee igual que el chat, encima de la nueva. */
export function LoDeAntes({ mensajes }: { mensajes: MensajeGuardado[] }) {
  const [todo, setTodo] = useState(false);
  if (!mensajes.length) return null;
  const visibles = todo ? mensajes : mensajes.slice(-A_LA_VISTA);
  return (
    <section className="lo-de-antes" aria-label="Lo que hablaron antes">
      {visibles.length < mensajes.length && <button type="button" className="enlace" onClick={() => setTodo(true)}>Ver los {mensajes.length - visibles.length} mensajes anteriores</button>}
      {visibles.map((m, i) => m.rol === 'registro' ? (
        <p key={i} className="guardado-antes"><Icono nombre="lista" tam={16} /><span><strong>Quedó guardado.</strong> {m.texto.split('\n')[0]}</span></p>
      ) : (
        <article key={i} className={m.rol === 'persona' ? 'turno usuario' : 'turno agente'}>
          {m.rol === 'agente' && <span className="marca-hueco" aria-hidden="true" />}
          <div className="turno-cuerpo"><Mensaje partes={[{ type: 'text', text: m.texto }] as Parameters<typeof Mensaje>[0]['partes']} deUsuario={m.rol === 'persona'} /></div>
        </article>
      ))}
      <p className="corte-antes"><span>Hasta aquí lo de antes</span></p>
    </section>
  );
}
