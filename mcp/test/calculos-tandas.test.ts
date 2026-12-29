import { describe, expect, it } from 'vitest';
import { cuentaDeTanda, diasYaMezclados, escalar, kilosDe, porcentajeEntre, tandasDelDia, type LineaMezcla } from '../src/calculos/tandas.js';

const dieta: LineaMezcla[] = [
  { insumo: 'Maíz', unidad: 'kg', cantidad: 52.05 }, { insumo: 'Soya', unidad: 'kg', cantidad: 11.55 }, { insumo: 'Paca', unidad: 'paca', cantidad: 2 },
];

describe('cuentas de la tanda', () => {
  it('suma solo lo que está en kilos', () => expect(kilosDe(dieta)).toBe(63.6));

  it('tres días de la dieta son tres veces la dieta', () => {
    const c = cuentaDeTanda(dieta, { dias: 3 });
    expect(c.lineas.map((l) => l.cantidad)).toEqual([156.15, 34.65, 6]);
    expect(c).toMatchObject({ kgPorDia: 63.6, kgNecesarios: 190.8, kgAMezclar: 190.8 });
  });

  it('la mezcla que sobró se descuenta en la misma proporción', () => {
    const c = cuentaDeTanda(dieta, { dias: 2, sobranteKg: 63.6 });
    expect(c.lineas.map((l) => l.cantidad)).toEqual([52.05, 11.55, 2]);
    expect(c.kgAMezclar).toBe(63.6);
  });

  it('si sobró más de lo que se necesita, no hay que mezclar nada', () => {
    expect(cuentaDeTanda(dieta, { dias: 1, sobranteKg: 500 }).lineas.every((l) => l.cantidad === 0)).toBe(true);
  });

  it('con otra cantidad por día respeta la proporción', () => {
    expect(cuentaDeTanda(dieta, { dias: 1, kgPorDia: 127.2 }).lineas.map((l) => l.cantidad)).toEqual([104.1, 23.1, 4]);
  });

  it('una dieta sin kilos se multiplica por los días', () => {
    expect(cuentaDeTanda([dieta[2]], { dias: 4 }).lineas[0].cantidad).toBe(8);
  });

  it('el porcentaje va y vuelve', () => {
    expect(kilosDe(escalar(dieta, 1.1))).toBe(69.97);
    expect(porcentajeEntre(91, 100.1)).toBe(10);
    expect(porcentajeEntre(0, 5)).toBeNull();
  });

  it('reparte cada tanda hasta que empieza la siguiente', () => {
    const t = [{ fecha: '2026-12-26', dias: 3 }, { fecha: '2026-12-28', dias: 2 }];
    expect(tandasDelDia(t, '2026-12-25')).toBeNull();
    expect(tandasDelDia(t, '2026-12-27')).toEqual({ tandas: [t[0]], dias: 2 });
    expect(tandasDelDia(t, '2026-12-28')).toEqual({ tandas: [t[1]], dias: 2 });
    expect(tandasDelDia(t, '2026-12-30')).toBeNull();
  });

  it('los días que ya tienen la comida hecha', () => {
    const t = [{ fecha: '2026-12-26', dias: 3 }];
    expect(['2026-12-25', '2026-12-26', '2026-12-28', '2026-12-29'].map((d) => diasYaMezclados(t, d))).toEqual([0, 2, 0, 0]);
  });

  it('dos tandas del mismo día se suman', () => {
    const t = [{ fecha: '2026-12-26', dias: 2 }, { fecha: '2026-12-26', dias: 3 }];
    expect(tandasDelDia(t, '2026-12-28')).toEqual({ tandas: t, dias: 3 });
  });
});
