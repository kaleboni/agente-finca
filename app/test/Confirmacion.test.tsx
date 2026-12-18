import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Confirmacion, nombreLegible } from '../src/componentes/Confirmacion.js';

afterEach(cleanup);

describe('tarjeta de confirmación', () => {
  it('muestra cada dato como una fila', () => {
    render(<Confirmacion titulo="registrar pesa" datos={{ arete: 'T1', pesoKg: 300 }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByText('registrar pesa')).toBeTruthy();
    expect(screen.getByText('arete')).toBeTruthy();
    expect(screen.getByText('T1')).toBeTruthy();
    expect(screen.getByText('peso (kg)')).toBeTruthy();
    expect(screen.getByText('300')).toBeTruthy();
  });

  it('el retiro y el motivo del dueño se leen en palabras de la finca', () => {
    render(<Confirmacion titulo="crear lote venta" datos={{ motivoRetiro: 'El comprador lo engorda dos meses', productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }}
      onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByText('vender en retiro: motivo')).toBeTruthy();
    expect(screen.getByText('El comprador lo engorda dos meses')).toBeTruthy();
    expect(screen.getByRole('table').textContent).toContain('retiro carne (días)');
  });

  it('un arreglo de objetos va como tabla', () => {
    render(<Confirmacion titulo="registrar pesa" datos={{ fecha: '2026-11-24', pesos: [{ arete: 'T1', kg: 300 }, { arete: 'T2', kg: 315 }] }}
      onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    const tabla = screen.getByRole('table');
    expect(tabla.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(tabla.textContent).toContain('T2');
    expect(tabla.textContent).toContain('315');
  });

  it('Confirmar llama onConfirmar', async () => {
    const onConfirmar = vi.fn();
    render(<Confirmacion titulo="x" datos={{ a: 1 }} onConfirmar={onConfirmar} onCorregir={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(onConfirmar).toHaveBeenCalledOnce();
  });

  it('Corregir pide el texto y lo manda', async () => {
    const onCorregir = vi.fn();
    render(<Confirmacion titulo="x" datos={{ pesoKg: 300 }} onConfirmar={vi.fn()} onCorregir={onCorregir} />);
    await userEvent.click(screen.getByRole('button', { name: 'Corregir' }));
    await userEvent.type(screen.getByLabelText('¿Qué hay que corregir?'), 'era 320 kg');
    await userEvent.click(screen.getByRole('button', { name: 'Mandar corrección' }));
    expect(onCorregir).toHaveBeenCalledWith('era 320 kg');
  });

  it('nombres de herramientas legibles', () => {
    expect(nombreLegible('registrar_compra')).toBe('registrar compra');
    expect(nombreLegible('finca__mover_animales')).toBe('mover animales');
  });
});
