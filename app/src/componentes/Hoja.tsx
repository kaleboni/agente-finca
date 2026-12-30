import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Hoja modal al estilo de iOS: sube desde abajo con su agarradera, se cierra con «Listo», tocando afuera,
 * con Escape o deslizándola hacia abajo desde la agarradera o la cabecera.
 */
export function Hoja({ titulo, etiqueta, onCerrar, children, etiquetaCerrar = 'Listo' }: {
  titulo: ReactNode; /** El nombre para quien no ve, si el título no es solo texto. */ etiqueta?: string; onCerrar(): void; children: ReactNode; etiquetaCerrar?: string;
}) {
  const hoja = useRef<HTMLDivElement>(null);
  const inicio = useRef<number | null>(null);

  useEffect(() => {
    const tecla = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [onCerrar]);

  const bajar = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    inicio.current = e.clientY;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const mover = (e: PointerEvent<HTMLDivElement>) => {
    if (inicio.current === null || !hoja.current) return;
    const dy = Math.max(0, e.clientY - inicio.current);
    hoja.current.style.transition = 'none';
    hoja.current.style.transform = `translateY(${dy}px)`;
  };
  const soltar = (e: PointerEvent<HTMLDivElement>) => {
    if (inicio.current === null || !hoja.current) return;
    const dy = e.clientY - inicio.current;
    inicio.current = null;
    hoja.current.style.transition = '';
    hoja.current.style.transform = '';
    if (dy > 90) onCerrar();
  };

  // En el body: la barra de abajo es de vidrio, y adentro de ella una hoja fija se mide contra la barra y no contra la pantalla.
  return createPortal(
    <div className="capa-hoja" onClick={onCerrar}>
      <div className="hoja" ref={hoja} role="dialog" aria-label={etiqueta ?? (typeof titulo === 'string' ? titulo : undefined)} onClick={(e) => e.stopPropagation()}>
        <div className="hoja-arrastre" onPointerDown={bajar} onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar}>
          <span className="agarradera" aria-hidden="true" />
          <div className={typeof titulo === 'string' ? 'hoja-cabeza' : 'hoja-cabeza ancha'}>
            {typeof titulo === 'string' ? <strong>{titulo}</strong> : titulo}
            <button type="button" className="hoja-listo" onClick={onCerrar}>{etiquetaCerrar}</button>
          </div>
        </div>
        <div className="hoja-cuerpo">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Hoja de acciones de iOS: una pregunta o una lista corta que sale encima de todo, abajo, con «Cancelar» aparte.
 * Va sobre la pantalla y no al final de la página, donde quedaba fuera de la vista y parecía que no había pasado nada.
 * Se cancela con su botón, tocando afuera o con Escape. Se dibuja en el body para quedar también sobre las pestañas.
 */
export function HojaAcciones({ etiqueta, alerta = false, onCancelar, children }: {
  etiqueta: string; alerta?: boolean; onCancelar(): void; children: ReactNode;
}) {
  const cancelar = useRef<HTMLButtonElement>(null);
  const alCancelar = useRef(onCancelar);
  alCancelar.current = onCancelar;

  // Quien usa teclado o lector de pantalla entra por «Cancelar» y, al cerrar, vuelve al botón que la abrió.
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    cancelar.current?.focus({ preventScroll: true });
    const tecla = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') alCancelar.current(); };
    window.addEventListener('keydown', tecla);
    return () => {
      window.removeEventListener('keydown', tecla);
      antes?.focus?.({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div className="capa-hoja" onClick={onCancelar}>
      <div className="hoja-acciones" role={alerta ? 'alertdialog' : 'dialog'} aria-modal="true" aria-label={etiqueta} onClick={(e) => e.stopPropagation()}>
        <div className="grupo">{children}</div>
        <button ref={cancelar} type="button" className="accion-cancelar" onClick={onCancelar}>Cancelar</button>
      </div>
    </div>,
    document.body,
  );
}
