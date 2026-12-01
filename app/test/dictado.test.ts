import { describe, expect, it } from 'vitest';
import { unirDictado } from '../src/dictado.js';

describe('unirDictado', () => {
  it('empieza con mayúscula y junta con un espacio', () => {
    expect(unirDictado('', 'al cincuenta y cinco sesenta le metí diez cc')).toBe('Al cincuenta y cinco sesenta le metí diez cc');
    expect(unirDictado('Hoy revisé el bajo', ' faltan dos ')).toBe('Hoy revisé el bajo faltan dos');
  });
  it('después de un punto va mayúscula; vacío no cambia nada', () => {
    expect(unirDictado('Listo el bajo.', 'ahora panamá')).toBe('Listo el bajo. Ahora panamá');
    expect(unirDictado('Hola', '   ')).toBe('Hola');
  });
});
