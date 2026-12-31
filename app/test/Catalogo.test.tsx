import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Catalogo } from '../src/componentes/Catalogo.js';
import { documentoDeSalida } from '../src/documentos/api.js';

const json = (estado: number, cuerpo?: unknown) => new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } });
const doc = (id: string, nombre: string, extra: Record<string, unknown> = {}) => ({
  id, nombre, tipo: 'foto', origen: 'subido', mime: 'image/jpeg', tamano: 2048, creadoEn: '2026-11-24T15:00:00Z', subidoPor: 'u-1',
  propio: true, recibido: false, conMiniatura: true, conversacion: null, ...extra,
});

let pedidos: { url: string; metodo: string; cuerpo?: string }[] = [];
function servidor(rutas: (url: string, metodo: string) => Response | undefined) {
  pedidos = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    pedidos.push({ url, metodo: init?.method ?? 'GET', cuerpo: typeof init?.body === 'string' ? init.body : undefined });
    return rutas(url, init?.method ?? 'GET') ?? json(404, { error: 'no' });
  }));
}

beforeEach(() => {
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
  vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const abrir = () => render(<Catalogo empresaId="e-1" onCerrar={vi.fn()} onUsarEnChat={vi.fn()} />);

describe('catálogo', () => {
  it('la pestaña Fotos pide sus documentos y muestra las miniaturas', async () => {
    servidor((url) => {
      if (url.startsWith('/api/documentos?')) return json(200, { documentos: [doc('d1', 'potrero.jpg')] });
      if (url === '/api/documentos/d1/miniatura') return new Response(new Blob(['x'], { type: 'image/jpeg' }));
      return undefined;
    });
    abrir();
    await userEvent.click(screen.getByRole('tab', { name: 'Fotos' }));
    await waitFor(() => expect(pedidos.some((p) => p.url === '/api/documentos?pestana=fotos')).toBe(true));
    expect(await screen.findByAltText('potrero.jpg')).toBeTruthy();
  });

  it('agrupa por mes y dice la clase de archivo', async () => {
    servidor((url) => (url.startsWith('/api/documentos?') ? json(200, { documentos: [
      doc('a', 'factura.pdf', { tipo: 'factura_compra', mime: 'application/pdf', creadoEn: '2025-12-29T15:00:00Z' }),
      doc('b', 'carpeta.xlsx', { tipo: 'reporte', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', creadoEn: '2025-11-30T15:00:00Z' }),
    ] }) : undefined));
    abrir();
    expect((await screen.findByRole('region', { name: 'Diciembre 2025' })).textContent).toContain('Factura de compra · 29 dic 2025 · PDF');
    expect(screen.getByRole('region', { name: 'Noviembre 2025' }).textContent).toContain('Reporte · 30 nov 2025 · Excel');
  });

  it('si no se pudo traer lo dice y deja intentar de nuevo; vacío dice cómo llega algo ahí', async () => {
    let falla = true;
    servidor((url) => (url.startsWith('/api/documentos?') ? (falla ? json(500, { error: 'El servicio no contestó.' }) : json(200, { documentos: [] })) : undefined));
    abrir();
    expect((await screen.findByRole('alert')).textContent).toContain('El servicio no contestó.');
    falla = false;
    await userEvent.click(screen.getByRole('button', { name: 'Intentar de nuevo' }));
    expect(await screen.findByRole('heading', { name: 'Aquí van sus papeles' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('buscar manda el texto', async () => {
    servidor((url) => (url.startsWith('/api/documentos?') ? json(200, { documentos: [] }) : undefined));
    abrir();
    await userEvent.type(screen.getByLabelText('Buscar'), 'factura');
    await waitFor(() => expect(pedidos.some((p) => p.url.includes('texto=factura'))).toBe(true));
  });

  it('mandar a otro miembro; si no puede ver ese tipo, lo dice', async () => {
    servidor((url, metodo) => {
      if (url.startsWith('/api/documentos?')) return json(200, { documentos: [doc('d2', 'factura.pdf', { tipo: 'factura_compra', mime: 'application/pdf', conMiniatura: false })] });
      if (url === '/api/documentos/d2') return json(200, { ...doc('d2', 'factura.pdf', { mime: 'application/pdf' }), vinculos: [{ tabla: 'compras', id: 'c1', texto: 'Compra en Cañas del 23/11/2026' }], envios: [], nota: null });
      if (url === '/api/documentos/d2/archivo') return new Response(new Blob(['%PDF'], { type: 'application/pdf' }));
      if (url === '/api/miembros') return json(200, { miembros: [{ usuarioId: 'u-3', email: 'contador@demo.local', rol: 'contador' }, { usuarioId: 'u-4', email: 'peon@demo.local', rol: 'peon' }] });
      if (url === '/api/documentos/d2/enviar' && metodo === 'POST') {
        return pedidos.at(-1)!.cuerpo!.includes('u-4') ? json(403, { error: 'Esa persona no puede ver ese tipo de documento.' }) : json(204);
      }
      return undefined;
    });
    abrir();
    await userEvent.click(await screen.findByRole('button', { name: /factura\.pdf/ }));
    expect(await screen.findByText('Compra en Cañas del 23/11/2026')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Mandar a…' }));
    await userEvent.click(await screen.findByRole('button', { name: /contador@demo\.local/ }));
    await waitFor(() => expect(pedidos.some((p) => p.url === '/api/documentos/d2/enviar' && p.cuerpo === JSON.stringify({ usuarioId: 'u-3' }))).toBe(true));
    expect(await screen.findByText(/Mandado a contador@demo\.local/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Mandar a…' }));
    await userEvent.click(await screen.findByRole('button', { name: /peon@demo\.local/ }));
    expect(await screen.findByText('Esa persona no puede ver ese tipo de documento.')).toBeTruthy();
  });
});

describe('volver de un archivo', () => {
  const nombres = Array.from({ length: 30 }, (_, i) => `f${i}.pdf`);
  async function conLista(tipo: Record<string, unknown> = { mime: 'application/pdf', conMiniatura: false }) {
    let borrado = '';
    servidor((url, metodo) => {
      if (url.startsWith('/api/documentos?')) return json(200, { documentos: nombres.filter((n) => n !== borrado).map((n) => doc(n, n, tipo)) });
      const id = /^\/api\/documentos\/([^/]+)$/.exec(url)?.[1];
      if (id && metodo === 'DELETE') { borrado = id; return new Response(null, { status: 204 }); }
      if (id) return json(200, { ...doc(id, id, tipo), vinculos: [], envios: [], nota: null });
      return new Response(new Blob(['x']));
    });
    const { container } = render(<div className="capa-catalogo"><Catalogo empresaId="e-1" onCerrar={vi.fn()} onUsarEnChat={vi.fn()} /></div>);
    await screen.findAllByRole('button', { name: /f20\.pdf/ });
    return container.querySelector<HTMLElement>('.capa-catalogo')!;
  }

  it('el archivo abre arriba y al volver la lista sigue donde estaba, en la misma fila', async () => {
    const capa = await conLista();
    capa.scrollTop = 1240;
    await userEvent.click(screen.getByRole('button', { name: /f20\.pdf/ }));
    expect(screen.getByRole('region', { name: 'f20.pdf' })).toBeTruthy();
    expect(capa.scrollTop).toBe(0);
    capa.scrollTop = 90;
    await userEvent.click(screen.getByRole('button', { name: 'Volver a Documentos' }));
    expect(capa.scrollTop).toBe(1240);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /f20\.pdf/ }));
    // Y otra vez, desde otro lugar.
    capa.scrollTop = 300;
    await userEvent.click(screen.getByRole('button', { name: /f5\.pdf/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Volver a Documentos' }));
    expect(capa.scrollTop).toBe(300);
  });

  it('en Fotos también', async () => {
    const capa = await conLista();
    await userEvent.click(screen.getByRole('tab', { name: 'Fotos' }));
    await userEvent.click((await screen.findAllByRole('button', { name: 'Abrir f12.pdf' }))[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Volver a Documentos' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Abrir f12.pdf' }));
  });

  it('al borrar uno se vuelve al mismo lugar y ese ya no sale', async () => {
    const capa = await conLista();
    capa.scrollTop = 700;
    await userEvent.click(screen.getByRole('button', { name: /f12\.pdf/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Borrar documento' }));
    await userEvent.click(screen.getByRole('button', { name: 'Borrar f12.pdf' }));
    await screen.findByRole('button', { name: /f13\.pdf/ });
    expect(capa.scrollTop).toBe(700);
    expect(screen.queryByRole('button', { name: /f12\.pdf/ })).toBeNull();
  });
});

describe('borrar un documento', () => {
  const abrirVisor = async () => {
    servidor((url, metodo) => {
      if (url.startsWith('/api/documentos?')) return json(200, { documentos: [doc('d3', 'viejo.pdf', { mime: 'application/pdf', conMiniatura: false })] });
      if (url === '/api/documentos/d3' && metodo === 'DELETE') return new Response(null, { status: 204 });
      if (url === '/api/documentos/d3') return json(200, { ...doc('d3', 'viejo.pdf', { mime: 'application/pdf' }), vinculos: [], envios: [], nota: null });
      if (url === '/api/documentos/d3/archivo') return new Response(new Blob(['%PDF'], { type: 'application/pdf' }));
      return undefined;
    });
    abrir();
    await userEvent.click(await screen.findByRole('button', { name: /viejo\.pdf/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Borrar documento' }));
  };
  const borrados = () => pedidos.filter((p) => p.metodo === 'DELETE').length;

  it('la pregunta sale encima de la pantalla, no al final de la página', async () => {
    await abrirVisor();
    const hoja = screen.getByRole('alertdialog', { name: 'Borrar documento' });
    expect(hoja.closest('.capa-hoja')?.parentElement).toBe(document.body);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }));
    expect(borrados()).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Borrar viejo.pdf' }));
    await waitFor(() => expect(borrados()).toBe(1));
  });

  it('va solo y de último, lejos de Descargar, Compartir y Mandar a…', async () => {
    await abrirVisor();
    const visor = screen.getByRole('region', { name: 'viejo.pdf' });
    expect(visor.querySelector('.herramientas')!.textContent).toBe('DescargarCompartirMandar a…');
    expect([...visor.querySelectorAll('button')].at(-1)!.textContent).toBe('Borrar documento');
  });

  it('Cancelar, tocar afuera o Escape la quitan sin borrar nada', async () => {
    await abrirVisor();
    const cerrar = [
      () => userEvent.click(screen.getByRole('button', { name: 'Cancelar' })),
      () => userEvent.click(document.querySelector('.capa-hoja:not(.saliendo)')!),
      () => userEvent.keyboard('{Escape}'),
    ];
    for (const c of cerrar) {
      if (!screen.queryByRole('alertdialog')) await userEvent.click(screen.getByRole('button', { name: 'Borrar documento' }));
      await c();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Borrar documento' }));
    }
    expect(borrados()).toBe(0);
  });
});

describe('factura electrónica (XML de Hacienda)', () => {
  const xml = doc('x1', 'FE-123.xml', { tipo: 'factura_gasto', mime: 'application/xml', conMiniatura: false });
  const hacienda = {
    clase: 'comprobante', tipo: 'Factura electrónica', consecutivo: '00100001010000000123', fecha: '2026-11-20', emisor: 'Agroveterinaria La Prueba S.A.',
    moneda: 'USD', total: 113, totalCrc: 57206.25, lineas: [{ numero: 1, descripcion: 'Bomba de mochila', cantidad: 1, unidad: 'Unid', total: 113 }],
    estadoHacienda: 'aceptado', detalleHacienda: null, registrada: null,
  };

  it('se ve como factura (líneas, total en colones, Hacienda) y al chat pasa marcada como XML', async () => {
    servidor((url) => {
      if (url.startsWith('/api/documentos?')) return json(200, { documentos: [xml] });
      if (url === '/api/documentos/x1') return json(200, { ...xml, vinculos: [], envios: [], nota: null, hacienda });
      if (url === '/api/documentos/x1/archivo') return new Response(new Blob(['<x/>'], { type: 'application/xml' }));
      return undefined;
    });
    const onUsarEnChat = vi.fn();
    render(<Catalogo empresaId="e-1" onCerrar={vi.fn()} onUsarEnChat={onUsarEnChat} />);
    const fila = await screen.findByRole('button', { name: /FE-123\.xml/ });
    expect(fila.querySelector('.icono-doc:not(.gris) svg')).not.toBeNull();
    await userEvent.click(fila);
    expect(await screen.findByText('Bomba de mochila')).toBeTruthy();
    expect(screen.getByText(/00100001010000000123/)).toBeTruthy();
    expect(screen.getByText('Agroveterinaria La Prueba S.A.')).toBeTruthy();
    expect(screen.getByLabelText(/^Total:/).textContent).toMatch(/113/);
    expect(screen.getByText(/^Son/).textContent).toMatch(/57\s?206,25/);
    expect(screen.getByText('Aceptada por Hacienda')).toBeTruthy();
    expect(screen.getByText('Sin registrar')).toBeTruthy();
    expect(screen.getByText(/Todavía no está registrada/)).toBeTruthy();
    expect(screen.queryByText('Este archivo se abre al descargarlo.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Usar en el chat' }));
    expect(onUsarEnChat).toHaveBeenCalledWith({ id: 'x1', nombre: 'FE-123.xml', xml: true });
  });

  it('ya registrada: lo dice con la fecha y qué se registró', async () => {
    servidor((url) => {
      if (url.startsWith('/api/documentos?')) return json(200, { documentos: [xml] });
      if (url === '/api/documentos/x1') return json(200, { ...xml, vinculos: [], envios: [], nota: null, hacienda: { ...hacienda, moneda: 'CRC', registrada: { el: '20/12/2026', como: '1 gasto' } } });
      if (url === '/api/documentos/x1/archivo') return new Response(new Blob(['<x/>'], { type: 'application/xml' }));
      return undefined;
    });
    abrir();
    await userEvent.click(await screen.findByRole('button', { name: /FE-123\.xml/ }));
    expect(await screen.findByText('Registrada el 20/12/2026 (1 gasto).')).toBeTruthy();
  });
});

describe('documento en la salida de una herramienta', () => {
  it('encuentra documentoId hasta tres niveles', () => {
    expect(documentoDeSalida({ structuredContent: { documentoId: 'd1', nombre: 'x.xlsx' } })).toEqual({ documentoId: 'd1', nombre: 'x.xlsx' });
    expect(documentoDeSalida({ documentoId: 'd2', nombre: 'y.pdf' })).toEqual({ documentoId: 'd2', nombre: 'y.pdf' });
    expect(documentoDeSalida({ a: 1 })).toBeNull();
    expect(documentoDeSalida({ structuredContent: { documentoId: null } })).toBeNull();
    expect(documentoDeSalida('texto')).toBeNull();
  });
});
