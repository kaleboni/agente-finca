import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RegistrosRechazados } from '../src/componentes/RegistrosRechazados.js';
import { colaEnMemoria, type PesaPendiente, type RegistroPendiente } from '../src/manga/cola.js';

const rechazada = (): PesaPendiente => ({
  clave: 'k1', usuarioId: 'u-1', empresaId: 'e-1', zonaId: 'z1', zonaNombre: 'Bajo 1', fecha: '2026-11-25', creada: 'x',
  lineas: [{ arete: '101', pesoKg: 324 }, { arete: '999', pesoKg: 300 }, { arete: '102', pesoKg: 262 }],
  error: 'No se guardó la pesa: 999 no están en Bajo 1.', desconocidos: ['999'],
});
const muerte = (): RegistroPendiente => ({
  clave: 'r1', usuarioId: 'u-1', empresaId: 'e-1', creada: 'y', tipo: 'muerte', ocurridoEn: '2026-12-02T06:40:00-06:00',
  datos: { arete: '5561', fecha: '2026-12-02', motivo: 'Culebra' }, resumen: ['Murió el 5561 (Culebra).'],
  error: '5561 no está en finca.',
});
afterEach(cleanup);

describe('pesas rechazadas', () => {
  it('muestra los kilos y se reenvía sin el arete que no está', async () => {
    const cola = colaEnMemoria();
    await cola.guardar(rechazada());
    const onCambio = vi.fn();
    render(<RegistrosRechazados cola={cola} rechazados={await cola.pendientes()} onCambio={onCambio} onCorregir={vi.fn()} />);
    expect(screen.getByText(/Pesa de Bajo 1 del 25\/11\/2026 no se guardó/)).toBeTruthy();
    expect(screen.getByText('101: 324 kg · 999: 300 kg · 102: 262 kg')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Mandar sin 999' }));
    await waitFor(() => expect(onCambio).toHaveBeenCalled());
    const [p] = (await cola.pendientes()) as PesaPendiente[];
    expect(p.lineas.map((l) => l.arete)).toEqual(['101', '102']);
    expect(p.error).toBeUndefined();
  });

  it('los kilos con decimales van con coma', async () => {
    const cola = colaEnMemoria();
    await cola.guardar({ ...rechazada(), lineas: [{ arete: '101', pesoKg: 324.5 }] });
    render(<RegistrosRechazados cola={cola} rechazados={await cola.pendientes()} onCambio={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByText('101: 324,5 kg')).toBeTruthy();
  });

  it('descartar la quita del teléfono', async () => {
    const cola = colaEnMemoria();
    await cola.guardar(rechazada());
    const onCambio = vi.fn();
    render(<RegistrosRechazados cola={cola} rechazados={await cola.pendientes()} onCambio={onCambio} onCorregir={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(onCambio).toHaveBeenCalled());
    expect(await cola.pendientes()).toEqual([]);
  });

  it('avisa si hay registros de otra persona sin mandar en el teléfono', () => {
    render(<RegistrosRechazados cola={colaEnMemoria()} rechazados={[]} ajenas={2} onCambio={vi.fn()} onCorregir={vi.fn()} />);
    const aviso = screen.getByText('En este teléfono hay 2 registros de otra persona sin mandar: se mandan cuando esa persona entre.');
    // Está esperando, no falló: dorado y sin alarma.
    expect(aviso.className).toBe('avisos-manga espera');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('registros del campo rechazados', () => {
  it('muestra qué era, cuándo pasó y el motivo; «Corregir» lo abre para arreglarlo', async () => {
    const cola = colaEnMemoria();
    await cola.guardar(muerte());
    const onCorregir = vi.fn();
    render(<RegistrosRechazados cola={cola} rechazados={await cola.pendientes()} onCambio={vi.fn()} onCorregir={onCorregir} />);
    expect(screen.getByText(/Muerte del 02\/12\/2026 6:40.*no se guardó\./)).toBeTruthy();
    expect(screen.getByText(/5561 no está en finca\./)).toBeTruthy();
    expect(screen.getByText('Murió el 5561 (Culebra).')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Corregir' }));
    expect(onCorregir).toHaveBeenCalledWith(expect.objectContaining({ clave: 'r1', tipo: 'muerte' }));
  });

  it('descartarlo lo quita del teléfono', async () => {
    const cola = colaEnMemoria();
    await cola.guardar(muerte());
    const onCambio = vi.fn();
    render(<RegistrosRechazados cola={cola} rechazados={await cola.pendientes()} onCambio={onCambio} onCorregir={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(onCambio).toHaveBeenCalled());
    expect(await cola.pendientes()).toEqual([]);
  });
});
