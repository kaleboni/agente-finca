import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { claveChat, llamadaVisible } from '../src/componentes/Chat.js';
import { datosDeLlamada } from '../src/componentes/Confirmacion.js';
import { Mensaje } from '../src/componentes/Mensaje.js';
import { salir } from '../src/sesion.js';

afterEach(cleanup);

describe('la tarjeta muestra exactamente lo que se va a ejecutar', () => {
  it('solo desenvuelve si el envoltorio es la única llave', () => {
    expect(datosDeLlamada({ arguments: { arete: 'T1' } })).toEqual({ arete: 'T1' });
    expect(datosDeLlamada({ arguments: { arete: 'T1' }, borrar: true })).toEqual({ arguments: { arete: 'T1' }, borrar: true });
  });

  it('solo desenvuelve eve__tool, y solo con { name, arguments }', () => {
    const parte = (name: string, input: unknown) => ({ type: 'tool', name, kind: 'tool', state: 'approval', input, callId: 'c', label: '' }) as never;
    expect(llamadaVisible(parte('eve__tool', { name: 'finca__mover_animales', arguments: { aretes: ['T1'] } })))
      .toEqual({ nombre: 'finca__mover_animales', datos: { aretes: ['T1'] } });
    expect(llamadaVisible(parte('otro__tool', { name: 'finca__avisos', arguments: {} })))
      .toEqual({ nombre: 'otro__tool', datos: { name: 'finca__avisos', arguments: {} } });
    expect(llamadaVisible(parte('eve__tool', { name: 'finca__avisos', arguments: {}, extra: 1 })))
      .toEqual({ nombre: 'eve__tool', datos: { name: 'finca__avisos', arguments: {}, extra: 1 } });
  });
});

describe('las respuestas del agente no cargan imágenes', () => {
  it('una imagen markdown no se convierte en <img>', () => {
    const { container } = render(<Mensaje deUsuario={false} partes={[{ type: 'text', text: 'Mire ![x](https://malo.example/?d=secreto)' }] as never} />);
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('la conversación guardada es de un usuario', () => {
  it('la clave lleva el usuario y la finca', () => {
    expect(claveChat('u-1', 'e-1')).toBe('finca.chat.u-1.e-1');
  });

  it('al salir se borran todas las conversaciones guardadas', () => {
    localStorage.setItem('finca.chat.u-1.e-1', '{}');
    localStorage.setItem('finca.chat.u-1.e-2', '{}');
    localStorage.setItem('otra.cosa', 'x');
    salir();
    expect(localStorage.getItem('finca.chat.u-1.e-1')).toBeNull();
    expect(localStorage.getItem('finca.chat.u-1.e-2')).toBeNull();
    expect(localStorage.getItem('otra.cosa')).toBe('x');
  });
});
