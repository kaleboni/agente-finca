import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';

/**
 * Hoja modal al estilo de iOS: sube desde abajo con su agarradera, se cierra con «Listo», tocando afuera,
 * con Escape o deslizándola hacia abajo desde la agarradera o la cabecera.
 */
export function Hoja({ titulo, onCerrar, children, etiquetaCerrar = 'Listo' }: {
  titulo: ReactNode; onCerrar(): void; children: ReactNode; etiquetaCerrar?: string;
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

  return (
    <div className="capa-hoja" onClick={onCerrar}>
      <div className="hoja" ref={hoja} role="dialog" aria-label={typeof titulo === 'string' ? titulo : undefined} onClick={(e) => e.stopPropagation()}>
        <div className="hoja-arrastre" onPointerDown={bajar} onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar}>
          <span className="agarradera" aria-hidden="true" />
          <div className="hoja-cabeza">
            <strong>{titulo}</strong>
            <button type="button" className="hoja-listo" onClick={onCerrar}>{etiquetaCerrar}</button>
          </div>
        </div>
        <div className="hoja-cuerpo">{children}</div>
      </div>
    </div>
  );
}
