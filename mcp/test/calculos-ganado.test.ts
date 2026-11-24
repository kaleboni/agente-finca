import { describe, expect, it } from 'vitest';
import {
  animalesEnZona, diasEntre, epoca, estadoZonas, gananciaPeso, ubicacionActual, type Mov,
} from '../src/calculos/ganado.js';

let n = 0;
const orden = () => String(++n).padStart(6, '0');
const ingreso = (animalId: string, zona: string, fecha: string): Mov =>
  ({ animalId, fecha, orden: orden(), zonaOrigenId: null, zonaDestinoId: zona });
const traslado = (animalId: string, de: string | null, a: string | null, fecha: string): Mov =>
  ({ animalId, fecha, orden: orden(), zonaOrigenId: de, zonaDestinoId: a });

describe('cálculos de ganado', () => {
  it('días entre fechas como la app vieja', () => {
    expect(diasEntre('2026-02-01', '2026-06-01')).toBe(120);
    expect(diasEntre('2026-06-01', '2026-02-01')).toBe(0);
    expect(diasEntre('2026-11-23', '2026-11-23')).toBe(0);
  });

  it('Panamá descansa desde que sale el ganado', () => {
    const movs = [ingreso('A1', 'panama', '2026-02-01'), ingreso('A2', 'panama', '2026-02-01'),
      traslado('A1', 'panama', 'bajo1', '2026-06-01'), traslado('A2', 'panama', 'bajo1', '2026-06-01')];
    expect(estadoZonas(movs, ['panama', 'bajo1'], '2026-06-20')).toEqual([
      { zonaId: 'panama', cabezas: 0, ocupadaDesde: null, diasOcupada: null, libreDesde: '2026-06-01', diasDescanso: 19 },
      { zonaId: 'bajo1', cabezas: 2, ocupadaDesde: '2026-06-01', diasOcupada: 19, libreDesde: null, diasDescanso: null }]);
  });

  it('una zona que nunca tuvo animales no tiene descanso', () => {
    expect(estadoZonas([], ['bajo2'], '2026-06-20')).toEqual([
      { zonaId: 'bajo2', cabezas: 0, ocupadaDesde: null, diasOcupada: null, libreDesde: null, diasDescanso: null }]);
  });

  it('la zona sigue ocupada mientras quede un animal', () => {
    const movs = [ingreso('A1', 'panama', '2026-02-01'), ingreso('A2', 'panama', '2026-03-01'),
      traslado('A1', 'panama', 'bajo1', '2026-04-01')];
    expect(estadoZonas(movs, ['panama'], '2026-04-11')[0]).toMatchObject({ cabezas: 1, ocupadaDesde: '2026-02-01', diasOcupada: 69 });
  });

  it('los movimientos futuros no cuentan todavía', () => {
    const movs = [ingreso('A1', 'panama', '2026-02-01'), traslado('A1', 'panama', 'bajo1', '2026-07-01')];
    expect(estadoZonas(movs, ['panama'], '2026-06-20')[0]).toMatchObject({ cabezas: 1 });
    expect(ubicacionActual(movs, '2026-06-20').get('A1')).toBe('panama');
  });

  it('movimientos del mismo día se ordenan por orden de registro', () => {
    const a = ingreso('A1', 'centro', '2026-02-01');
    const b = traslado('A1', 'centro', 'bajo1', '2026-02-01');
    expect(ubicacionActual([b, a]).get('A1')).toBe('bajo1');
  });

  it('un animal vendido queda fuera', () => {
    const movs = [ingreso('A1', 'panama', '2026-02-01'), traslado('A1', 'panama', null, '2026-03-01')];
    expect(ubicacionActual(movs).get('A1')).toBeNull();
    expect(animalesEnZona(movs, 'panama', '2026-02-15')).toEqual(['A1']);
    expect(animalesEnZona(movs, 'panama', '2026-03-01')).toEqual([]);
  });

  it('una salida es definitiva aunque después haya un traslado con fecha mayor', () => {
    const movs = [ingreso('A1', 'panama', '2026-02-01'), traslado('A1', 'panama', 'estab', '2026-03-10'),
      { ...traslado('A1', 'panama', null, '2026-03-08'), motivo: 'muerte' as const }];
    expect(ubicacionActual(movs).get('A1')).toBeNull();
    expect(ubicacionActual(movs, '2026-03-09').get('A1')).toBeNull();
    expect(estadoZonas(movs, ['estab', 'panama'], '2026-03-20').map((z) => z.cabezas)).toEqual([0, 0]);
    expect(animalesEnZona(movs, 'estab', '2026-03-15')).toEqual([]);
  });

  it('época por región', () => {
    expect(epoca('pacifico_norte', '2027-01-15')).toBe('seca');
    expect(epoca('pacifico_norte', '2026-12-01')).toBe('seca');
    expect(epoca('valle_central', '2026-04-30')).toBe('seca');
    expect(epoca('pacifico_norte', '2026-05-01')).toBe('lluviosa');
    expect(epoca('pacifico_norte', '2026-07-01')).toBe('lluviosa');
    expect(epoca('caribe', '2027-01-15')).toBe('lluviosa');
    expect(epoca('zona_norte', '2027-03-15')).toBe('lluviosa');
  });

  it('ganancia de peso total y última', () => {
    expect(gananciaPeso({ fecha: '2026-01-01', pesoKg: 300 },
      [{ fecha: '2026-01-31', pesoKg: 327 }, { fecha: '2026-01-16', pesoKg: 315 }]))
      .toEqual({ pesoActualKg: 327, gananciaTotalKg: 27, kgDiaTotal: 0.9, gananciaUltimaKg: 12, kgDiaUltima: 0.8 });
  });

  it('sin pesas el peso actual es el de ingreso', () => {
    expect(gananciaPeso({ fecha: '2026-01-01', pesoKg: 300 }, []))
      .toEqual({ pesoActualKg: 300, gananciaTotalKg: 0, kgDiaTotal: null, gananciaUltimaKg: null, kgDiaUltima: null });
  });

  it('una sola pesa: la última ganancia es contra el ingreso', () => {
    expect(gananciaPeso({ fecha: '2026-01-01', pesoKg: 300.2 }, [{ fecha: '2026-01-16', pesoKg: 315.6 }]))
      .toEqual({ pesoActualKg: 315.6, gananciaTotalKg: 15.4, kgDiaTotal: 1.03, gananciaUltimaKg: 15.4, kgDiaUltima: 1.03 });
  });
});
