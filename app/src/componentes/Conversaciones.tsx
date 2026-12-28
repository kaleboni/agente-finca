import { useState } from 'react';
import { listaConversaciones, quitarConversacion, type Conversacion } from '../conversaciones.js';
import { fechaCorta } from './Catalogo.js';
import { Icono } from './Iconos.js';

/** Las conversaciones de esta persona en esta finca: elegir una la retoma. */
export function Conversaciones({ usuarioId, empresaId, actual, onElegir, onNueva, onCerrar }: {
  usuarioId: string; empresaId: string; actual?: string; onElegir(c: Conversacion): void; onNueva(): void; onCerrar(): void;
}) {
  const [lista, setLista] = useState(() => listaConversaciones(usuarioId, empresaId));
  return (
    <section className="catalogo" aria-label="Conversaciones">
      <header className="catalogo-cabeza">
        <h2>Conversaciones</h2>
        <button type="button" className="enlace" onClick={onCerrar}>Volver al chat</button>
      </header>
      <button type="button" className="boton" onClick={onNueva}>Nueva conversación</button>
      {lista.length === 0 && <p className="suave vacio">Todavía no hay conversaciones guardadas.</p>}
      <ul className="lista-docs">
        {lista.map((c) => (
          <li key={c.id} className="fila-conversacion">
            <button type="button" className="fila-doc" onClick={() => onElegir(c)} aria-current={c.id === actual ? 'true' : undefined}>
              <span className="icono-doc verde" aria-hidden="true"><Icono nombre="charla" tam={20} /></span>
              <span className="nombre-doc">{c.titulo}</span>
              <span className="suave meta-doc">{fechaCorta(c.actualizada)}{c.id === actual ? ' · abierta' : ''}</span>
            </button>
            {c.id !== actual && (
              <button type="button" className="quitar" aria-label={`Quitar ${c.titulo}`}
                onClick={() => { quitarConversacion(usuarioId, empresaId, c.id); setLista(listaConversaciones(usuarioId, empresaId)); }}><Icono nombre="cerrar" tam={16} /></button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
