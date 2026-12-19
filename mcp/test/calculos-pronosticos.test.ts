import { describe, expect, it } from 'vitest';
import { consumoEstimado } from '../src/calculos/insumos.js';
import {
  avisosLleganAlPeso, mismoTipo, pesoVentaDe, pronosticoAnimal, resumenGrupo, tendenciaPeso, textoLlegada, type AnimalPronostico,
} from '../src/calculos/pronosticos.js';
import { sumarDias } from '../src/calculos/retiro.js';

const HOY = '2026-12-10';
const p = (fecha: string, pesoKg: number) => ({ fecha, pesoKg });

describe('ritmo de engorde con las pesas', () => {
  it('con solo el peso de entrada no hay ritmo: falta pesarlo', () => {
    const t = tendenciaPeso([p('2026-11-01', 300)], HOY);
    expect(t).toMatchObject({ kgDia: null, pesas: 1, confianza: 'baja' });
    const r = pronosticoAnimal([p('2026-11-01', 300)], 450, HOY);
    expect(r).toMatchObject({ estado: 'sin_ritmo', fecha: null, pesoHoyKg: 300 });
    expect(textoLlegada(r)).toBe('falta pesarlo');
  });

  it('con 2 pesas usa la diferencia simple y marca confianza baja', () => {
    const t = tendenciaPeso([p('2026-10-01', 300), p('2026-10-31', 330)], HOY);
    expect(t).toMatchObject({ kgDia: 1, pesas: 2, confianza: 'baja', motivo: 'solo 2 pesas' });
  });

  it('con 3 o más usa la recta que mejor pasa por ellas: una pesa mala no la mueve tanto', () => {
    // Engorda 1 kg/día, pero la tercera pesa salió 15 kg baja: la última diferencia daría 1,5 kg/día.
    const t = tendenciaPeso([p('2026-09-01', 300), p('2026-10-01', 330), p('2026-10-31', 345), p('2026-11-30', 390)], HOY);
    expect(t).toMatchObject({ kgDia: 0.95, pesas: 4, confianza: 'alta', motivo: null });
  });

  it('usa solo las últimas 4: lo que engorda ahora, no hace meses', () => {
    const serie = [p('2026-06-01', 300), p('2026-07-01', 306), p('2026-07-31', 336), p('2026-08-30', 366), p('2026-09-29', 396)];
    expect(tendenciaPeso(serie, '2026-10-05')).toMatchObject({ kgDia: 1, pesas: 4 });
  });

  it('dos pesas el mismo día: cuenta la última anotada', () => {
    const t = tendenciaPeso([p('2026-10-01', 300), p('2026-10-31', 330), p('2026-10-31', 336)], HOY);
    expect(t).toMatchObject({ kgDia: 1.2, ultimoPesoKg: 336, pesas: 2 });
  });

  it('el orden en que llegan las pesas no importa', () => {
    const ordenadas = [p('2026-09-01', 300), p('2026-10-01', 330), p('2026-10-31', 360)];
    expect(tendenciaPeso([...ordenadas].reverse(), HOY)).toEqual(tendenciaPeso(ordenadas, HOY));
  });
});

describe('cuándo llega al peso de venta', () => {
  it('proyecta el peso de hoy desde la última pesa y calcula la fecha', () => {
    const r = pronosticoAnimal([p('2026-09-01', 300), p('2026-10-01', 330), p('2026-10-31', 360), p('2026-11-30', 390)], 450, HOY);
    // 390 kg el 30/11 + 10 días a 1 kg/día = 400 hoy; faltan 50 kg → 50 días.
    expect(r).toMatchObject({ estado: 'en_camino', pesoHoyKg: 400, dias: 50, fecha: '2027-01-29' });
    expect(textoLlegada(r)).toBe('29/01/2027 (en 50 días)');
  });

  it('un animal que bajó de peso no lleva fecha y no se le suma nada', () => {
    const r = pronosticoAnimal([p('2026-10-01', 300), p('2026-10-31', 310), p('2026-11-30', 295)], 450, HOY);
    expect(r.tendencia.kgDia).toBeLessThan(0);
    expect(r).toMatchObject({ estado: 'no_engorda', fecha: null, dias: null, pesoHoyKg: 295 });
    expect(textoLlegada(r)).toBe('no engorda: revisarlo');
  });

  it('el que ya pasó el peso queda listo hoy', () => {
    const r = pronosticoAnimal([p('2026-10-01', 400), p('2026-11-30', 460)], 450, HOY);
    expect(r).toMatchObject({ estado: 'listo', fecha: HOY, dias: 0 });
  });

  it('el que llega por lo que engordó desde la última pesa también queda listo', () => {
    const r = pronosticoAnimal([p('2026-10-01', 400), p('2026-10-31', 430), p('2026-11-30', 445)], 450, HOY);
    expect(r.estado).toBe('listo');
  });

  it('si la última pesa es vieja, la confianza es baja aunque haya varias', () => {
    const r = pronosticoAnimal([p('2026-08-01', 300), p('2026-09-01', 331), p('2026-10-01', 361)], 450, HOY);
    expect(r.tendencia).toMatchObject({ kgDia: 1, confianza: 'baja', motivo: 'la última pesa es de hace 70 días' });
    expect(r).toMatchObject({ pesoHoyKg: 431, dias: 19, fecha: sumarDias(HOY, 19) });
  });
});

describe('peso de venta por tipo', () => {
  const pesos = [
    { tipo: null, clave: '', pesoKg: 450, avisoDias: 15 },
    { tipo: 'Novilla', clave: 'novilla', pesoKg: 380, avisoDias: 10 },
  ];
  it('el tipo se reconoce sin tildes ni mayúsculas, en singular o plural', () => {
    expect(mismoTipo('Novilla', 'novillas ')).toBe(true);
    expect(mismoTipo('Bueyes', 'buey')).toBe(true);
    expect(mismoTipo('Torete', 'TORETE')).toBe(true);
    expect(mismoTipo('Toro', 'Torete')).toBe(false);
  });

  it('el del tipo manda; si no hay, el de la finca; sin ninguno, null', () => {
    expect(pesoVentaDe('Novillas', pesos)?.pesoKg).toBe(380);
    expect(pesoVentaDe('toro', pesos)?.pesoKg).toBe(450);
    expect(pesoVentaDe('toro', [pesos[1]])).toBeNull();
  });
});

const animal = (arete: string, serie: { fecha: string; pesoKg: number }[], pesoVenta = 450, avisoDias = 15): AnimalPronostico =>
  ({ id: arete, arete, tipo: 'Toro', zona: 'Estabulado', avisoDias, pronostico: pronosticoAnimal(serie, pesoVenta, HOY) });

describe('resumen por zona y aviso de las 6 a. m.', () => {
  const listo = animal('A1', [p('2026-10-01', 400), p('2026-11-30', 460)]);
  const pronto = animal('A2', [p('2026-10-31', 410), p('2026-11-30', 440)]); // 1 kg/día: 450 el 10/12 → ya llega hoy
  const en5 = animal('A3', [p('2026-10-31', 405), p('2026-11-30', 435)]); // 435 + 10 = 445 hoy → 5 días
  const lejos = animal('A4', [p('2026-10-31', 300), p('2026-11-30', 330)]); // 340 hoy → 110 días
  const flaco = animal('A5', [p('2026-10-31', 330), p('2026-11-30', 320)]);
  const nuevo = animal('A6', [p('2026-12-01', 300)]);

  it('cuenta los que ya están, los que llegan dentro del aviso y cuándo llega la mitad', () => {
    const g = resumenGrupo([listo, pronto, en5, lejos, flaco, nuevo]);
    expect(g).toEqual({ cabezas: 6, listos: 2, pronto: 1, sinRitmo: 1, noEngordan: 1, mitad: sumarDias(HOY, 5), ultimo: sumarDias(HOY, 110),
      kgDia: { promedio: 0.73, minimo: -0.33, maximo: 1 } });
  });

  it('un aviso por zona con los aretes; nada si nadie llega pronto', () => {
    const avisos = avisosLleganAlPeso([
      { zonaId: 'z1', zona: 'Estabulado', animales: [listo, pronto, en5, lejos] },
      { zonaId: 'z2', zona: 'Bajo 1', animales: [lejos, flaco] },
    ]);
    expect(avisos).toEqual([{
      tipo: 'llega_al_peso', refId: 'z1', dinero: false,
      texto: `Estabulado: 2 ya están en el peso de venta (A1 y A2); A3 llega al peso el 15/12/2026.`,
    }]);
  });

  it('con muchos animales nombra 3 y dice cuántos más', () => {
    const muchos = ['B1', 'B2', 'B3', 'B4', 'B5'].map((a, i) => animal(a, [p('2026-10-31', 405 - i), p('2026-11-30', 435 - i)]));
    const [aviso] = avisosLleganAlPeso([{ zonaId: 'z', zona: 'Bajo 2', animales: muchos }]);
    expect(aviso.texto).toBe('Bajo 2: 5 llegan al peso desde el 15/12/2026 (B1, B2, B3 y 2 más).');
  });

  it('si se apoya en una pesa vieja, lo dice y recomienda pesar', () => {
    const viejo = animal('V1', [p('2026-08-01', 400), p('2026-09-01', 431), p('2026-10-01', 461)]);
    const [aviso] = avisosLleganAlPeso([{ zonaId: 'z', zona: 'Centro', animales: [viejo] }]);
    expect(aviso.texto).toBe('Centro: V1 ya está en el peso de venta. Es un cálculo con pesas de hace más de 45 días: conviene pesarlos.');
  });

  it('la ventana de aviso es la del peso de venta de cada animal', () => {
    const corto = animal('C1', [p('2026-10-31', 405), p('2026-11-30', 435)], 450, 3); // llega en 5 días, avisa con 3
    expect(avisosLleganAlPeso([{ zonaId: 'z', zona: 'Centro', animales: [corto] }])).toEqual([]);
  });
});

describe('consumo de insumos para los días de inventario', () => {
  const salida = (fecha: string, cantidad: number, deMezcla = false) => ({ fecha, tipo: 'salida' as const, cantidad, deMezcla });

  it('sin salidas en 14 días usa el promedio de 30', () => {
    const c = consumoEstimado([salida(sumarDias(HOY, -20), 30)], HOY, null);
    expect(c).toMatchObject({ diario: 1, fuente: '30 días', promedio14: 0, promedio30: 1 });
  });

  it('sin salidas en 30 días ni receta: no hay consumo', () => {
    expect(consumoEstimado([salida(sumarDias(HOY, -40), 30)], HOY, null)).toMatchObject({ diario: null, fuente: null });
  });

  it('con salidas recientes usa el promedio de 14 días', () => {
    const movs = Array.from({ length: 14 }, (_, i) => salida(sumarDias(HOY, -i), 2));
    expect(consumoEstimado(movs, HOY, null)).toMatchObject({ diario: 2, fuente: '14 días' });
  });

  it('receta cambiada a mitad del período: manda la receta de hoy, no el promedio que arrastra la vieja', () => {
    // 20 días con la receta vieja (10 al día) y 10 con la nueva (20 al día): el promedio de 14 días daría 17,14.
    const movs = Array.from({ length: 30 }, (_, i) => salida(sumarDias(HOY, -i), i < 10 ? 20 : 10, true));
    const c = consumoEstimado(movs, HOY, 20);
    expect(c.promedio14).toBeCloseTo(17.14, 2);
    expect(c).toMatchObject({ diario: 20, fuente: 'receta' });
  });

  it('con receta suma lo que sale aparte del mixer (promedio de 30 días)', () => {
    const movs = [salida(sumarDias(HOY, -1), 20, true), salida(sumarDias(HOY, -3), 30)];
    expect(consumoEstimado(movs, HOY, 20)).toMatchObject({ diario: 21, fuente: 'receta' });
  });
});
