import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { esBorrado, tituloTarjeta } from './Confirmacion.js';
import { Icono, type NombreIcono } from './Iconos.js';

interface Interaccion { status: string; outcome?: string; request: { kind: string } }

/**
 * Lo que quedó guardado, con las palabras de la finca. Solo cuando la persona tocó el botón de la tarjeta y la herramienta
 * terminó bien: en ese caso el servidor contesta con `mensaje`, y si falló no lo trae (mcp/src/herramientas/comun.ts).
 */
export function mensajeGuardado(p: { state: string; interaction?: Interaccion; output?: unknown }): string | null {
  const i = p.interaction;
  if (p.state !== 'completed' || i?.status !== 'settled' || i.outcome !== 'accepted' || i.request.kind !== 'approval') return null;
  const { mensaje, isError } = (p.output ?? {}) as { mensaje?: unknown; isError?: unknown };
  return typeof mensaje === 'string' && mensaje.trim() && isError !== true ? mensaje.trim() : null;
}

/** El recibo: la prueba de que ya está en la finca. Queda en la conversación donde estaba la tarjeta. */
export function Recibo({ titulo, children, icono = 'listo' }: { titulo: string; children?: ReactNode; icono?: NombreIcono }) {
  return (
    <div className="recibo">
      <span className="icono-doc" aria-hidden="true"><Icono nombre={icono} /></span>
      <span className="fila-texto"><strong className="nombre-doc">{titulo}</strong>{' '}{children && <span className="suave meta-doc">{children}</span>}</span>
    </div>
  );
}

/**
 * La tarjeta de confirmar y su recibo son la misma pieza: cuando la finca contesta que quedó, la tarjeta se encoge hasta ser el
 * recibo y el visto se dibuja una vez. Un recibo que ya estaba (al volver a la conversación) sale quieto.
 */
export function TarjetaYRecibo({ porConfirmar, tarjeta, recibo, children }: { porConfirmar?: boolean; tarjeta?: ReactNode; recibo?: ReactNode; children?: ReactNode }) {
  const caja = useRef<HTMLDivElement>(null);
  // Cuánto medía la tarjeta justo antes de irse: desde ahí se encoge. En 0 no hubo tarjeta en esta pantalla.
  const alto = useRef(0);
  useLayoutEffect(() => { if (tarjeta) alto.current = Math.max(1, caja.current?.offsetHeight ?? 0); });
  if (tarjeta) return <div ref={caja} data-por-confirmar={porConfirmar || undefined}>{tarjeta}</div>;
  return (
    <>
      {recibo && <div className={alto.current ? 'recien-guardado' : undefined} style={alto.current ? { '--alto-tarjeta': `${alto.current}px` } as CSSProperties : undefined}>{recibo}</div>}
      {children}
    </>
  );
}

export function ReciboDeTarjeta({ nombre, datos, mensaje }: { nombre: string; datos: unknown; mensaje: string }) {
  return <Recibo titulo={tituloTarjeta(nombre, datos)}>{`${esBorrado(nombre) ? 'Borrado' : 'Guardado'}. ${mensaje.split('\n')[0]}`}</Recibo>;
}
