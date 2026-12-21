import { describe, expect, it } from 'vitest';
import {
  categoriaDeAnimal, categoriaDeTexto, paresDeLaFinca, referenciaSubasta, tendencias, textoCambio, textoPreciosResumen, type PrecioSubasta,
} from '../src/calculos/precios-subasta.js';

const p = (fecha: string, subasta: string, precioKg: number, extra: Partial<PrecioSubasta> = {}): PrecioSubasta => ({
  fecha, subasta, categoria: 'macho_cebu', pesoMinKg: 301, pesoMaxKg: 400, precioMinKg: precioKg - 100, precioKg, precioMaxKg: precioKg + 100, ...extra,
});

describe('categorías de subasta', () => {
  it('lee el tipo como lo publica la subasta y deja fuera lo que no es ganado', () => {
    expect(categoriaDeTexto('1. Macho Cebu')).toBe('macho_cebu');
    expect(categoriaDeTexto('2. Hembra Cebú')).toBe('hembra_cebu');
    expect(categoriaDeTexto('3. Macho Lechero')).toBe('macho_lechero');
    expect(categoriaDeTexto('4. Hembra Lechera')).toBe('hembra_lechera');
    expect(categoriaDeTexto('6. Hembra Europeo')).toBe('hembra_europea');
    expect(categoriaDeTexto('8. Hembra Bufalo')).toBe('hembra_bufala');
    expect(categoriaDeTexto('9. Equinos')).toBeNull();
    expect(categoriaDeTexto('10. Ovejo')).toBeNull();
  });

  it('un animal de la finca: sexo anotado o por su tipo; la raza decide lechero, europeo o búfalo; cebú si no dice', () => {
    expect(categoriaDeAnimal({ sexo: null, tipo: 'Novillo', raza: null })).toBe('macho_cebu');
    expect(categoriaDeAnimal({ sexo: 'Hembra', tipo: 'Ternero', raza: 'Brahman' })).toBe('hembra_cebu');
    expect(categoriaDeAnimal({ sexo: null, tipo: 'Vaca', raza: 'Holstein' })).toBe('hembra_lechera');
    expect(categoriaDeAnimal({ sexo: 'M', tipo: 'Toro', raza: 'Pardo Suizo' })).toBe('macho_lechero');
    expect(categoriaDeAnimal({ sexo: null, tipo: 'Novilla', raza: 'Angus' })).toBe('hembra_europea');
    expect(categoriaDeAnimal({ sexo: null, tipo: 'Novillo', raza: 'Charolais' })).toBe('macho_europeo');
    // Un cruce con sangre cebú se vende como cebú.
    expect(categoriaDeAnimal({ sexo: null, tipo: 'Novillo', raza: 'Brahman x Angus' })).toBe('macho_cebu');
    expect(categoriaDeAnimal({ sexo: null, tipo: 'Novillo', raza: 'Brangus' })).toBe('macho_cebu');
    expect(categoriaDeAnimal({ sexo: null, tipo: 'Búfalo', raza: null })).toBeNull();
    expect(categoriaDeAnimal({ sexo: 'macho', tipo: 'Búfalo', raza: null })).toBe('macho_bufalo');
    // Sin saber el sexo, mejor sin referencia.
    expect(categoriaDeAnimal({ sexo: null, tipo: 'Animal', raza: 'Nelore' })).toBeNull();
  });
});

describe('precio de subasta para un animal', () => {
  const precios = [
    p('2026-12-07', 'Limonal', 1400),
    p('2026-12-14', 'Limonal', 1450),
    p('2026-12-10', 'Nicoya', 1380, { precioMinKg: 1000, precioMaxKg: 1600 }),
    p('2026-11-20', 'Upala', 1000), // más de 21 días antes del 14/12: no cuenta
    p('2026-12-14', 'Maleco', 2000, { categoria: 'hembra_cebu' }),
    p('2026-12-14', 'Maleco', 1300, { pesoMinKg: 201, pesoMaxKg: 300 }),
  ];

  it('de cada subasta su día más reciente; promedio de los promedios, mínimo de los mínimos y máximo de los máximos', () => {
    const r = referenciaSubasta('macho_cebu', 352.4, precios, '2026-12-15')!;
    expect(r).toEqual({
      categoria: 'macho_cebu', pesoMinKg: 301, pesoMaxKg: 400, precioKg: 1415, precioMinKg: 1000, precioMaxKg: 1600,
      desde: '2026-12-14', subastas: ['Limonal', 'Nicoya'],
    });
  });

  it('el peso decide el rango (redondeado al kilo); sin precios de ese rango, categoría o fecha → nada', () => {
    expect(referenciaSubasta('macho_cebu', 300.4, precios, '2026-12-15')?.precioKg).toBe(1300);
    expect(referenciaSubasta('macho_cebu', 800, precios, '2026-12-15')).toBeNull();
    expect(referenciaSubasta('hembra_lechera', 350, precios, '2026-12-15')).toBeNull();
    expect(referenciaSubasta(null, 350, precios, '2026-12-15')).toBeNull();
    expect(referenciaSubasta('macho_cebu', 0, precios, '2026-12-15')).toBeNull();
    // Upala (20/11) cuenta 21 días: al 22/11 es la única; al 12/12 ya quedó afuera.
    expect(referenciaSubasta('macho_cebu', 350, precios, '2026-11-22')?.subastas).toEqual(['Upala']);
    expect(referenciaSubasta('macho_cebu', 350, precios, '2026-12-12')?.subastas).toEqual(['Limonal', 'Nicoya']);
  });
});

describe('tendencia de 4 semanas', () => {
  const precios = [
    p('2026-11-23', 'Limonal', 1400), p('2026-11-25', 'Nicoya', 1380),
    p('2026-11-30', 'Limonal', 1410),
    p('2026-12-07', 'Limonal', 1430),
    p('2026-12-14', 'Limonal', 1450), p('2026-12-17', 'Nicoya', 1420),
    p('2026-12-14', 'Limonal', 1200, { categoria: 'hembra_cebu', pesoMinKg: 201, pesoMaxKg: 300 }),
  ];

  it('promedio por semana; cambio entre la semana más reciente y la más vieja de las 4', () => {
    const t = tendencias(precios, [{ categoria: 'macho_cebu', pesoKg: 350 }, { categoria: 'hembra_cebu', pesoKg: 250 }], '2026-12-20');
    expect(t).toEqual([
      { categoria: 'macho_cebu', pesoMinKg: 301, pesoMaxKg: 400, precioKg: 1435, cambio: 45, semanas: 4 },
      { categoria: 'hembra_cebu', pesoMinKg: 201, pesoMaxKg: 300, precioKg: 1200, cambio: null, semanas: 1 },
    ]);
    expect(textoCambio(t[0])).toBe('subió ₡45 en 3 semanas');
    expect(textoCambio(t[1])).toBeNull();
    expect(textoCambio({ cambio: -20, semanas: 2 })).toBe('bajó ₡20 en 1 semana');
    expect(textoCambio({ cambio: 0.4, semanas: 3 })).toBe('igual que hace 2 semanas');
  });

  it('una categoría sin precios en las últimas 2 semanas no sale (no es el precio de hoy)', () => {
    expect(tendencias(precios, [{ categoria: 'hembra_cebu', pesoKg: 250 }], '2027-01-02')).toEqual([]);
  });

  it('el resumen de los lunes usa las categorías y rangos con más animales en la finca', () => {
    const animales = [
      { categoria: 'macho_cebu' as const, pesoKg: 350 }, { categoria: 'macho_cebu' as const, pesoKg: 390 }, { categoria: 'macho_cebu' as const, pesoKg: 320 },
      { categoria: 'hembra_cebu' as const, pesoKg: 250 }, { categoria: null, pesoKg: 300 }, { categoria: 'macho_cebu' as const, pesoKg: 0 },
    ];
    const pares = paresDeLaFinca(animales, precios);
    expect(pares.map((x) => x.categoria)).toEqual(['macho_cebu', 'hembra_cebu']);
    expect(textoPreciosResumen(tendencias(precios, pares, '2026-12-20')))
      .toMatch(/^Subastas \(₡\/kg en pie, promedio\): Macho cebú 301–400 kg ₡1\s435, subió ₡45 en 3 semanas; Hembra cebú 201–300 kg ₡1\s200\.$/);
    expect(textoPreciosResumen([])).toBeNull();
  });
});
