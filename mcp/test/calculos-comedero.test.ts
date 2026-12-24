import { describe, expect, it } from 'vitest';
import { porDia, recetaAjustada, sugerirAjuste, type Lectura, type LecturaComedero } from '../src/calculos/comedero.js';
import { sumarDias } from '../src/calculos/retiro.js';

const HOY = '2026-12-20';
/** Lecturas de una zona, de la más vieja a hoy: ['sobra', 'vacio'] = anteayer sobra, hoy vacío. */
function seguidas(lecturas: (Lectura | null)[], o: { zona?: string; hasta?: string; sobraPct?: number } = {}): LecturaComedero[] {
  const hasta = o.hasta ?? HOY;
  return lecturas.flatMap((l, i) => (l === null ? [] : [{
    fecha: sumarDias(hasta, i - (lecturas.length - 1)), zona: o.zona ?? 'Estabulado', lectura: l, sobraPct: l === 'sobra' ? o.sobraPct ?? null : null,
  }]));
}
const RECETA = '2026-12-01';

describe('lectura de comedero: la sugerencia', () => {
  it('vacío 3 días seguidos: subir 5 %', () => {
    const s = sugerirAjuste(seguidas(['justo', 'vacio', 'vacio', 'vacio']), RECETA, HOY);
    expect(s).toMatchObject({ tipo: 'subir', pct: 5, diasSeguidos: 3, lectura: 'vacio' });
    expect(s.motivo).toMatch(/vacío 3 días seguidos/);
  });

  it('vacío 2 días: todavía no; un día justo en medio corta la racha', () => {
    expect(sugerirAjuste(seguidas(['vacio', 'vacio']), RECETA, HOY)).toMatchObject({ tipo: 'mantener', diasSeguidos: 2 });
    expect(sugerirAjuste(seguidas(['vacio', 'vacio', 'justo', 'vacio']), RECETA, HOY)).toMatchObject({ tipo: 'mantener', diasSeguidos: 1 });
  });

  it('un día sin lectura corta la racha (no se adivina cómo quedó)', () => {
    expect(sugerirAjuste(seguidas(['vacio', 'vacio', null, 'vacio']), RECETA, HOY)).toMatchObject({ tipo: 'mantener', diasSeguidos: 1 });
  });

  it('sobra 2 días seguidos: bajar lo que sobró, entre 5 y 10 %', () => {
    expect(sugerirAjuste(seguidas(['sobra', 'sobra']), RECETA, HOY)).toMatchObject({ tipo: 'bajar', pct: -5, diasSeguidos: 2 });
    expect(sugerirAjuste(seguidas(['sobra', 'sobra'], { sobraPct: 8 }), RECETA, HOY)).toMatchObject({ tipo: 'bajar', pct: -8 });
    expect(sugerirAjuste(seguidas(['sobra', 'sobra'], { sobraPct: 40 }), RECETA, HOY)).toMatchObject({ tipo: 'bajar', pct: -10 });
    expect(sugerirAjuste(seguidas(['sobra', 'sobra'], { sobraPct: 2 }), RECETA, HOY)).toMatchObject({ tipo: 'bajar', pct: -5 });
  });

  it('sobra un solo día: esperar', () => {
    const s = sugerirAjuste(seguidas(['justo', 'sobra']), RECETA, HOY);
    expect(s).toMatchObject({ tipo: 'mantener', diasSeguidos: 1, lectura: 'sobra' });
    expect(s.motivo).toMatch(/si sobra mañana también/);
  });

  it('justo: mantener', () => {
    expect(sugerirAjuste(seguidas(['vacio', 'vacio', 'justo']), RECETA, HOY)).toMatchObject({ tipo: 'mantener', lectura: 'justo', pct: 0 });
  });

  it('sin lecturas, o la última es vieja: no sugiere nada', () => {
    expect(sugerirAjuste([], RECETA, HOY)).toMatchObject({ tipo: 'sin_lecturas' });
    const viejas = sugerirAjuste(seguidas(['vacio', 'vacio', 'vacio'], { hasta: '2026-12-17' }), RECETA, HOY);
    expect(viejas).toMatchObject({ tipo: 'sin_lecturas' });
    expect(viejas.motivo).toMatch(/17\/12\/2026/);
    // Ayer todavía cuenta (la de hoy no se ha anotado).
    expect(sugerirAjuste(seguidas(['vacio', 'vacio', 'vacio'], { hasta: '2026-12-19' }), RECETA, HOY)).toMatchObject({ tipo: 'subir' });
  });

  it('una lectura con fecha futura no cuenta', () => {
    expect(sugerirAjuste(seguidas(['vacio', 'vacio', 'vacio'], { hasta: '2026-12-22' }), RECETA, HOY)).toMatchObject({ tipo: 'mantener', diasSeguidos: 1 });
  });

  it('después de cambiar la receta solo cuentan las lecturas con la nueva (la del día del cambio es de la vieja)', () => {
    const lecturas = seguidas(['vacio', 'vacio', 'vacio', 'vacio', 'vacio']);
    expect(sugerirAjuste(lecturas, '2026-12-18', HOY)).toMatchObject({ tipo: 'mantener', diasSeguidos: 2 });
    expect(sugerirAjuste(lecturas, '2026-12-18', HOY).motivo).toMatch(/desde que empezó la receta del 18\/12\/2026/);
    expect(sugerirAjuste(lecturas, '2026-12-17', HOY)).toMatchObject({ tipo: 'subir', diasSeguidos: 3 });
    const hoyCambio = sugerirAjuste(lecturas, HOY, HOY);
    expect(hoyCambio).toMatchObject({ tipo: 'mantener', diasSeguidos: 0 });
    expect(hoyCambio.motivo).toMatch(/receta anterior/);
  });

  it('dos zonas: si las dos coinciden cuenta; si una sobra y la otra no, es el reparto y no la receta', () => {
    const a = seguidas(['vacio', 'vacio', 'vacio'], { zona: 'Estabulado 1' });
    const b = seguidas(['vacio', 'vacio', 'vacio'], { zona: 'Estabulado 2' });
    expect(sugerirAjuste([...a, ...b], RECETA, HOY)).toMatchObject({ tipo: 'subir' });
    const mezcla = sugerirAjuste([...a, ...seguidas(['sobra', 'sobra', 'sobra'], { zona: 'Estabulado 2' })], RECETA, HOY);
    expect(mezcla).toMatchObject({ tipo: 'mantener', lectura: 'mixto' });
    expect(mezcla.motivo).toMatch(/Estabulado 1: vacío; Estabulado 2: con sobra/);
    expect(mezcla.motivo).toMatch(/En una falta y en otra sobra: .*reparte el mixer/);
  });

  it('mixto: el texto dice la combinación que de verdad hubo', () => {
    const a = seguidas(['vacio'], { zona: 'Estabulado 1' });
    const conJusto = sugerirAjuste([...a, ...seguidas(['justo'], { zona: 'Estabulado 2' })], RECETA, HOY);
    expect(conJusto.motivo).toMatch(/Estabulado 1: vacío; Estabulado 2: justo/);
    expect(conJusto.motivo).toMatch(/Ninguna sobró, pero en una no quedó nada/);
    expect(conJusto.motivo).not.toMatch(/sobra/);
    const justoSobra = sugerirAjuste([...seguidas(['justo'], { zona: 'Estabulado 1' }), ...seguidas(['sobra'], { zona: 'Estabulado 2' })], RECETA, HOY);
    expect(justoSobra.motivo).toMatch(/Ninguna quedó vacía, pero en una sobró/);
  });

  it('el número de cabezas cambió desde que empezó la receta: primero se ajusta por cabeza', () => {
    const lecturas = seguidas(['vacio', 'vacio', 'vacio']);
    // 10 → 20: la receta de 50 kg para 10 pasa a 100 kg, no a 52,5 kg.
    const mas = sugerirAjuste(lecturas, RECETA, HOY, { cabezasReceta: 10, cabezasHoy: 20 });
    expect(mas).toMatchObject({ tipo: 'por_cabeza', factor: 2, pct: 100, cabezas: { receta: 10, hoy: 20 } });
    expect(mas.motivo).toMatch(/empezó con 10 cabezas y hoy hay 20/);
    expect(mas.motivo).toMatch(/a cada animal le toca menos/);
    expect(recetaAjustada([{ insumo: 'Coquito', unidad: 'kg', cantidadDiaria: 50 }], mas.pct)[0].sugerida).toBe(100);
    // 20 → 10 (se vendieron): bajar a la mitad, aunque el comedero sobre.
    const menos = sugerirAjuste(seguidas(['sobra', 'sobra']), RECETA, HOY, { cabezasReceta: 20, cabezasHoy: 10 });
    expect(menos).toMatchObject({ tipo: 'por_cabeza', factor: 0.5, pct: -50 });
    expect(menos.motivo).toMatch(/a cada animal le toca más/);
    // Iguales: la regla de siempre.
    expect(sugerirAjuste(lecturas, RECETA, HOY, { cabezasReceta: 10, cabezasHoy: 10 })).toMatchObject({ tipo: 'subir', factor: 1.05 });
  });

  it('un cambio pequeño de cabezas (menos de 5 %) no tapa las lecturas; se menciona de paso', () => {
    // 50 → 49 (−2 %) y el comedero vacío 5 días: falta comida; nunca bajar.
    const vacio = seguidas(['vacio', 'vacio', 'vacio', 'vacio', 'vacio']);
    const menos = sugerirAjuste(vacio, RECETA, HOY, { cabezasReceta: 50, cabezasHoy: 49 });
    expect(menos).toMatchObject({ tipo: 'subir', pct: 5, diasSeguidos: 5 });
    expect(menos.cabezas).toBeUndefined();
    expect(menos.motivo).toMatch(/De paso: la receta empezó con 50 cabezas y hoy hay 49 \(2 % menos\); es menos de 5 %/);
    expect(sugerirAjuste(seguidas(['vacio', 'vacio', 'vacio']), RECETA, HOY, { cabezasReceta: 50, cabezasHoy: 49 })).toMatchObject({ tipo: 'subir' });
    // Con 2 días vacío todavía no sube, pero tampoco baja.
    expect(sugerirAjuste(seguidas(['vacio', 'vacio']), RECETA, HOY, { cabezasReceta: 50, cabezasHoy: 49 })).toMatchObject({ tipo: 'mantener', pct: 0 });
    // 50 → 51 (+2 %) con sobra 2 días: sobra comida; nunca subir.
    const sobra = seguidas(['sobra', 'sobra'], { sobraPct: 8 });
    const mas = sugerirAjuste(sobra, RECETA, HOY, { cabezasReceta: 50, cabezasHoy: 51 });
    expect(mas).toMatchObject({ tipo: 'bajar', pct: -8, diasSeguidos: 2 });
    expect(mas.motivo).toMatch(/hoy hay 51 \(2 % más\)/);
    expect(sugerirAjuste(seguidas(['sobra', 'sobra', 'sobra']), RECETA, HOY, { cabezasReceta: 50, cabezasHoy: 51 }).pct).toBeLessThan(0);
    // El umbral: de 5 % para arriba, por cabeza (20 → 21 y 100 → 95); 4 de 100, todavía las lecturas.
    expect(sugerirAjuste(vacio, RECETA, HOY, { cabezasReceta: 20, cabezasHoy: 21 })).toMatchObject({ tipo: 'por_cabeza', pct: 5 });
    expect(sugerirAjuste(vacio, RECETA, HOY, { cabezasReceta: 100, cabezasHoy: 95 })).toMatchObject({ tipo: 'por_cabeza', pct: -5 });
    expect(sugerirAjuste(vacio, RECETA, HOY, { cabezasReceta: 100, cabezasHoy: 96 })).toMatchObject({ tipo: 'subir' });
  });

  it('un cambio pequeño de cabezas no corta la racha; uno de 5 % o más sí, también si salen de a poco', () => {
    const vacio = seguidas(['vacio', 'vacio', 'vacio', 'vacio', 'vacio']);
    // El 18 salió uno (50 → 49): la racha sigue.
    const uno = { '2026-12-16': 50, '2026-12-17': 50, '2026-12-18': 50, '2026-12-19': 49, '2026-12-20': 49 };
    expect(sugerirAjuste(vacio, RECETA, HOY, { cabezasDeLectura: uno, cabezasReceta: 50, cabezasHoy: 49 })).toMatchObject({ tipo: 'subir', diasSeguidos: 5 });
    const sobra = seguidas(['sobra', 'sobra']);
    expect(sugerirAjuste(sobra, RECETA, HOY, { cabezasDeLectura: { '2026-12-19': 50, '2026-12-20': 51 }, cabezasReceta: 50, cabezasHoy: 51 }))
      .toMatchObject({ tipo: 'bajar', diasSeguidos: 2 });
    // Salen de a uno (50, 49, 48, 47, 46): de 47 a 46 es 2 % y de 48 a 46, 4 %; de 49 a 46 ya es 6 %: corta ahí.
    const deAPoco = { '2026-12-16': 50, '2026-12-17': 49, '2026-12-18': 48, '2026-12-19': 47, '2026-12-20': 46 };
    const s = sugerirAjuste(vacio, RECETA, HOY, { cabezasDeLectura: deAPoco });
    expect(s).toMatchObject({ tipo: 'subir', diasSeguidos: 3 });
    expect(s.motivo).toMatch(/desde que cambió el número de animales/);
  });

  it('la racha se corta el día en que cambia el número de cabezas', () => {
    const lecturas = seguidas(['vacio', 'vacio', 'vacio', 'vacio']);
    // Las lecturas del 17 y 18 midieron lo que comieron 10; las del 19 y 20, lo que comieron 12.
    const cabezasDeLectura = { '2026-12-17': 10, '2026-12-18': 10, '2026-12-19': 12, '2026-12-20': 12 };
    const s = sugerirAjuste(lecturas, RECETA, HOY, { cabezasDeLectura });
    expect(s).toMatchObject({ tipo: 'mantener', diasSeguidos: 2, lectura: 'vacio' });
    expect(s.motivo).toMatch(/desde que cambió el número de animales/);
    expect(sugerirAjuste(lecturas, RECETA, HOY, { cabezasDeLectura: { ...cabezasDeLectura, '2026-12-18': 12 } })).toMatchObject({ tipo: 'subir', diasSeguidos: 3 });
  });

  it('un día con la mezcla anulada no cuenta: corta la racha, y si es el último lo dice', () => {
    const lecturas = seguidas(['vacio', 'vacio', 'vacio', 'vacio']);
    // La lectura del 19 mide la mezcla del 18, que se anuló.
    expect(sugerirAjuste(lecturas, RECETA, HOY, { anuladas: ['2026-12-19'] })).toMatchObject({ tipo: 'mantener', diasSeguidos: 1 });
    const hoyAnulada = sugerirAjuste(lecturas, RECETA, HOY, { anuladas: [HOY] });
    expect(hoyAnulada).toMatchObject({ tipo: 'mantener', diasSeguidos: 0 });
    expect(hoyAnulada.motivo).toMatch(/La mezcla del 19\/12\/2026 está anulada: la lectura del 20\/12\/2026 no dice cómo comen/);
  });

  it('por día: de la más nueva a la más vieja, con el promedio de lo que sobró', () => {
    const d = porDia([
      { fecha: '2026-12-19', zona: 'B', lectura: 'sobra', sobraPct: 10 },
      { fecha: '2026-12-20', zona: 'A', lectura: 'justo', sobraPct: null },
      { fecha: '2026-12-19', zona: 'A', lectura: 'sobra', sobraPct: 20 },
    ]);
    expect(d).toEqual([
      { fecha: '2026-12-20', lectura: 'justo', zonas: ['A'], sobraPct: null, porZona: [{ zona: 'A', lectura: 'justo' }] },
      { fecha: '2026-12-19', lectura: 'sobra', zonas: ['A', 'B'], sobraPct: 15, porZona: [{ zona: 'A', lectura: 'sobra' }, { zona: 'B', lectura: 'sobra' }] },
    ]);
  });

  it('la receta ajustada, insumo por insumo', () => {
    const lineas = [{ insumo: 'Coquito', unidad: 'kg', cantidadDiaria: 50 }, { insumo: 'Paca', unidad: 'paca', cantidadDiaria: 3 }];
    expect(recetaAjustada(lineas, 5)).toEqual([
      { insumo: 'Coquito', unidad: 'kg', cantidadDiaria: 50, sugerida: 52.5, diferencia: 2.5 },
      { insumo: 'Paca', unidad: 'paca', cantidadDiaria: 3, sugerida: 3.15, diferencia: 0.15 },
    ]);
    expect(recetaAjustada(lineas, -8)[0]).toMatchObject({ sugerida: 46, diferencia: -4 });
    expect(recetaAjustada(lineas, 0)[1]).toMatchObject({ sugerida: 3, diferencia: 0 });
  });
});
