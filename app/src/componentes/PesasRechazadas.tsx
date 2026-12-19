import { useState } from 'react';
import { corregirRechazada, type Cola, type PesaPendiente } from '../manga/cola.js';
import { fmt } from '../manga/enviar.js';

const fechaCorta = (f: string) => f.split('-').reverse().join('/');

/**
 * Pesas de la manga que el servidor no aceptó (por ejemplo, un animal que se movió después de bajar la lista).
 * No se pierden: se ven con sus kilos y se pueden mandar sin los aretes que no están, o descartar.
 */
export function PesasRechazadas({ cola, pesas, ajenas = 0, onCambio }: { cola: Cola; pesas: PesaPendiente[]; ajenas?: number; onCambio(): void }) {
  const [ocupado, setOcupado] = useState(false);
  const hacer = async (fn: () => Promise<unknown>) => {
    setOcupado(true);
    try {
      await fn();
    } finally {
      setOcupado(false);
      onCambio();
    }
  };
  if (!pesas.length && !ajenas) return null;
  return (
    <div className="avisos-manga rechazadas" role="alert">
      {ajenas > 0 && <p>{`En este teléfono hay ${ajenas === 1 ? '1 pesa' : `${ajenas} pesas`} de otra persona sin mandar: se mandan cuando esa persona entre.`}</p>}
      {pesas.map((p) => (
        <div key={p.clave}>
          <p><strong>⚖️ Pesa de {p.zonaNombre} del {fechaCorta(p.fecha)} no se guardó.</strong> {p.error}</p>
          <p className="suave">{p.lineas.map((l) => `${l.arete}: ${fmt(l.pesoKg)} kg`).join(' · ')}</p>
          <div className="acciones-visor">
            {p.desconocidos?.length ? (
              <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(() => corregirRechazada(cola, p.clave))}>
                {`Mandar sin ${p.desconocidos.join(', ')}`}
              </button>
            ) : null}
            <button type="button" className="boton peligro" disabled={ocupado} onClick={() => void hacer(() => cola.quitar(p.clave))}>Descartar</button>
          </div>
        </div>
      ))}
    </div>
  );
}
