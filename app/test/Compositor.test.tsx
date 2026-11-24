import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Compositor } from '../src/componentes/Compositor.js';

const PDF = () => new File(['%PDF-1.4'], 'factura.pdf', { type: 'application/pdf' });
const respuesta = (estado: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('escribir y adjuntar', () => {
  it('elegir un PDF muestra la ficha y ✕ la quita', async () => {
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={vi.fn()} />);
    await userEvent.upload(screen.getByLabelText('Foto o PDF'), PDF());
    expect(screen.getByText('factura.pdf')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Quitar factura.pdf' }));
    expect(screen.queryByText('factura.pdf')).toBeNull();
  });

  it('si la subida falla, la ficha lo dice y no se manda nada', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(413, { error: 'El archivo pasa de 20 MB.' })));
    const onMandar = vi.fn();
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    await userEvent.upload(screen.getByLabelText('Foto o PDF'), PDF());
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    expect(await screen.findByText('El archivo pasa de 20 MB.')).toBeTruthy();
    expect(onMandar).not.toHaveBeenCalled();
  });

  it('subido: manda el texto, el archivo para el agente y el id del documento', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(201, { id: 'd1', nombre: 'factura.pdf', mime: 'application/pdf' })));
    const onMandar = vi.fn(async () => undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    await userEvent.upload(screen.getByLabelText('Foto o PDF'), PDF());
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(onMandar).toHaveBeenCalled());
    const [m] = onMandar.mock.calls[0] as unknown as [{ partes: { type: string; text?: string; mediaType?: string; filename?: string; data?: string }[]; documentos: { id: string; nombre: string }[] }];
    expect(m.partes[0]).toEqual({ type: 'text', text: 'Le mando este documento.' });
    expect(m.partes[1]).toMatchObject({ type: 'file', mediaType: 'application/pdf', filename: 'factura.pdf' });
    expect(m.partes[1].data).toMatch(/^data:application\/pdf;base64,/);
    expect(m.documentos).toEqual([{ id: 'd1', nombre: 'factura.pdf' }]);
    expect(screen.queryByText('factura.pdf')).toBeNull();
  });

  it('solo texto: manda el texto como siempre', async () => {
    const onMandar = vi.fn(async () => undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    await userEvent.type(screen.getByLabelText('Mensaje'), '¿cuántas pacas quedan?');
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(onMandar).toHaveBeenCalledWith({ partes: [{ type: 'text', text: '¿cuántas pacas quedan?' }], documentos: [] }));
  });
});
