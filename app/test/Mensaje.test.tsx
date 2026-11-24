import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Actividad } from '../src/componentes/Actividad.js';
import { Mensaje } from '../src/componentes/Mensaje.js';

afterEach(cleanup);

const tabla = [
  '| Zona | Cabezas | Días |',
  '| --- | --- | --- |',
  '| Estabulado | 18 | 12 |',
  '| Panamá | 0 | 34 |',
].join('\n');

describe('mensaje', () => {
  it('una tabla markdown se ve como tabla, dentro de un contenedor con scroll horizontal', () => {
    const { container } = render(<Mensaje deUsuario={false} partes={[{ type: 'text', id: 'p1', text: `Así están:\n\n${tabla}` }] as never} />);
    const t = container.querySelector('table');
    expect(t).not.toBeNull();
    expect(t!.querySelectorAll('th')).toHaveLength(3);
    const caja = t!.parentElement as HTMLElement;
    expect(caja.className).toContain('tabla-scroll');
    expect(getComputedStyle(caja).overflowX === 'auto' || caja.style.overflowX === 'auto').toBe(true);
  });

  it('el mensaje del usuario va como texto, sin markdown', () => {
    const { container } = render(<Mensaje deUsuario partes={[{ type: 'text', text: '**hola**' }] as never} />);
    expect(container.textContent).toContain('**hola**');
    expect(container.querySelector('strong')).toBeNull();
  });
});

describe('actividad', () => {
  it('dice qué está consultando mientras corre', () => {
    const { container } = render(<Actividad nombre="finca__existencias_insumos" estado="running" />);
    expect(container.textContent).toContain('consultando existencias insumos');
  });

  it('cuando termina no dice nada', () => {
    const { container } = render(<Actividad nombre="existencias_insumos" estado="completed" />);
    expect(container.textContent).toBe('');
  });
});

describe('archivos en el mensaje', () => {
  it('el archivo que mandó el usuario se ve como ficha con su nombre', () => {
    const { container } = render(<Mensaje deUsuario partes={[{ type: 'text', text: 'Le mando la factura' }, { type: 'file', mediaType: 'application/pdf', filename: 'factura.pdf' }] as never} />);
    expect(container.querySelector('.ficha-archivo')?.textContent).toContain('factura.pdf');
  });

  it('un mensaje con solo un archivo también se ve', () => {
    const { container } = render(<Mensaje deUsuario partes={[{ type: 'file', mediaType: 'image/jpeg', filename: 'potrero.jpg' }] as never} />);
    expect(container.textContent).toContain('potrero.jpg');
  });
});
