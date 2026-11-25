import { describe, expect, it } from 'vitest';
import { liquidacion, lineaPlanilla, mesesEntre, salarioDiario, vigente } from '../src/calculos/planilla.js';

const TASAS = { patronal: 0.2683, obrero: 0.1083, ins: 0 };
const TABLAS = {
  preaviso: [{ desdeMeses: 3, dias: 7 }, { desdeMeses: 6, dias: 15 }, { desdeMeses: 12, dias: 30 }],
  cesantia: [{ anios: 0, dias: 7 }, { anios: 0.5, dias: 14 }, { anios: 1, dias: 19.5 }, { anios: 2, dias: 20 }, { anios: 3, dias: 20.5 },
    { anios: 4, dias: 21 }, { anios: 5, dias: 21.24 }, { anios: 6, dias: 21.5 }, { anios: 7, dias: 22 }, { anios: 8, dias: 22 },
    { anios: 9, dias: 22 }, { anios: 10, dias: 21.5 }, { anios: 11, dias: 21 }, { anios: 12, dias: 20.5 }, { anios: 13, dias: 20 }],
};
const linea = (cambios = {}) => ({ salario: 373092.3, tipoSalario: 'mensual' as const, dias: 12, horasExtra: 4, feriados: 1, otrosIngresos: 0, rebajos: 0, ccss: true, ins: false, ...cambios });

describe('planilla', () => {
  it('salario diario de un mensual: entre 30', () => {
    expect(salarioDiario(373092.3, 'mensual')).toBe(12436.41);
    expect(salarioDiario(12500, 'diario')).toBe(12500);
  });

  it('12 días, 4 horas extra a 1,5 y un feriado trabajado (al doble)', () => {
    expect(lineaPlanilla(linea(), TASAS)).toEqual({
      salarioDiario: 12436.41, valorHora: 1554.55, ordinario: 149236.92, extras: 9327.3, feriados: 12436.41,
      bruto: 171000.63, rebajoCcss: 18519.37, neto: 152481.26, patronalCcss: 45879.47, ins: 0,
    });
  });

  it('sin CCSS no hay rebajo ni cargas; con INS se cobra la póliza; los rebajos bajan el neto', () => {
    const l = lineaPlanilla(linea({ ccss: false, ins: true, rebajos: 1000 }), { ...TASAS, ins: 0.035 });
    expect(l.rebajoCcss).toBe(0);
    expect(l.patronalCcss).toBe(0);
    expect(l.ins).toBe(5985.02);
    expect(l.neto).toBe(170000.63);
  });

  it('la tasa vigente en una fecha (la de mayor vigencia que ya empezó)', () => {
    const tabla = [{ vigenteDesde: '2026-01-01', v: 1 }, { vigenteDesde: '2027-01-01', v: 2 }];
    expect(vigente(tabla, '2026-12-31')?.v).toBe(1);
    expect(vigente(tabla, '2027-01-06')?.v).toBe(2);
    expect(vigente(tabla, '2025-06-01')).toBeNull();
  });
});

describe('liquidación', () => {
  const base = { ventana6Meses: { bruto: 1800000, dias: 180 }, salarioActualDiario: 9000, devengadoDesdeDiciembre: 330000, diasVacacionesTomadas: 20, salarioPendiente: 50000 };

  it('meses completos entre dos fechas', () => {
    expect(mesesEntre('2024-08-01', '2026-11-01')).toBe(27);
    expect(mesesEntre('2024-08-15', '2026-11-14')).toBe(26);
  });

  it('2 años y 3 meses, despido con responsabilidad: preaviso de un mes y cesantía de 45 días', () => {
    const l = liquidacion({ ...base, ingreso: '2024-08-01', salida: '2026-11-01', motivo: 'despido_responsabilidad' }, TABLAS);
    expect(l).toEqual({
      mesesTrabajados: 27, anios: 2, salarioDiarioPromedio: 10000, salarioPendiente: 50000,
      vacaciones: { dias: 7, monto: 70000 }, aguinaldo: 27500, preaviso: { dias: 30, monto: 300000 }, cesantia: { dias: 45, monto: 450000 }, total: 897500,
    });
  });

  it('10 años: días por año de su antigüedad (21,5) por 8 años como máximo; 15 años: 20 × 8', () => {
    const l = liquidacion({ ...base, ingreso: '2016-11-01', salida: '2026-11-01', motivo: 'despido_responsabilidad' }, TABLAS);
    expect(l.cesantia.dias).toBe(172);
    const m = liquidacion({ ...base, ingreso: '2011-11-01', salida: '2026-11-01', motivo: 'despido_responsabilidad' }, TABLAS);
    expect(m.cesantia.dias).toBe(160);
  });

  it('vacaciones pendientes dadas a mano reemplazan el cálculo', () => {
    const l = liquidacion({ ...base, diasVacacionesPendientes: 5, ingreso: '2016-11-01', salida: '2026-11-01', motivo: 'renuncia' }, TABLAS);
    expect(l.vacaciones).toEqual({ dias: 5, monto: 50000 });
  });

  it('el promedio diario es lo devengado entre los días que cubre (una quincena a medias no lo baja)', () => {
    const l = liquidacion({ ...base, ventana6Meses: { bruto: 1650000, dias: 165 }, ingreso: '2024-08-01', salida: '2026-11-20', motivo: 'renuncia' }, TABLAS);
    expect(l.salarioDiarioPromedio).toBe(10000);
  });

  it('menos de 3 meses: ni preaviso ni cesantía; de 3 a 6 y de 6 a 12, las de la tabla', () => {
    const corto = (ingreso: string) => liquidacion({ ...base, diasVacacionesTomadas: 0, ingreso, salida: '2026-11-01', motivo: 'despido_responsabilidad' }, TABLAS);
    expect(corto('2026-09-01')).toMatchObject({ preaviso: { dias: 0 }, cesantia: { dias: 0 } });
    expect(corto('2026-07-01')).toMatchObject({ preaviso: { dias: 7 }, cesantia: { dias: 7 } });
    expect(corto('2026-03-01')).toMatchObject({ preaviso: { dias: 15 }, cesantia: { dias: 14 } });
  });

  it('renuncia y despido justificado: sin preaviso ni cesantía, pero con vacaciones y aguinaldo', () => {
    for (const motivo of ['renuncia', 'despido_justificado'] as const) {
      const l = liquidacion({ ...base, ingreso: '2024-08-01', salida: '2026-11-01', motivo }, TABLAS);
      expect(l).toMatchObject({ preaviso: { dias: 0, monto: 0 }, cesantia: { dias: 0, monto: 0 }, aguinaldo: 27500, vacaciones: { dias: 7 } });
    }
  });

  it('sin historial usa el salario actual; vacaciones tomadas de más no dan negativo', () => {
    const l = liquidacion({ ...base, ventana6Meses: { bruto: 0, dias: 0 }, diasVacacionesTomadas: 99, ingreso: '2025-11-01', salida: '2026-11-01', motivo: 'renuncia' }, TABLAS);
    expect(l.salarioDiarioPromedio).toBe(9000);
    expect(l.vacaciones).toEqual({ dias: 0, monto: 0 });
  });
});
