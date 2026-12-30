import { useEffect, useState } from 'react';
import { listaConversaciones, quitarConversacion, type Conversacion } from '../conversaciones.js';
import { juntarConversaciones, traerConversaciones } from '../memoria.js';
import { agrupar, cuando, diasDesde } from '../fechas.js';
import { Icono } from './Iconos.js';
import { Nada, Pastilla } from './Piezas.js';

const grupoDe = (iso: string) => { const d = diasDesde(iso); return d <= 0 ? 'Hoy' : d < 7 ? 'Esta semana' : 'Antes'; };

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
      <div className="cabeza-botones">
        <button type="button" className="boton-icono vidrio" aria-label="Volver al chat" onClick={onCerrar}><Icono nombre="atras" tam={24} /></button>
        <button type="button" className="boton-icono lleno" aria-label="Nueva conversación" title="Nueva conversación" onClick={onNueva}><Icono nombre="nuevo" tam={24} /></button>
      </div>
      <header className="catalogo-cabeza">
        <h2>Conversaciones</h2>
      </header>
      {lista.length === 0 && <Nada titulo="Aquí quedan sus conversaciones" boton="Empezar una" onBoton={onNueva}>Lo que hable con el agente se guarda solo, y puede volver cuando quiera.</Nada>}
      {agrupar(lista, (c) => grupoDe(c.actualizada)).map((g) => (
        <section key={g.nombre} className="seccion" aria-label={g.nombre}>
          <h3>{g.nombre}</h3>
          <ul className="lista-docs sin-icono">
            {g.de.map((c) => (
              <li key={c.id} className="fila-conversacion">
                <button type="button" className="fila-doc" onClick={() => onElegir(c)} aria-current={c.id === actual ? 'true' : undefined}>
                  <span className="fila-texto">
                    <span className="nombre-doc">{c.titulo}</span>{' '}
                    <span className="suave meta-doc">{cuando(c.actualizada)}</span>
                  </span>
                  {c.id === actual ? <Pastilla>Abierta</Pastilla> : c.enServidor && <span className="fila-ir"><Icono nombre="adelante" tam={16} /></span>}
                </button>
                {c.id !== actual && !c.enServidor && (
                  <button type="button" className="quitar" aria-label={`Quitar ${c.titulo}`}
                    onClick={() => { quitarConversacion(usuarioId, empresaId, c.id); setLista((l) => l.filter((x) => x.id !== c.id)); }}><Icono nombre="cerrar" tam={16} /></button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
