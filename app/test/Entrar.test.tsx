import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ElegirFinca } from '../src/componentes/ElegirFinca.js';
import { Entrar } from '../src/componentes/Entrar.js';

const respuesta = (estado: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('pantalla de entrar', () => {
  it('muestra el error de la API y no avanza', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(401, { error: 'No hay un usuario con ese correo.' })));
    const onEntrar = vi.fn();
    render(<Entrar onEntrar={onEntrar} />);
    await userEvent.type(screen.getByLabelText('Correo'), 'nadie@demo.local');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('No hay un usuario con ese correo.');
    expect(onEntrar).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Correo').getAttribute('aria-invalid')).toBe('true');
    // Al corregir se quita el rojo.
    await userEvent.type(screen.getByLabelText('Correo'), 'x');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Correo').getAttribute('aria-invalid')).toBe('false');
  });

  it('el error se pone a la vista: con el teclado abierto quedaba cortado abajo', async () => {
    const aLaVista = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(401, { error: 'No conozco ese correo.' })));
    Element.prototype.scrollIntoView = function (this: Element, ...a) { aLaVista(this.getAttribute('role'), ...a); };
    try {
      render(<Entrar onEntrar={vi.fn()} />);
      await userEvent.type(screen.getByLabelText('Correo'), 'nadie@demo.local');
      expect(aLaVista).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
      await screen.findByRole('alert');
      expect(aLaVista).toHaveBeenCalledWith('alert', { block: 'center' });
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('la clave va tapada y se puede ver lo escrito', async () => {
    render(<Entrar onEntrar={vi.fn()} />);
    const clave = screen.getByLabelText('Clave') as HTMLInputElement;
    expect(clave.type).toBe('password');
    await userEvent.click(screen.getByRole('button', { name: 'Ver lo escrito' }));
    expect(clave.type).toBe('text');
    await userEvent.click(screen.getByRole('button', { name: 'Esconder lo escrito' }));
    expect(clave.type).toBe('password');
  });

  it('con un correo bueno, entra', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, { token: 'tok', usuarioId: 'u-1' })));
    const onEntrar = vi.fn();
    render(<Entrar onEntrar={onEntrar} />);
    await userEvent.type(screen.getByLabelText('Correo'), 'dueno@demo.local');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await waitFor(() => expect(onEntrar).toHaveBeenCalledWith({ token: 'tok', email: 'dueno@demo.local', usuarioId: 'u-1' }));
  });

  it('en desarrollo dice que la clave no se usa', () => {
    render(<Entrar onEntrar={vi.fn()} />);
    expect(screen.getByText(/la clave no se usa/i)).toBeTruthy();
  });
});

describe('elegir finca', () => {
  const sesion = { token: 'tok', email: 'a@b.c', usuarioId: 'u-1' };
  beforeEach(() => {
    localStorage.setItem('finca.sesion', JSON.stringify(sesion));
  });

  it('con una sola finca, entra directo sin mostrar la lista', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, { usuarioId: 'u-1', empresas: [{ empresaId: 'e-1', nombre: 'BIV', rol: 'dueno' }] })));
    const onElegir = vi.fn();
    render(<ElegirFinca sesion={sesion} onElegir={onElegir} />);
    await waitFor(() => expect(onElegir).toHaveBeenCalledWith({ empresaId: 'e-1', nombre: 'BIV', rol: 'dueno' }));
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('con varias, muestra la lista con el puesto', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, { usuarioId: 'u-1', empresas: [
      { empresaId: 'e-1', nombre: 'BIV', rol: 'dueno' }, { empresaId: 'e-2', nombre: 'La Otra', rol: 'contador' },
    ] })));
    const onElegir = vi.fn();
    render(<ElegirFinca sesion={sesion} onElegir={onElegir} />);
    await userEvent.click(await screen.findByRole('button', { name: /La Otra.*contador/ }));
    expect(onElegir).toHaveBeenCalledWith({ empresaId: 'e-2', nombre: 'La Otra', rol: 'contador' });
  });

  it('pregunta las fincas con el token vigente, no con el de cuando entró', async () => {
    localStorage.setItem('finca.sesion', JSON.stringify({ ...sesion, token: 'tok-nuevo' }));
    const f = vi.fn(async () => respuesta(200, { usuarioId: 'u-1', empresas: [{ empresaId: 'e-1', nombre: 'BIV', rol: 'dueno' }] }));
    vi.stubGlobal('fetch', f);
    render(<ElegirFinca sesion={{ ...sesion, token: 'tok-viejo' }} onElegir={vi.fn()} />);
    await waitFor(() => expect(f).toHaveBeenCalled());
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ Authorization: 'Bearer tok-nuevo' });
  });

  it('si no se pudieron traer, deja intentar de nuevo', async () => {
    let falla = true;
    vi.stubGlobal('fetch', vi.fn(async () => (falla ? respuesta(500, { error: 'Algo falló.' }) : respuesta(200, { usuarioId: 'u-1', empresas: [{ empresaId: 'e-1', nombre: 'BIV', rol: 'dueno' }] }))));
    const onElegir = vi.fn();
    render(<ElegirFinca sesion={sesion} onElegir={onElegir} />);
    falla = Boolean(await screen.findByRole('alert')) && false;
    await userEvent.click(screen.getByRole('button', { name: 'Intentar de nuevo' }));
    await waitFor(() => expect(onElegir).toHaveBeenCalled());
  });

  it('sin fincas, lo dice', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuesta(200, { usuarioId: 'u-1', empresas: [] })));
    render(<ElegirFinca sesion={sesion} onElegir={vi.fn()} />);
    expect(await screen.findByText(/no tiene ninguna finca/i)).toBeTruthy();
  });
});
