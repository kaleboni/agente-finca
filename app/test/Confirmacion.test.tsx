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

  it('el peso de venta y los días de aviso se leen en palabras de la finca', () => {
    render(<Confirmacion titulo="configurar peso venta" datos={{ pesoKg: 450, tipo: 'Novilla', avisoDias: 20 }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByText('peso (kg)')).toBeTruthy();
    expect(screen.getByText('avisar con (días de anticipación)')).toBeTruthy();
    cleanup();
    render(<Confirmacion titulo="preparar planilla" datos={{ lineas: [{ empleado: 'Juan', dias: 12 }] }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    // `dias` en la planilla son días trabajados: no lleva la etiqueta del aviso.
    expect(screen.getByRole('table').textContent).toContain('dias');
    expect(screen.getByRole('table').textContent).not.toContain('avisar');
  });

  it('el retiro y el motivo del dueño se leen en palabras de la finca', () => {
    render(<Confirmacion titulo="crear lote venta" datos={{ motivoRetiro: 'El comprador lo engorda dos meses', productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }}
      onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByText('vender en retiro: motivo')).toBeTruthy();
    expect(screen.getByText('El comprador lo engorda dos meses')).toBeTruthy();
    expect(screen.getByRole('table').textContent).toContain('retiro carne (días)');
  });

  it('registrar tratamiento: cada producto muestra sus días de retiro (lo que decide cuándo se puede vender)', () => {
    render(<Confirmacion titulo="registrar tratamiento" datos={{ fecha: '2026-12-18', aplicaciones: [
      { aretes: ['D03'], productos: [{ producto: 'Ivermectina', cantidad: 6, unidad: 'cc', retiroDias: 35 }, { producto: 'Vitamina', cantidad: 10, retiroDias: 0 }, { producto: 'Spray' }] },
    ] }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    const tabla = screen.getByRole('table').textContent ?? '';
    expect(tabla).toContain('Ivermectina 6 cc · retiro 35 días');
    expect(tabla).toContain('Vitamina 10 cc · sin retiro');
    expect(tabla).toContain('Spray');
  });

  it('el documento adjunto se dice en palabras, sin su código (arriba y dentro de una tabla)', () => {
    const DOC = '0f3c9a2e-5b1d-4c7e-9a10-2b6f8d4e1c33';
    const { container } = render(<Confirmacion titulo="registrar compra" datos={{
      fecha: '2026-12-18', documentoId: DOC, entradas: [{ insumo: 'Pacas', cantidad: 40, documentoId: DOC }],
    }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(container.textContent).not.toContain(DOC);
    expect(container.textContent).not.toMatch(/documento id/);
    expect(screen.getAllByText('factura o foto')).toHaveLength(2);
    expect(screen.getAllByText('queda adjunta')).toHaveLength(2);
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
