import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mensajeGuardado, ReciboDeTarjeta, TarjetaYRecibo } from '../src/componentes/Recibo.js';

afterEach(cleanup);

const interaction = { status: 'settled', outcome: 'accepted', request: { kind: 'approval' } };
const bien = { state: 'completed', interaction, output: { mensaje: 'Pesa guardada: 8 animales.' } };

describe('el recibo dice «Guardado» solo cuando de verdad quedó en la finca', () => {
  it('la persona tocó Guardar y el servidor contestó bien', () => expect(mensajeGuardado(bien)).toBe('Pesa guardada: 8 animales.'));

  it.each([
    ['una consulta, que no pide confirmar', { ...bien, interaction: undefined }],
    ['la persona no quiso guardar', { ...bien, state: 'rejected', interaction: { ...interaction, outcome: 'declined' } }],
    ['todavía espera el botón', { ...bien, state: 'approval', interaction: { status: 'open', request: { kind: 'approval' } } }],
    ['la herramienta falló', { ...bien, state: 'failed' }],
    ['el servidor contestó con error', { ...bien, output: { isError: true, content: [{ type: 'text', text: 'No se guardó nada.' }] } }],
    ['no se sabe qué contestó', { ...bien, output: { ok: true } }],
  ])('%s: no hay recibo', (_, parte) => expect(mensajeGuardado(parte)).toBeNull());

  it('usa el mismo título de la tarjeta, y borrar no dice «Guardado»', () => {
    render(<ReciboDeTarjeta nombre="finca__registrar_tratamiento" datos={{ aplicaciones: [{ aretes: ['D09'], productos: [{ producto: 'Ivermectina' }] }] }} mensaje="Listo." />);
    expect(screen.getByText('Tratamiento a D09')).toBeTruthy();
    expect(screen.getByText('Guardado. Listo.')).toBeTruthy();
    cleanup();
    render(<ReciboDeTarjeta nombre="finca__eliminar_registro" datos={{ tabla: 'gastos', id: 'x' }} mensaje="Gasto borrado." />);
    expect(screen.getByText('Borrar este gasto')).toBeTruthy();
    expect(screen.getByText('Borrado. Gasto borrado.')).toBeTruthy();
  });
});

describe('la tarjeta se encoge hasta ser su recibo', () => {
  it('desde lo que medía la tarjeta, y solo si estaba en esta pantalla', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320);
    const recibo = <ReciboDeTarjeta nombre="finca__registrar_gasto" datos={{}} mensaje="Listo." />;
    const { container, rerender } = render(<TarjetaYRecibo tarjeta={<section>Tarjeta</section>} />);
    expect(container.querySelector('.recibo')).toBeNull();
    rerender(<TarjetaYRecibo recibo={recibo} />);
    const caja = container.querySelector<HTMLElement>('.recien-guardado')!;
    expect(caja.style.getPropertyValue('--alto-tarjeta')).toBe('320px');
    expect(caja.querySelector('.recibo')).toBeTruthy();
    cleanup();
    // Al volver a la conversación el recibo ya estaba: sale quieto.
    expect(render(<TarjetaYRecibo recibo={recibo} />).container.querySelector('.recien-guardado')).toBeNull();
    vi.restoreAllMocks();
  });
});
