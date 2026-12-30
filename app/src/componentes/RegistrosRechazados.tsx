import { useState } from 'react';
import { corregirRechazada, esPesa, type Cola, type Pendiente, type PesaPendiente, type RegistroPendiente } from '../manga/cola.js';
import { fechaHora, fmt, NOMBRE_TIPO } from '../manga/enviar.js';
import { Icono, type NombreIcono } from './Iconos.js';

const ICONO_TIPO: Record<RegistroPendiente['tipo'], NombreIcono> = { tratamiento: 'jeringa', movimiento: 'mover', muerte: 'baja', nota: 'nota' };
const fechaCorta = (f: string) => f.split('-').reverse().join('/');

/**
 * Lo que la finca no aceptó: pesas de la manga y registros anotados sin señal (por ejemplo, un animal que se movió o
 * murió después de anotarlo). No se pierde: se ve con su motivo y se corrige y reenvía, o se descarta.
 */
export function RegistrosRechazados({ cola, rechazados, ajenas = 0, onCambio, onCorregir }: {
  cola: Cola; rechazados: Pendiente[]; ajenas?: number; onCambio(): void; onCorregir(p: RegistroPendiente): void;
}) {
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
  const descartar = (p: Pendiente) => (
    <button type="button" className="boton texto peligro" disabled={ocupado} onClick={() => void hacer(() => cola.quitar(p.clave))}>Descartar</button>
  );
  /** Qué era, por qué no se aceptó y qué se había anotado. */
  const que = (icono: NombreIcono, titulo: string, motivo: string | undefined, anotado: string) => (
    <div className="rechazo">
      <span className="icono-doc rojo" aria-hidden="true"><Icono nombre={icono} /></span>
      <div><strong>{titulo}</strong><p>{motivo}</p><p className="suave">{anotado}</p></div>
    </div>
  );
  const pesa = (p: PesaPendiente) => (
    <div key={p.clave}>
      {que('balanza', `Pesa de ${p.zonaNombre} del ${fechaCorta(p.fecha)} no se guardó.`, p.error, p.lineas.map((l) => `${l.arete}: ${fmt(l.pesoKg)} kg`).join(' · '))}
      <div className="acciones">
        {descartar(p)}
        {p.desconocidos?.length ? (
          <button type="button" className="boton secundario" disabled={ocupado} onClick={() => void hacer(() => corregirRechazada(cola, p.clave))}>
            {`Mandar sin ${p.desconocidos.join(', ')}`}
          </button>
        ) : null}
      </div>
    </div>
  );
  const registro = (p: RegistroPendiente) => (
    <div key={p.clave}>
      {que(ICONO_TIPO[p.tipo], `${NOMBRE_TIPO[p.tipo]} del ${fechaHora(p.ocurridoEn)} no se guardó.`, p.error, p.resumen.join(' '))}
      <div className="acciones">
        {descartar(p)}
        <button type="button" className="boton secundario" disabled={ocupado} onClick={() => onCorregir(p)}>Corregir</button>
      </div>
    </div>
  );
  return (
    <>
      {/* Lo de otra persona no falló: está esperando a que ella entre. Por eso va en dorado y no en rojo. */}
      {ajenas > 0 && <p className="avisos-manga espera" role="status">{`En este teléfono ${ajenas === 1 ? 'hay 1 registro' : `hay ${ajenas} registros`} de otra persona sin mandar: se mandan cuando esa persona entre.`}</p>}
      {rechazados.length > 0 && (
        <div className="avisos-manga rechazadas" role="alert">
          {rechazados.map((p) => (esPesa(p) ? pesa(p) : registro(p)))}
        </div>
      )}
    </>
  );
}
