import { describe, expect, it } from 'vitest';
import {
  cierreAnimal, comidaDelMixer, diasEnZonas, motivoSinConversion, promedioLotes, puntoDePartida, totalesCierre,
  type ComidaAnimal, type DatosCierreAnimal, type DatosPartida, type MezclaDelDia,
} from '../src/calculos/cierre.js';
import type { Mov } from '../src/calculos/ganado.js';

const EST = 'est';
const mov = (fecha: string, destino: string | null, motivo: Mov['motivo'] = 'traslado', orden = '1'): Mov =>
  ({ animalId: 'a', fecha, orden, zonaOrigenId: null, zonaDestinoId: destino, motivo });

const comida = (c: Partial<ComidaAnimal> = {}): ComidaAnimal => ({ kg: 0, otras: [], diasEstabulado: 0, diasConMixer: 0, ...c });

function datos(d: Partial<DatosCierreAnimal> = {}): DatosCierreAnimal {
  return {
    arete: 'T1', tipo: 'Toro', fechaIngreso: '2026-11-01', fechaVenta: '2026-12-01',
    pesoIngresoKg: 300, pesoVentaKg: 360, totalCompra: 400_000, costos: 30_000, alimento: 24_000,
    comida: comida({ kg: 300, diasEstabulado: 30, diasConMixer: 30 }),
    liquidacion: { monto: 540_000, comision: 18_900, adelanto: 0, flete: 5_000, neto: 86_100 },
    ...d,
  };
}

describe('diasEnZonas', () => {
  it('cuenta desde el día que entra y hasta el día antes de la venta', () => {
    const dias = diasEnZonas([mov('2026-11-01', 'potrero', 'ingreso'), mov('2026-11-03', EST), mov('2026-11-06', null, 'venta')],
      new Set([EST]), '2026-11-01', '2026-11-06');
    expect(dias).toEqual(['2026-11-03', '2026-11-04', '2026-11-05']);
  });

  it('respeta varios movimientos el mismo día (el último manda) y la salida es definitiva', () => {
    const dias = diasEnZonas([
      mov('2026-11-01', EST, 'ingreso', '1'), mov('2026-11-02', 'potrero', 'traslado', '2'), mov('2026-11-02', EST, 'traslado', '3'),
      mov('2026-11-03', null, 'muerte'), mov('2026-11-04', EST),
    ], new Set([EST]), '2026-11-01', '2026-11-06');
    expect(dias).toEqual(['2026-11-01', '2026-11-02']);
  });

  it('nunca en el estabulado: ningún día', () => {
    expect(diasEnZonas([mov('2026-11-01', 'potrero', 'ingreso')], new Set([EST]), '2026-11-01', '2026-11-10')).toEqual([]);
  });
});

describe('comidaDelMixer', () => {
  const mezclas = new Map<string, MezclaDelDia>([
    ['2026-11-01', { cabezas: 4, lineas: [{ insumo: 'Coquito', unidad: 'kg', cantidad: 40 }, { insumo: 'Paca', unidad: 'paca', cantidad: 2 }] }],
    ['2026-11-02', { cabezas: 5, lineas: [{ insumo: 'Coquito', unidad: 'kg', cantidad: 40 }, { insumo: 'Paca', unidad: 'paca', cantidad: 2 }] }],
  ]);

  it('su parte de cada día; lo que no va en kilos queda aparte', () => {
    const c = comidaDelMixer(['2026-11-01', '2026-11-02'], mezclas);
    expect(c.kg).toBe(18); // 40/4 + 40/5
    expect(c.otras).toEqual([{ insumo: 'Paca', unidad: 'paca', cantidad: 0.9 }]);
    expect(c).toMatchObject({ diasEstabulado: 2, diasConMixer: 2 });
  });

  it('días en el estabulado sin mezcla aplicada no suman', () => {
    const c = comidaDelMixer(['2026-11-01', '2026-11-03'], mezclas);
    expect(c).toMatchObject({ kg: 10, diasEstabulado: 2, diasConMixer: 1 });
  });
});

describe('cierreAnimal', () => {
  it('kilos ganados, costo por kilo, conversión y ganancia de la liquidación', () => {
    const c = cierreAnimal(datos());
    expect(c).toMatchObject({
      dias: 30, kgGanados: 60, kgPorDia: 2, compra: 400_000, alimento: 24_000, otrosCostos: 6_000, costosFinca: 30_000,
      costoKgGanado: 500, alimentoKg: 300, conversion: 5, sinConversion: null, ingreso: 540_000, ganancia: 86_100, gananciaPorDia: 2870,
      sinCompra: false,
    });
  });

  it('bajó de peso: sin costo por kilo ni conversión, la ganancia sigue', () => {
    const c = cierreAnimal(datos({ pesoVentaKg: 290 }));
    expect(c).toMatchObject({ kgGanados: -10, kgPorDia: -0.33, costoKgGanado: null, conversion: null, sinConversion: 'no ganó peso', ganancia: 86_100 });
  });

  it('ganó cero kilos', () => {
    expect(cierreAnimal(datos({ pesoVentaKg: 300 }))).toMatchObject({ kgGanados: 0, costoKgGanado: null, conversion: null });
  });

  it('sin peso de venta: sin kilos ganados', () => {
    const c = cierreAnimal(datos({ pesoVentaKg: 0 }));
    expect(c).toMatchObject({ pesoVentaKg: null, kgGanados: null, kgPorDia: null, costoKgGanado: null, conversion: null, sinConversion: 'faltan los pesos' });
  });

  it('nunca estuvo en el estabulado: sin alimento ni conversión', () => {
    const c = cierreAnimal(datos({ alimento: 0, comida: comida() }));
    expect(c).toMatchObject({ alimentoKg: null, conversion: null, otrosCostos: 30_000 });
    expect(c.sinConversion).toMatch(/no estuvo en el estabulado/);
  });

  it('parte del tiempo en potrero: no hay conversión honesta', () => {
    const c = cierreAnimal(datos({ comida: comida({ kg: 200, diasEstabulado: 20, diasConMixer: 20 }) }));
    expect(c.alimentoKg).toBe(200);
    expect(c.conversion).toBeNull();
    expect(c.sinConversion).toBe('pasó 10 días fuera del estabulado (el pasto no se pesa)');
  });

  it('solo pacas en la receta: no hay kilos de alimento', () => {
    const c = cierreAnimal(datos({ comida: comida({ kg: 0, otras: [{ insumo: 'Paca', unidad: 'paca', cantidad: 15 }], diasEstabulado: 30, diasConMixer: 30 }) }));
    expect(c).toMatchObject({ alimentoKg: 0, conversion: null, sinConversion: 'la receta no lleva nada en kilos' });
  });

  it('kilos y pacas: la conversión cuenta solo los kilos', () => {
    const c = cierreAnimal(datos({ comida: comida({ kg: 300, otras: [{ insumo: 'Paca', unidad: 'paca', cantidad: 15 }], diasEstabulado: 30, diasConMixer: 30 }) }));
    expect(c.conversion).toBe(5);
    expect(c.alimentoOtras).toHaveLength(1);
  });

  it('vendido el mismo día que entró: sin días ni por día', () => {
    const c = cierreAnimal(datos({ fechaVenta: '2026-11-01', comida: comida() }));
    expect(c).toMatchObject({ dias: 0, kgPorDia: null, gananciaPorDia: null });
  });

  it('sin línea de compra', () => {
    expect(cierreAnimal(datos({ totalCompra: 0 })).sinCompra).toBe(true);
  });
});

describe('puntoDePartida', () => {
  const base = (d: Partial<DatosPartida> = {}): DatosPartida => ({
    fechaIngreso: '2026-08-01', pesoIngresoKg: 400, fechaVenta: '2026-12-01', cargado: false, fechaCarga: '2026-08-01',
    migrado: false, lineaCompra: { monto: 400_000, precioKg: 1000 }, pesas: [], ...d,
  });

  it('comprado: el peso y la fecha de ingreso', () => {
    expect(puntoDePartida(base({ fechaCarga: '2026-11-20' }))).toEqual({ partida: { fecha: '2026-08-01', pesoKg: 400, origen: 'ingreso' }, sinPartida: null });
  });

  it('cargado el mismo día que entró: como si se hubiera comprado ese día', () => {
    expect(puntoDePartida(base({ cargado: true, lineaCompra: null })).partida).toEqual({ fecha: '2026-08-01', pesoKg: 400, origen: 'ingreso' });
  });

  it('cargado después de entrar: desde el día que se cargó, con el peso de ese día', () => {
    expect(puntoDePartida(base({ cargado: true, lineaCompra: null, fechaCarga: '2026-11-01' })))
      .toEqual({ partida: { fecha: '2026-11-01', pesoKg: 400, origen: 'carga' }, sinPartida: null });
  });

  it('cargado el día de la venta o después: no hay peso de partida', () => {
    for (const fechaCarga of ['2026-12-01', '2026-12-24']) {
      const r = puntoDePartida(base({ cargado: true, lineaCompra: null, fechaCarga }));
      expect(r.partida).toBeNull();
      expect(r.sinPartida).toMatch(/se cargó con cargar_inventario el día de la venta o después/);
    }
  });

  it('migrado con otro peso en la ficha: el de la compra (monto ÷ ₡/kg)', () => {
    expect(puntoDePartida(base({ migrado: true, pesoIngresoKg: 380, lineaCompra: { monto: 300_000, precioKg: 1000 } })).partida)
      .toEqual({ fecha: '2026-08-01', pesoKg: 300, origen: 'app_vieja' });
  });

  it('migrado con la compra igual a la ficha y una pesa igual: desde la última pesa antes de la venta', () => {
    const pesas = [{ fecha: '2026-09-15', pesoKg: 360 }, { fecha: '2026-10-20', pesoKg: 400 }, { fecha: '2026-12-05', pesoKg: 420 }];
    expect(puntoDePartida(base({ migrado: true, pesas })).partida).toEqual({ fecha: '2026-10-20', pesoKg: 400, origen: 'pesa' });
    // Si la última pesa no es igual, la ficha se toma como la de compra.
    expect(puntoDePartida(base({ migrado: true, pesas: [{ fecha: '2026-10-20', pesoKg: 410 }] })).partida?.origen).toBe('ingreso');
  });

  it('migrado sin ₡/kg: la ficha', () => {
    expect(puntoDePartida(base({ migrado: true, lineaCompra: { monto: 155_000, precioKg: 0 } })).partida?.origen).toBe('ingreso');
    expect(puntoDePartida(base({ migrado: true, lineaCompra: null })).partida?.origen).toBe('ingreso');
  });
});

describe('cierreAnimal desde un punto de partida', () => {
  it('kilos, kg por día, costo por kilo y conversión desde la carga; días en finca y ganancia por día desde el ingreso', () => {
    // Entró el 1 de agosto, se cargó el 1 de noviembre con 400 kg y se vendió el 1 de diciembre con 433 kg.
    const c = cierreAnimal(datos({
      fechaIngreso: '2026-08-01', desde: '2026-11-01', origenPeso: 'carga', pesoIngresoKg: 400, pesoVentaKg: 433,
      costos: 244_000, alimento: 244_000, costosDesde: 60_000, comida: comida({ kg: 300, diasEstabulado: 30, diasConMixer: 30 }),
    }));
    expect(c).toMatchObject({
      dias: 122, diasMedidos: 30, desde: '2026-11-01', origenPeso: 'carga', kgGanados: 33, kgPorDia: 1.1,
      costosFinca: 244_000, costosDesde: 60_000, costoKgGanado: 1818.18, conversion: 9.09, gananciaPorDia: 705.74,
    });
  });

  it('sin punto de partida: no se mide lo que ganó, la ganancia sí', () => {
    const c = cierreAnimal(datos({ pesoIngresoKg: 0, sinPartida: 'se cargó con cargar_inventario el día de la venta o después: no hay un peso de antes' }));
    expect(c).toMatchObject({ pesoIngresoKg: null, kgGanados: null, costoKgGanado: null, conversion: null, ganancia: 86_100 });
    expect(c.sinPartida).toMatch(/cargar_inventario/);
  });

  it('un peso de entrada de 1 kg (precio por cabeza) no se cree', () => {
    const c = cierreAnimal(datos({ pesoIngresoKg: 1 }));
    expect(c).toMatchObject({ pesoIngresoKg: null, kgGanados: null, sinPartida: 'el peso de entrada (1 kg) no parece real' });
  });

  it('los totales cuentan los días y los costos desde cada punto de partida', () => {
    const liq = { monto: 0, comision: 0, adelanto: 0, flete: 0, neto: 0 };
    const cargado = cierreAnimal(datos({ fechaIngreso: '2026-08-01', desde: '2026-11-01', pesoIngresoKg: 400, pesoVentaKg: 433, costos: 244_000, costosDesde: 60_000 }));
    const comprado = cierreAnimal(datos({ arete: 'T2', costos: 30_000 })); // 60 kg en 30 días
    const t = totalesCierre([cargado, comprado], liq);
    expect(t).toMatchObject({ kgGanados: 93, kgPorDia: 1.55, costoKgGanado: 967.74, costosFinca: 274_000, diasPromedio: 76 }); // 93 ÷ 60; 90.000 ÷ 93
  });
});

describe('motivoSinConversion', () => {
  it('días del estabulado sin mezcla', () => {
    expect(motivoSinConversion({ dias: 30, kgGanados: 60, diasEstabulado: 30, diasConMixer: 29, alimentoKg: 290 }))
      .toBe('1 día en el estabulado sin mezcla del mixer aplicada');
  });
});

describe('totalesCierre', () => {
  const liq = { monto: 1_000_000, comision: 35_000, adelanto: 10_000, flete: 8_000, neto: 120_000 };

  it('kilos y costo por kilo solo con los que tienen los dos pesos; conversión solo con los que la tienen', () => {
    const a = cierreAnimal(datos());
    const b = cierreAnimal(datos({ arete: 'T2', pesoVentaKg: 0, costos: 10_000, alimento: 0, comida: comida() }));
    const c = cierreAnimal(datos({ arete: 'T3', pesoIngresoKg: 300, pesoVentaKg: 340, costos: 20_000, alimento: 16_000,
      comida: comida({ kg: 200, diasEstabulado: 20, diasConMixer: 20 }) }));
    const t = totalesCierre([a, b, c], liq);
    expect(t).toMatchObject({
      cabezas: 3, diasPromedio: 30, conPesos: 2, pesoIngresoKg: 600, pesoVentaKg: 700, kgGanados: 100, kgPorDia: 1.67,
      costosFinca: 60_000, costoKgGanado: 500, // (30.000 + 20.000) / 100
      alimentoKg: 500, conConversion: 1, conversion: 5,
      ingreso: 1_000_000, ganancia: 120_000, gananciaPorCabeza: 40_000, gananciaPorDia: 1333.33,
    });
  });

  it('nadie con pesos: sin kilos', () => {
    const t = totalesCierre([cierreAnimal(datos({ pesoVentaKg: 0 }))], liq);
    expect(t).toMatchObject({ conPesos: 0, kgGanados: null, kgPorDia: null, costoKgGanado: null, conversion: null });
  });

  it('el lote junto bajó de peso: sin costo por kilo', () => {
    const t = totalesCierre([cierreAnimal(datos({ pesoVentaKg: 280 })), cierreAnimal(datos({ arete: 'T2', pesoVentaKg: 310 }))], liq);
    expect(t.kgGanados).toBe(-10);
    expect(t.costoKgGanado).toBeNull();
  });
});

describe('promedioLotes', () => {
  it('promedio simple; un dato que falta no cuenta', () => {
    const liq = { monto: 0, comision: 0, adelanto: 0, flete: 0, neto: 60_000 };
    const uno = totalesCierre([cierreAnimal(datos())], liq);
    const dos = totalesCierre([cierreAnimal(datos({ pesoVentaKg: 0 }))], { ...liq, neto: 30_000 });
    expect(promedioLotes([uno, dos])).toEqual({
      lotes: 2, kgPorDia: 2, costoKgGanado: 500, conversion: 5, gananciaPorCabeza: 45_000, gananciaPorDia: 1500,
    });
  });
});
