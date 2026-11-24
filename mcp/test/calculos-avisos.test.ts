import { describe, expect, it } from 'vitest';
import { avisosPara, calcularAvisos, type EntradaAvisos } from '../src/calculos/avisos.js';
import type { EstadoZona } from '../src/calculos/ganado.js';

const vacia = (): EntradaAvisos => ({ region: 'pacifico_norte', animales: [], zonas: [], insumos: [], mezclasIncompletas: [] });
const animal = (o: Partial<EntradaAvisos['animales'][number]> = {}) =>
  ({ id: 'a1', arete: 'A1', diasEnFinca: 10, zonaId: 'z1', ganancia: 1000, precioActualizado: true, ...o });
const libre = (diasDescanso: number): EstadoZona =>
  ({ zonaId: 'panama', cabezas: 0, ocupadaDesde: null, diasOcupada: null, libreDesde: '2026-01-01', diasDescanso });
const ocupada = (diasOcupada: number): EstadoZona =>
  ({ zonaId: 'bajo1', cabezas: 5, ocupadaDesde: '2026-01-01', diasOcupada, libreDesde: null, diasDescanso: null });
const panama = (estado: EstadoZona, ocupacionMaxDias: number | null = null) =>
  ({ estado, nombre: 'Panamá Afuera', descansoLluviosaDias: 30, descansoSecaDias: 45, ocupacionMaxDias });

const tipos = (e: EntradaAvisos, hoy = '2027-01-15') => calcularAvisos(e, hoy).map((a) => `${a.tipo}:${a.refId}`);

describe('avisos', () => {
  it('un animal en regla no da avisos', () => {
    expect(tipos({ ...vacia(), animales: [animal()] })).toEqual([]);
  });

  it('más de 90 días en finca', () => {
    expect(tipos({ ...vacia(), animales: [animal({ diasEnFinca: 91 })] })).toEqual(['mas_90_dias:a1']);
    expect(tipos({ ...vacia(), animales: [animal({ diasEnFinca: 90 })] })).toEqual([]);
  });

  it('en pérdida y sin precio actualizado son de dinero', () => {
    const avisos = calcularAvisos({ ...vacia(), animales: [animal({ ganancia: -1, precioActualizado: false })] }, '2027-01-15');
    expect(avisos.map((a) => [a.tipo, a.dinero])).toEqual([['en_perdida', true], ['sin_precio', true]]);
  });

  it('sin ubicación', () => {
    expect(tipos({ ...vacia(), animales: [animal({ zonaId: null })] })).toEqual(['sin_ubicacion:a1']);
  });

  it('Panamá lista según la época', () => {
    expect(tipos({ ...vacia(), zonas: [panama(libre(45))] }, '2027-01-15')).toEqual(['zona_lista:panama']);
    expect(tipos({ ...vacia(), zonas: [panama(libre(44))] }, '2027-01-15')).toEqual([]);
    expect(tipos({ ...vacia(), zonas: [panama(libre(30))] }, '2026-07-01')).toEqual(['zona_lista:panama']);
    expect(calcularAvisos({ ...vacia(), zonas: [panama(libre(45))] }, '2027-01-15')[0].texto)
      .toBe('Panamá Afuera ya cumplió 45 días de descanso: está lista para entrar.');
  });

  it('una zona que nunca tuvo ganado no avisa', () => {
    expect(tipos({ ...vacia(), zonas: [panama({ ...libre(0), libreDesde: null, diasDescanso: null })] })).toEqual([]);
  });

  it('rotar una zona que pasó su ocupación máxima', () => {
    expect(tipos({ ...vacia(), zonas: [panama(ocupada(31), 30)] })).toEqual(['rotar_zona:bajo1']);
    expect(tipos({ ...vacia(), zonas: [panama(ocupada(30), 30)] })).toEqual([]);
    expect(tipos({ ...vacia(), zonas: [panama(ocupada(300), null)] })).toEqual([]);
  });

  it('insumo por acabarse', () => {
    const insumo = (diasQueAlcanza: number | null) => ({ id: 'paca', nombre: 'Paca', diasQueAlcanza, avisoDias: 7 });
    expect(tipos({ ...vacia(), insumos: [insumo(6)] })).toEqual(['insumo_bajo:paca']);
    expect(tipos({ ...vacia(), insumos: [insumo(7)] })).toEqual([]);
    expect(tipos({ ...vacia(), insumos: [insumo(null)] })).toEqual([]);
  });

  it('mezcla sin costo', () => {
    const avisos = calcularAvisos({ ...vacia(), mezclasIncompletas: [{ fecha: '2026-12-02', sinCosto: ['Coquito'] }] }, '2027-01-15');
    expect(avisos.map((a) => [a.tipo, a.refId, a.dinero])).toEqual([['mezcla_sin_costo', '2026-12-02', true]]);
    expect(avisos[0].texto).toContain('Coquito');
  });

  it('varias mezclas sin costo dan un solo aviso', () => {
    const avisos = calcularAvisos({ ...vacia(), mezclasIncompletas: [
      { fecha: '2026-10-02', sinCosto: ['Coquito'] }, { fecha: '2026-12-03', sinCosto: ['Coquito', 'Miel'] }] }, '2027-01-15');
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ tipo: 'mezcla_sin_costo', refId: '2026-10-02', dinero: true });
    expect(avisos[0].texto).toMatch(/2 mezclas desde el 02\/10\/2026 .*Coquito, Miel/);
  });

  it('el peón no ve avisos de dinero', () => {
    const avisos = calcularAvisos({
      ...vacia(),
      animales: [animal({ diasEnFinca: 100, ganancia: -1, precioActualizado: false })],
      mezclasIncompletas: [{ fecha: '2026-12-02', sinCosto: ['Coquito'] }],
    }, '2027-01-15');
    expect(avisosPara(avisos, false).map((a) => a.tipo)).toEqual(['mas_90_dias']);
    expect(avisosPara(avisos, true)).toHaveLength(4);
  });
});
