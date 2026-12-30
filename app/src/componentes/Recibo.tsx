import type { ReactNode } from 'react';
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

export function ReciboDeTarjeta({ nombre, datos, mensaje }: { nombre: string; datos: unknown; mensaje: string }) {
  return <Recibo titulo={tituloTarjeta(nombre, datos)}>{`${esBorrado(nombre) ? 'Borrado' : 'Guardado'}. ${mensaje.split('\n')[0]}`}</Recibo>;
}
