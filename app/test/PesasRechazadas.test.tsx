import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PesasRechazadas } from '../src/componentes/PesasRechazadas.js';
import { colaEnMemoria, type PesaPendiente } from '../src/manga/cola.js';

const rechazada = (): PesaPendiente => ({
  clave: 'k1', usuarioId: 'u-1', empresaId: 'e-1', zonaId: 'z1', zonaNombre: 'Bajo 1', fecha: '2026-11-25', creada: 'x',
  lineas: [{ arete: '101', pesoKg: 324 }, { arete: '999', pesoKg: 300 }, { arete: '102', pesoKg: 262 }],
  error: 'No se guardó la pesa: 999 no están en Bajo 1.', desconocidos: ['999'],
});
afterEach(cleanup);

describe('pesas rechazadas', () => {
  it('muestra los kilos y se reenvía sin el arete que no está', async () => {
    const cola = colaEnMemoria();
    await cola.guardar(rechazada());
    const onCambio = vi.fn();
    render(<PesasRechazadas cola={cola} pesas={await cola.pendientes()} onCambio={onCambio} />);
    expect(screen.getByText(/Pesa de Bajo 1 del 25\/11\/2026 no se guardó/)).toBeTruthy();
    expect(screen.getByText('101: 324 kg · 999: 300 kg · 102: 262 kg')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Mandar sin 999' }));
    await waitFor(() => expect(onCambio).toHaveBeenCalled());
    const [p] = await cola.pendientes();
    expect(p.lineas.map((l) => l.arete)).toEqual(['101', '102']);
    expect(p.error).toBeUndefined();
  });

  it('los kilos con decimales van con coma', async () => {
    const cola = colaEnMemoria();
    await cola.guardar({ ...rechazada(), lineas: [{ arete: '101', pesoKg: 324.5 }] });
    render(<PesasRechazadas cola={cola} pesas={await cola.pendientes()} onCambio={vi.fn()} />);
    expect(screen.getByText('101: 324,5 kg')).toBeTruthy();
  });

  it('descartar la quita del teléfono', async () => {
    const cola = colaEnMemoria();
    await cola.guardar(rechazada());
    const onCambio = vi.fn();
    render(<PesasRechazadas cola={cola} pesas={await cola.pendientes()} onCambio={onCambio} />);
    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(onCambio).toHaveBeenCalled());
    expect(await cola.pendientes()).toEqual([]);
  });

  it('avisa si hay pesas de otra persona sin mandar en el teléfono', () => {
    render(<PesasRechazadas cola={colaEnMemoria()} pesas={[]} ajenas={2} onCambio={vi.fn()} />);
    expect(screen.getByText('En este teléfono hay 2 pesas de otra persona sin mandar: se mandan cuando esa persona entre.')).toBeTruthy();
  });
});
