import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hoja, HojaAcciones } from '../src/componentes/Hoja.js';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => {
  cleanup();
  await act(async () => { vi.runAllTimers(); });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const haciendo = vi.fn();
function Prueba({ acciones = false }) {
  const [abierta, setAbierta] = useState(true);
  const [otra, setOtra] = useState(false);
  const adentro = <button type="button" onClick={() => { setAbierta(false); setOtra(true); haciendo(); }}>Hacer algo</button>;
  return (
    <>
      <button type="button" onClick={() => setAbierta(true)}>Abrir</button>
      {abierta && (acciones ? <HojaAcciones etiqueta="Prueba" onCancelar={() => setAbierta(false)}>{adentro}</HojaAcciones>
        : <Hoja titulo="Prueba" onCerrar={() => setAbierta(false)}><p id="unico">Contenido</p>{adentro}</Hoja>)}
      {otra && <Hoja titulo="La que sigue" onCerrar={() => setOtra(false)}>Sigue</Hoja>}
    </>
  );
}
const copias = () => [...document.querySelectorAll<HTMLElement>('.saliendo')];
const hacer = (f: () => void) => act(async () => { f(); });
const arrastrar = (hasta: number) => {
  const a = document.querySelector('.hoja-arrastre')!;
  fireEvent.pointerDown(a, { clientY: 0, pointerId: 1 });
  fireEvent.pointerMove(a, { clientY: hasta, pointerId: 1 });
  fireEvent.pointerUp(a, { clientY: hasta, pointerId: 1 });
};
// jsdom no trae PointerEvent: sin esto los toques llegan sin su posición.
beforeEach(() => { vi.stubGlobal('PointerEvent', class extends MouseEvent {}); });

describe('la hoja baja al cerrarse, igual por cualquier camino', () => {
  it.each([
    ['con «Listo»', () => fireEvent.click(screen.getByRole('button', { name: 'Listo' }))],
    ['tocando afuera', () => fireEvent.click(document.querySelector('.capa-hoja')!)],
    ['con Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
    ['arrastrándola', () => arrastrar(140)],
  ])('%s', async (_n, cerrar) => {
    render(<Prueba />);
    await hacer(cerrar);
    // Ya está cerrada: lo que baja es una copia que no se puede tocar ni leer, y se va sola.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(copias()).toHaveLength(1);
    const [c] = copias();
    expect(c.getAttribute('aria-hidden')).toBe('true');
    expect(c.inert).toBe(true);
    expect(c.querySelector('[id]')).toBeNull();
    await hacer(() => vi.advanceTimersByTime(230));
    expect(copias()).toHaveLength(0);
  });

  it('arrastrada baja desde donde la soltó el dedo; si la soltó cerca, vuelve a su puesto', async () => {
    render(<Prueba />);
    await hacer(() => arrastrar(60));
    expect(screen.getByRole('dialog').style.transform).toBe('');
    await hacer(() => arrastrar(140));
    expect((copias()[0].firstElementChild as HTMLElement).style.transform).toBe('translateY(140px)');
  });

  it.each([false, true])('lo que la hoja manda a hacer no espera, aunque abra otra hoja (de acciones: %s)', async (acciones) => {
    haciendo.mockClear();
    render(<Prueba acciones={acciones} />);
    await hacer(() => fireEvent.click(screen.getByRole('button', { name: 'Hacer algo' })));
    expect(haciendo).toHaveBeenCalledOnce();
    expect(screen.getByRole('dialog', { name: 'La que sigue' })).toBeTruthy();
    expect(copias()).toHaveLength(1);
  });

  it('abrirla otra vez de inmediato da una hoja nueva, no la que va bajando', async () => {
    render(<Prueba />);
    await hacer(() => fireEvent.keyDown(window, { key: 'Escape' }));
    await hacer(() => fireEvent.click(screen.getByRole('button', { name: 'Abrir' })));
    await hacer(() => vi.advanceTimersByTime(230));
    expect(screen.getByRole('dialog', { name: 'Prueba' })).toBeTruthy();
    expect(copias()).toHaveLength(0);
  });

  it('con menos movimiento se quita de una vez', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }));
    render(<Prueba />);
    await hacer(() => fireEvent.keyDown(window, { key: 'Escape' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(copias()).toHaveLength(0);
  });

  it('al abrirse no deja copias (en desarrollo React la monta dos veces)', async () => {
    render(<StrictMode><Prueba /></StrictMode>);
    await hacer(() => undefined);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(copias()).toHaveLength(0);
  });
});
