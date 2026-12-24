import { describe, expect, it } from 'vitest';
import { primeraPesa } from '../src/calculos/punto-de-partida.js';

describe('primeraPesa (la primera de la serie de pesos de un animal en finca)', () => {
  const base = (d: Partial<Parameters<typeof primeraPesa>[0]> = {}) => ({
    fechaIngreso: '2026-09-01', pesoIngresoKg: 401, hoy: '2027-01-23', cargado: false, fechaCarga: '2026-09-01',
    migrado: false, lineaCompra: { monto: 401_000, precioKg: 1000 }, pesas: [], ...d,
  });

  it('comprado: la fecha y el peso de ingreso', () => {
    expect(primeraPesa(base({ fechaCarga: '2026-12-24' }))).toEqual({ fecha: '2026-09-01', pesoKg: 401, origen: 'ingreso' });
  });

  it('cargado con cargar_inventario después de entrar: el día en que se cargó, con el peso anotado', () => {
    expect(primeraPesa(base({ cargado: true, lineaCompra: null, fechaCarga: '2026-12-24' }))).toEqual({ fecha: '2026-12-24', pesoKg: 401, origen: 'carga' });
    // Cargado hoy: el peso de hoy (en el cierre no habría punto de partida, porque no hay un peso de antes de la venta).
    expect(primeraPesa(base({ cargado: true, lineaCompra: null, fechaCarga: '2027-01-23' }))).toEqual({ fecha: '2027-01-23', pesoKg: 401, origen: 'carga' });
  });

  it('cargado el día que entró, o guardado después de hoy (mirando un día pasado): el ingreso', () => {
    expect(primeraPesa(base({ cargado: true, lineaCompra: null, fechaCarga: '2026-09-01' })).origen).toBe('ingreso');
    expect(primeraPesa(base({ cargado: true, lineaCompra: null, fechaCarga: '2027-02-01' })).origen).toBe('ingreso');
  });

  it('migrado de la app vieja: el peso de su compra, o desde la pesa igual a la ficha (también si es de hoy)', () => {
    expect(primeraPesa(base({ migrado: true, pesoIngresoKg: 380, lineaCompra: { monto: 300_000, precioKg: 1000 } })))
      .toEqual({ fecha: '2026-09-01', pesoKg: 300, origen: 'app_vieja' });
    const pesas = [{ fecha: '2026-12-01', pesoKg: 380 }, { fecha: '2027-01-23', pesoKg: 401 }];
    expect(primeraPesa(base({ migrado: true, pesas }))).toEqual({ fecha: '2027-01-23', pesoKg: 401, origen: 'pesa' });
  });
});
