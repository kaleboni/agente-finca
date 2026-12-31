import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Compositor } from '../src/componentes/Compositor.js';

const PDF = () => new File(['%PDF-1.4'], 'factura.pdf', { type: 'application/pdf' });
const respuesta = (estado: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } });

/**
 * Elegir archivos como en el navegador de verdad: la lista de `input.files` es la misma que se vacía cuando el código
 * borra `input.value` (userEvent.upload no lo imita, por eso no veía el error de los adjuntos perdidos).
 */
function elegir(input: HTMLElement, archivos: File[]) {
  const lista: File[] = [...archivos];
  Object.defineProperty(input, 'files', { configurable: true, get: () => lista });
  Object.defineProperty(input, 'value', {
    configurable: true,
    get: () => (lista.length ? `C:\\fakepath\\${lista[0].name}` : ''),
    set: (v: string) => { if (v === '') lista.length = 0; },
  });
  fireEvent.change(input);
}

beforeEach(() => {
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('la tecla Enter', () => {
  it('baja de línea y no manda; el botón manda el mensaje con sus líneas', async () => {
    const onMandar = vi.fn(async () => undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    const campo = screen.getByLabelText('Mensaje') as HTMLTextAreaElement;
    await userEvent.type(campo, 'Pesé la 12{Enter}y la 15');
    expect(campo.value).toBe('Pesé la 12\ny la 15');
    expect(onMandar).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(onMandar).toHaveBeenCalledWith({ partes: [{ type: 'text', text: 'Pesé la 12\ny la 15' }], documentos: [] }));
  });

  it.each(['Control', 'Meta'])('%s+Enter manda (atajo de la computadora)', async (tecla) => {
    const onMandar = vi.fn(async () => undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    await userEvent.type(screen.getByLabelText('Mensaje'), `Hola{${tecla}>}{Enter}{/${tecla}}`);
    await waitFor(() => expect(onMandar).toHaveBeenCalledTimes(1));
    expect(onMandar).toHaveBeenCalledWith({ partes: [{ type: 'text', text: 'Hola' }], documentos: [] });
  });
});

describe('el botón de la derecha', () => {
  it('es el mismo botón, con un solo dibujo a la vista: micrófono, detener o mandar', async () => {
    class Falso { start() {} stop() { (this as unknown as { onend(): void }).onend(); } abort() {} }
    vi.stubGlobal('SpeechRecognition', Falso);
    vi.stubGlobal('webkitSpeechRecognition', Falso);
    const { container } = render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={vi.fn()} />);
    const aLaVista = () => [...container.querySelectorAll('.dibujos > span')].map((s) => s.className === 'visible');
    const boton = screen.getByRole('button', { name: 'Dictar por voz' });
    expect(aLaVista()).toEqual([true, false, false]);
    await userEvent.click(boton);
    expect(screen.getByRole('button', { name: 'Dejar de dictar' })).toBe(boton);
    expect(aLaVista()).toEqual([false, true, false]);
    await userEvent.click(boton);
    await userEvent.type(screen.getByLabelText('Mensaje'), 'Hola');
    expect(screen.getByRole('button', { name: 'Mandar' })).toBe(boton);
    expect(aLaVista()).toEqual([false, false, true]);
  });
});

describe('escribir y adjuntar', () => {
  it('elegir un PDF muestra la ficha y la equis la quita', async () => {
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={vi.fn()} />);
    await userEvent.upload(screen.getByLabelText('Foto, PDF o XML'), PDF());
    expect(screen.getByText('factura.pdf')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Quitar factura.pdf' }));
    expect(screen.queryByText('factura.pdf')).toBeNull();
  });

  it('escribir primero y adjuntar después: la ficha aparece (antes se perdía sin avisar)', async () => {
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Mensaje'), 'Esta es la factura de la subasta');
    elegir(screen.getByLabelText('Foto, PDF o XML'), [PDF()]);
    expect(screen.getByText('factura.pdf')).toBeTruthy();
  });

  it('un segundo archivo también entra, y la cámara igual', async () => {
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={vi.fn()} />);
    elegir(screen.getByLabelText('Foto, PDF o XML'), [PDF()]);
    elegir(screen.getByLabelText('Foto, PDF o XML'), [new File(['%PDF-1.4'], 'guia.pdf', { type: 'application/pdf' })]);
    elegir(screen.getByLabelText('Cámara'), [new File([new Uint8Array(10)], 'foto.jpg', { type: 'image/jpeg' })]);
    expect(screen.getByText('factura.pdf')).toBeTruthy();
    expect(screen.getByText('guia.pdf')).toBeTruthy();
    expect(screen.getByText('foto.jpg')).toBeTruthy();
  });

  it('si la subida falla, la ficha lo dice y no se manda nada', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(413, { error: 'El archivo pasa de 20 MB.' })));
    const onMandar = vi.fn();
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    await userEvent.upload(screen.getByLabelText('Foto, PDF o XML'), PDF());
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    expect(await screen.findByText('El archivo pasa de 20 MB.')).toBeTruthy();
    expect(onMandar).not.toHaveBeenCalled();
  });

  it('subido: manda el texto, el archivo para el agente y el id del documento', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(201, { id: 'd1', nombre: 'factura.pdf', mime: 'application/pdf' })));
    const onMandar = vi.fn(async () => undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    await userEvent.upload(screen.getByLabelText('Foto, PDF o XML'), PDF());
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

describe('archivos grandes y reintentos', () => {
  it('un PDF de más de 4 MB se guarda en el catálogo pero no se le manda al agente', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(201, { id: 'd9', nombre: 'escaneo.pdf', mime: 'application/pdf' })));
    const onMandar = vi.fn(async () => undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    const grande = new File([new Uint8Array(5 * 1024 * 1024)], 'escaneo.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText('Foto, PDF o XML'), grande);
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(onMandar).toHaveBeenCalled());
    const [m] = onMandar.mock.calls[0] as unknown as [{ partes: { type: string }[]; documentos: { id: string; sinArchivo?: boolean }[] }];
    expect(m.partes.map((p) => p.type)).toEqual(['text']);
    expect(m.documentos).toEqual([{ id: 'd9', nombre: 'escaneo.pdf', sinArchivo: true }]);
  });

  // Vercel no deja pasar más de 4,5 MB por pedido, y el archivo va en base64 (un tercio más): 3,5 MB ya no caben.
  it('un PDF de 3,5 MB tampoco va al agente: en base64 pasaría el límite de Vercel', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(201, { id: 'd8', nombre: 'escaneo.pdf', mime: 'application/pdf' })));
    const onMandar = vi.fn(async () => undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    await userEvent.upload(screen.getByLabelText('Foto, PDF o XML'), new File([new Uint8Array(3.5 * 1024 * 1024)], 'escaneo.pdf', { type: 'application/pdf' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(onMandar).toHaveBeenCalled());
    const [m] = onMandar.mock.calls[0] as unknown as [{ partes: { type: string }[]; documentos: { id: string; sinArchivo?: boolean }[] }];
    expect(m.partes.map((p) => p.type)).toEqual(['text']);
    expect(m.documentos).toEqual([{ id: 'd8', nombre: 'escaneo.pdf', sinArchivo: true }]);
  });

  it('dos PDF de 2 MB: el primero va al agente y el segundo queda solo en el catálogo', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => (n++, respuesta(201, { id: `d${n}`, nombre: `p${n}.pdf`, mime: 'application/pdf' }))));
    const onMandar = vi.fn(async () => undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    const dosMb = (nombre: string) => new File([new Uint8Array(2 * 1024 * 1024)], nombre, { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText('Foto, PDF o XML'), [dosMb('p1.pdf'), dosMb('p2.pdf')]);
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(onMandar).toHaveBeenCalled());
    const [m] = onMandar.mock.calls[0] as unknown as [{ partes: { type: string }[]; documentos: { id: string; sinArchivo?: boolean }[] }];
    expect(m.partes.map((p) => p.type)).toEqual(['text', 'file']);
    expect(m.documentos).toEqual([{ id: 'd1', nombre: 'p1.pdf' }, { id: 'd2', nombre: 'p2.pdf', sinArchivo: true }]);
  });

  it('si falla el envío al agente, reintentar no vuelve a subir el archivo', async () => {
    const f = vi.fn(async () => respuesta(201, { id: 'd1', nombre: 'factura.pdf', mime: 'application/pdf' }));
    vi.stubGlobal('fetch', f);
    const onMandar = vi.fn().mockRejectedValueOnce(new Error('sin señal')).mockResolvedValueOnce(undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    await userEvent.upload(screen.getByLabelText('Foto, PDF o XML'), PDF());
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(onMandar).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/subiendo/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(onMandar).toHaveBeenCalledTimes(2));
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('factura electrónica (XML de Hacienda)', () => {
  it('se sube al catálogo pero no se le manda al modelo como archivo: va marcada para que la lea la herramienta', async () => {
    const fetchMock = vi.fn(async () => respuesta(201, { id: 'x1', nombre: 'FE-123.xml', mime: 'application/xml' }));
    vi.stubGlobal('fetch', fetchMock);
    const onMandar = vi.fn(async () => undefined);
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={onMandar} />);
    // En el celular el XML suele llegar sin tipo: igual se acepta y el MCP decide por los bytes.
    elegir(screen.getByLabelText('Foto, PDF o XML'), [new File(['<?xml version="1.0"?><FacturaElectronica/>'], 'FE-123.xml', { type: '' })]);
    await userEvent.click(screen.getByRole('button', { name: 'Mandar' }));
    await waitFor(() => expect(onMandar).toHaveBeenCalled());
    const [m] = onMandar.mock.calls[0] as unknown as [{ partes: { type: string }[]; documentos: unknown[] }];
    expect(m.partes).toEqual([{ type: 'text', text: 'Le mando este documento.' }]);
    expect(m.documentos).toEqual([{ id: 'x1', nombre: 'FE-123.xml', xml: true }]);
    const fd = (fetchMock.mock.calls[0] as unknown as [string, { body: FormData }])[1].body;
    expect(fd.get('tipo')).toBeNull();
  });

  it('el campo de archivo acepta .xml', () => {
    render(<Compositor empresaId="e-1" deshabilitado={false} onMandar={vi.fn()} />);
    expect(screen.getByLabelText('Foto, PDF o XML').getAttribute('accept')).toMatch(/\.xml/);
  });
});
