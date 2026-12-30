import { useEffect, useState } from 'react';
import { listaConversaciones, quitarConversacion, type Conversacion } from '../conversaciones.js';
import { juntarConversaciones, traerConversaciones } from '../memoria.js';
import { fechaCorta } from './Catalogo.js';
import { Icono } from './Iconos.js';

/** Las conversaciones de esta persona en esta finca (las del servidor y las de este teléfono): elegir una la retoma, aunque se haya cerrado. */
export function Conversaciones({ usuarioId, empresaId, actual, onElegir, onNueva, onCerrar }: {
  usuarioId: string; empresaId: string; actual?: string; onElegir(c: Conversacion): void; onNueva(): void; onCerrar(): void;
}) {
  const locales = () => juntarConversaciones([], listaConversaciones(usuarioId, empresaId));
  const [lista, setLista] = useState(locales);
  useEffect(() => {
    let vivo = true;
    // Sin señal queda la lista de este teléfono.
    traerConversaciones(usuarioId, empresaId).then((l) => { if (vivo) setLista(l); }).catch(() => undefined);
    return () => { vivo = false; };
  }, [usuarioId, empresaId]);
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
              <span className="icono-doc gris" aria-hidden="true"><Icono nombre="charla" tam={20} /></span>
              <span className="fila-texto">
                <span className="nombre-doc">{c.titulo}</span>{' '}
                <span className="suave meta-doc">{fechaCorta(c.actualizada)}{c.id === actual ? ' · abierta' : ''}</span>
              </span>
            </button>
            {c.id !== actual && !c.enServidor && (
              <button type="button" className="quitar" aria-label={`Quitar ${c.titulo}`}
                onClick={() => { quitarConversacion(usuarioId, empresaId, c.id); setLista((l) => l.filter((x) => x.id !== c.id)); }}><Icono nombre="cerrar" tam={16} /></button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
