import { describe, expect, it } from 'vitest';
import { armar, formularioDe, formularioVacio, separarAretes, type Formulario } from '../src/campo/armar.js';
import type { DatosCampo } from '../src/campo/datos.js';

const AHORA = new Date('2026-12-02T12:45:00Z'); // 6:45 a. m. en Costa Rica
const DATOS: DatosCampo = {
  zonas: [{ id: 'z1', nombre: 'Bajo 1' }, { id: 'z2', nombre: 'Centro' }],
  medicamentos: [{ nombre: 'Ivermectina', retiroDias: 35 }, { nombre: 'Vitamina AD3E', retiroDias: 0 }],
  animales: [{ arete: '5560', tipo: 'Toro', zonaId: 'z1' }, { arete: '5561', tipo: 'Toro', zonaId: 'z2' }],
  bajada: '2026-12-01T20:00:00Z',
};
const f = (extra: Partial<Formulario>): Formulario => ({ ...formularioVacio('2026-12-02', '06:40'), ...extra });

describe('armar lo anotado en el campo', () => {
  it('movimiento: los datos de mover_animales, el resumen y la hora de Costa Rica', () => {
    const a = armar('movimiento', f({ aretes: '5560, 5560 5561', zona: 'Centro' }), DATOS, AHORA);
    expect(a.falta).toBeNull();
    expect(a.datos).toEqual({ aretes: ['5560', '5561'], zona: 'Centro', fecha: '2026-12-02' });
    expect(a.ocurridoEn).toBe('2026-12-02T06:40:00-06:00');
    expect(a.resumen).toEqual(['5560 y 5561 pasan a Centro.']);
    expect(a.avisos).toEqual(['5561 ya está en Centro según la lista del teléfono.']);
  });

  it('un arete que no está en la lista del teléfono: avisa, pero deja guardar (la lista puede estar vieja)', () => {
    const a = armar('muerte', f({ arete: '7777', motivo: 'Culebra' }), DATOS, AHORA);
    expect(a.falta).toBeNull();
    expect(a.avisos[0]).toContain('7777 no está en la lista del teléfono');
    expect(a.datos).toEqual({ arete: '7777', fecha: '2026-12-02', motivo: 'Culebra' });
  });

  it('tratamiento: un producto del catálogo no pide días de retiro; uno nuevo sí, como el chat', () => {
    const conocido = armar('tratamiento', f({ aretes: '5560', productos: [{ producto: 'ivermectina', cantidad: '10,5', unidad: 'cc', retiroDias: '' }], motivo: 'rutina' }), DATOS, AHORA);
    expect(conocido.falta).toBeNull();
    expect(conocido.datos).toEqual({ fecha: '2026-12-02', aplicaciones: [{ aretes: ['5560'], productos: [{ producto: 'ivermectina', cantidad: 10.5, unidad: 'cc' }], motivo: 'rutina' }] });
    expect(conocido.resumen).toEqual(['ivermectina 10,5 cc a 5560 (rutina).', 'ivermectina: 35 días de retiro']);

    const nuevo = f({ modo: 'zona', zona: 'Bajo 1', productos: [{ producto: 'Oxitetraciclina', cantidad: '', unidad: 'cc', retiroDias: '' }] });
    expect(armar('tratamiento', nuevo, DATOS, AHORA).falta).toBe('Falta cuántos días de retiro para carne dice la etiqueta de Oxitetraciclina (0 si no tiene).');
    const conDias = armar('tratamiento', { ...nuevo, productos: [{ ...nuevo.productos[0], retiroDias: '28' }] }, DATOS, AHORA);
    expect(conDias.datos).toEqual({ fecha: '2026-12-02', aplicaciones: [{ zona: 'Bajo 1', productos: [{ producto: 'Oxitetraciclina', retiroDias: 28 }] }] });
    expect(conDias.resumen).toEqual(['Oxitetraciclina a todos los de Bajo 1.', 'Oxitetraciclina: 28 días de retiro (nuevo en el catálogo)']);
  });

  it('sin la lista del teléfono (nunca se bajó), todo producto pide sus días de retiro', () => {
    expect(armar('tratamiento', f({ aretes: '5560', productos: [{ producto: 'Ivermectina', cantidad: '', unidad: 'cc', retiroDias: '' }] }), null, AHORA).falta)
      .toContain('Falta cuántos días de retiro');
  });

  it('lo que falta o no sirve no deja guardar', () => {
    expect(armar('movimiento', f({ aretes: '', zona: 'Centro' }), DATOS, AHORA).falta).toBe('Falta al menos un arete.');
    expect(armar('movimiento', f({ aretes: '5560' }), DATOS, AHORA).falta).toBe('Falta la zona a donde pasan.');
    expect(armar('nota', f({ texto: '  ' }), DATOS, AHORA).falta).toBe('Falta lo que hay que recordar.');
    expect(armar('nota', f({ texto: 'x', hora: '' }), DATOS, AHORA).falta).toBe('Falta la fecha y la hora en que pasó.');
    expect(armar('nota', f({ texto: 'x', hora: '09:00' }), DATOS, AHORA).falta).toBe('La fecha y la hora son futuras.');
    expect(armar('tratamiento', f({ aretes: '5560', productos: [{ producto: 'Ivermectina', cantidad: '0', unidad: 'cc', retiroDias: '' }] }), DATOS, AHORA).falta).toBe('Revise la cantidad de Ivermectina.');
    expect(armar('tratamiento', f({ aretes: '5560', productos: [{ producto: 'X', cantidad: '', unidad: 'cc', retiroDias: '400' }] }), DATOS, AHORA).falta).toBe('Los días de retiro de X van de 0 a 365.');
  });

  it('nota con tema, animal y zona', () => {
    const a = armar('nota', f({ texto: 'El bebedero gotea', tema: 'Agua', zona: 'Centro' }), DATOS, AHORA);
    expect(a.datos).toEqual({ texto: 'El bebedero gotea', fecha: '2026-12-02', tema: 'Agua', zona: 'Centro' });
    expect(a.resumen).toEqual(['Agua: El bebedero gotea (Centro)']);
  });

  it('un rechazado se vuelve a abrir con lo que tenía', () => {
    const a = armar('tratamiento', f({ aretes: '5560 5561', productos: [{ producto: 'Ivermectina', cantidad: '10,5', unidad: 'ml', retiroDias: '35' }], motivo: 'rutina' }), DATOS, AHORA);
    const otra = formularioDe('tratamiento', a.datos!, a.ocurridoEn);
    expect(otra).toMatchObject({ fecha: '2026-12-02', hora: '06:40', modo: 'aretes', aretes: '5560 5561', motivo: 'rutina' });
    expect(otra.productos).toEqual([{ producto: 'Ivermectina', cantidad: '10,5', unidad: 'ml', retiroDias: '35' }]);
    expect(armar('tratamiento', otra, DATOS, AHORA).datos).toEqual(a.datos);
  });

  it('separa aretes por espacios, comas o punto y coma, sin repetir', () => {
    expect(separarAretes(' 5560,5561 ;5560  00-158-9413 ')).toEqual(['5560', '5561', '00-158-9413']);
  });
});
