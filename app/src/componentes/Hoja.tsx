import { useEffect, useLayoutEffect, useRef, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

/** Lo que tarda en bajar una hoja: un tercio menos que en subir (350 ms). Es el mismo número de `.saliendo` en estilos.css. */
const BAJAR_MS = 230;

/**
 * La hoja se cierra de una vez, por donde sea que la cierren, y lo que baja es una copia que nadie puede tocar. Así el botón,
 * tocar afuera, Escape y arrastrarla hacen lo mismo, y lo que la hoja mandó a hacer no espera a que termine de bajar.
 */
function useBajar(capa: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const original = capa.current;
    if (!original) return;
    return () => {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      const copia = original.cloneNode(true) as HTMLElement;
      // Desde donde va: a medio subir, o donde la soltó el dedo.
      (copia.firstElementChild as HTMLElement).style.transform = getComputedStyle(original.firstElementChild!).transform;
      const corrido = original.querySelector('.hoja-cuerpo')?.scrollTop ?? 0;
      copia.classList.add('saliendo');
      copia.inert = true;
      copia.setAttribute('aria-hidden', 'true');
      for (const e of copia.querySelectorAll('[id]')) e.removeAttribute('id');
      queueMicrotask(() => {
        // Sigue en la pantalla: no se cerró (React la desmonta y la monta de prueba en desarrollo).
        if (original.isConnected) return;
        document.body.append(copia);
        const cuerpo = copia.querySelector('.hoja-cuerpo');
        if (cuerpo) cuerpo.scrollTop = corrido;
        setTimeout(() => copia.remove(), BAJAR_MS);
      });
    };
  }, [capa]);
}

/**
 * Hoja modal al estilo de iOS: sube desde abajo con su agarradera, se cierra con «Listo», tocando afuera,
 * con Escape o deslizándola hacia abajo desde la agarradera o la cabecera.
 */
export function Hoja({ titulo, etiqueta, onCerrar, children, etiquetaCerrar = 'Listo' }: {
  titulo: ReactNode; /** El nombre para quien no ve, si el título no es solo texto. */ etiqueta?: string; onCerrar(): void; children: ReactNode; etiquetaCerrar?: string;
}) {
  const capa = useRef<HTMLDivElement>(null);
  const hoja = useRef<HTMLDivElement>(null);
  useBajar(capa);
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
    // Si se cierra, baja desde donde quedó; si no, vuelve a su puesto.
    if (dy > 90) return onCerrar();
    hoja.current.style.transition = '';
    hoja.current.style.transform = '';
  };

  // En el body: la barra de abajo es de vidrio, y adentro de ella una hoja fija se mide contra la barra y no contra la pantalla.
  return createPortal(
    <div className="capa-hoja" ref={capa} onClick={onCerrar}>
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
  const capa = useRef<HTMLDivElement>(null);
  useBajar(capa);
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
    <div className="capa-hoja" ref={capa} onClick={onCancelar}>
      <div className="hoja-acciones" role={alerta ? 'alertdialog' : 'dialog'} aria-modal="true" aria-label={etiqueta} onClick={(e) => e.stopPropagation()}>
        <div className="grupo">{children}</div>
        <button ref={cancelar} type="button" className="accion-cancelar" onClick={onCancelar}>Cancelar</button>
      </div>
    </div>,
    document.body,
  );
}
