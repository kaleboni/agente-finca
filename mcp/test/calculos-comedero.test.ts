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
    expect(mezcla.motivo).toMatch(/reparte el mixer/);
  });

  it('por día: de la más nueva a la más vieja, con el promedio de lo que sobró', () => {
    const d = porDia([
      { fecha: '2026-12-19', zona: 'B', lectura: 'sobra', sobraPct: 10 },
      { fecha: '2026-12-20', zona: 'A', lectura: 'justo', sobraPct: null },
      { fecha: '2026-12-19', zona: 'A', lectura: 'sobra', sobraPct: 20 },
    ]);
    expect(d).toEqual([
      { fecha: '2026-12-20', lectura: 'justo', zonas: ['A'], sobraPct: null },
      { fecha: '2026-12-19', lectura: 'sobra', zonas: ['A', 'B'], sobraPct: 15 },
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
