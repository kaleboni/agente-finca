import { describe, expect, it } from 'vitest';
import {
  agruparPorAnimal,
  claveRecordatorio, destinatarios, pesasPendientes, semanaIso, sugerencias, textoPesa, textoResumenSemanal,
} from '../src/calculos/recordatorios.js';
import { colones, kg } from '../src/herramientas/formato.js';
import type { Rol } from '../src/tipos.js';

const MIEMBROS: { usuarioId: string; rol: Rol }[] = [
  { usuarioId: 'd', rol: 'dueno' }, { usuarioId: 'a', rol: 'administrador' }, { usuarioId: 'c', rol: 'contador' }, { usuarioId: 'p', rol: 'peon' },
];

describe('recordatorios', () => {
  it('pesa pendiente a los 15 días', () => {
    const z = { zonaId: 'b1', nombre: 'Bajo 1', animales: [{ ingreso: '2026-11-01', ultimaPesa: '2026-11-08' }, { ingreso: '2026-11-01', ultimaPesa: null }] };
    expect(pesasPendientes([z], '2026-11-22')).toEqual([]);
    expect(pesasPendientes([z], '2026-11-23')).toEqual([{ zonaId: 'b1', nombre: 'Bajo 1', cabezas: 2, desde: '2026-11-08', dias: 15 }]);
  });

  it('una zona sin pesas cuenta desde el ingreso; una vacía no cuenta', () => {
    const z = { zonaId: 'p', nombre: 'Panamá', animales: [{ ingreso: '2026-11-01', ultimaPesa: null }] };
    expect(pesasPendientes([z, { zonaId: 'v', nombre: 'Vacía', animales: [] }], '2026-11-20'))
      .toEqual([{ zonaId: 'p', nombre: 'Panamá', cabezas: 1, desde: '2026-11-01', dias: 19 }]);
  });

  it('a quién le llega cada recordatorio', () => {
    expect(destinatarios('en_perdida', true, MIEMBROS)).toEqual(['d', 'a', 'c']);
    expect(destinatarios('pesa', false, MIEMBROS)).toEqual(['d', 'a', 'p']);
    expect(destinatarios('zona_lista', false, MIEMBROS)).toEqual(['d', 'a', 'p']);
    expect(destinatarios('mas_90_dias', false, MIEMBROS)).toEqual(['d', 'a']);
    expect(destinatarios('sugerir_potrero', false, MIEMBROS)).toEqual(['d', 'a']);
    expect(destinatarios('resumen_semanal', false, MIEMBROS)).toEqual(['d']);
    expect(destinatarios('consumo_ia', false, MIEMBROS)).toEqual(['d']);
  });

  it('el peón nunca recibe un aviso de plata, sea del tipo que sea', () => {
    expect(destinatarios('pesa', true, MIEMBROS)).not.toContain('p');
  });

  it('clave y semana ISO', () => {
    expect(claveRecordatorio('pesa', 'b1', '2026-11-08')).toBe('pesa:b1:2026-11-08');
    expect(semanaIso('2026-11-23')).toBe('2026-W48');
    expect(semanaIso('2027-01-01')).toBe('2026-W53');
    expect(semanaIso('2026-01-01')).toBe('2026-W01');
  });

  it('textos', () => {
    expect(textoPesa({ nombre: 'Bajo 1', cabezas: 8, dias: 16 })).toBe('Toca pesar en Bajo 1: la última pesa fue hace 16 días (8 animales).');
    expect(textoResumenSemanal({ enFinca: 20, kgTotal: 7048.2, avisos: 5 }))
      .toBe(`Resumen de la semana: 20 animales en finca (${kg(7048.2)}). Avisos abiertos: 5.`);
    expect(textoResumenSemanal({ enFinca: 20, kgTotal: 7048.2, avisos: 0, inversionTotal: 9017500, valorMercado: 10734921, gastosMes: 69000 }))
      .toBe(`Resumen de la semana: 20 animales en finca (${kg(7048.2)}). Inversión ${colones(9017500)} · valor de mercado ${colones(10734921)}`
        + ` · gastos del mes ${colones(69000)}. Avisos abiertos: 0.`);
  });

  it('el estabulado que no rinde y la sugerencia de potrero', () => {
    const est = { cabezas: 5, costoCabezaDia: 3140, gananciaKgDia: 1.2, precioKg: 1600 }; // 1.2 × 1600 = 1920 < 3140
    const s = sugerencias({ region: 'pacifico_norte', hoy: '2026-11-24', estabulado: est, potrerosListos: ['Panamá Afuera'] });
    expect(s.map((a) => [a.tipo, a.dinero])).toEqual([['estabulado_no_rinde', true], ['sugerir_potrero', false]]);
    expect(s[1].texto).toMatch(/Panamá Afuera/);
    expect(sugerencias({ region: 'pacifico_norte', hoy: '2027-01-15', estabulado: { ...est, costoCabezaDia: 1500 }, potrerosListos: ['Panamá Afuera'] })).toEqual([]);
  });

  it('sin datos completos del estabulado no se compara', () => {
    expect(sugerencias({ region: 'pacifico_norte', hoy: '2026-11-24', estabulado: { cabezas: 5, costoCabezaDia: 3140, gananciaKgDia: null, precioKg: 1600 }, potrerosListos: [] })).toEqual([]);
    expect(sugerencias({ region: 'pacifico_norte', hoy: '2026-11-24', estabulado: null, potrerosListos: ['Panamá Afuera'] })).toEqual([]);
  });
});

describe('avisos por animal, agrupados para el teléfono', () => {
  const porAnimal = (tipo: 'mas_90_dias' | 'en_perdida', aretes: string[]) =>
    aretes.map((arete, i) => ({ tipo, refId: `a${i}`, arete, texto: `El animal ${arete} …`, dinero: tipo === 'en_perdida' }));

  it('varios animales del mismo tipo: un solo aviso con los aretes', () => {
    const r = agruparPorAnimal([...porAnimal('mas_90_dias', ['D09', 'D11', 'D16']),
      { tipo: 'zona_lista', refId: 'z1', texto: 'Panamá está lista.', dinero: false }]);
    expect(r).toEqual([
      { tipo: 'zona_lista', refId: 'z1', texto: 'Panamá está lista.', dinero: false },
      { tipo: 'mas_90_dias', refId: 'finca', texto: '3 animales llevan más de 90 días en la finca: D09, D11 y D16.', dinero: false },
    ]);
  });

  it('muchos: los primeros 8 y cuántos más; conserva si es de plata', () => {
    const aretes = Array.from({ length: 12 }, (_, i) => `A${i + 1}`);
    const [a] = agruparPorAnimal(porAnimal('en_perdida', aretes));
    expect(a.texto).toBe('12 animales están en pérdida al precio de hoy: A1, A2, A3, A4, A5, A6, A7, A8 y 4 más.');
    expect(a.dinero).toBe(true);
  });

  it('uno solo queda como estaba', () => {
    expect(agruparPorAnimal(porAnimal('mas_90_dias', ['D09']))).toEqual([
      { tipo: 'mas_90_dias', refId: 'a0', arete: 'D09', texto: 'El animal D09 …', dinero: false }]);
  });
});
