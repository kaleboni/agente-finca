import { describe, expect, it } from 'vitest';
import { separarSiguientes } from '../src/siguientes.js';

describe('separarSiguientes', () => {
  it('saca las líneas » del final como botones', () => {
    const r = separarSiguientes('La finca va bien: **142** animales.\n\n» Ver los animales para vender\n» Revisar el estabulado\n');
    expect(r.cuerpo).toBe('La finca va bien: **142** animales.');
    expect(r.siguientes).toEqual(['Ver los animales para vender', 'Revisar el estabulado']);
  });

  it('sin líneas » deja el texto igual', () => {
    expect(separarSiguientes('Hola')).toEqual({ cuerpo: 'Hola', siguientes: [] });
  });

  it('una » en medio del texto no cuenta', () => {
    const r = separarSiguientes('» primero\nDespués texto normal.');
    expect(r.siguientes).toEqual([]);
    expect(r.cuerpo).toBe('» primero\nDespués texto normal.');
  });

  it('máximo tres, sin repetidos ni negritas', () => {
    const r = separarSiguientes('Listo.\n» **Uno**\n» Uno\n» Dos\n» Tres\n» Cuatro');
    expect(r.siguientes).toEqual(['Uno', 'Dos', 'Tres']);
  });
});
