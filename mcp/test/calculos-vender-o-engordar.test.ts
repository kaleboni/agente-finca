import { describe, expect, it } from 'vitest';
import type { PrecioSubasta } from '../src/calculos/precios-subasta.js';
import { decidirVenta, valorNeto, type EntradaDecision } from '../src/calculos/vender-o-engordar.js';

const HOY = '2026-12-20';
const p = (pesoMinKg: number, pesoMaxKg: number, precioKg: number, extra: Partial<PrecioSubasta> = {}): PrecioSubasta => ({
  fecha: '2026-12-14', subasta: 'Maleco', categoria: 'macho_cebu', pesoMinKg, pesoMaxKg, precioMinKg: precioKg - 100, precioKg, precioMaxKg: precioKg + 100, ...extra,
});
// En el rango más pesado el kilo se paga ₡150 menos, como suele pasar en las subastas.
const SUBASTAS = [p(301, 400, 1500), p(401, 600, 1350)];

const entrada = (e: Partial<EntradaDecision> = {}): EntradaDecision => ({
  pesoHoyKg: 380, kgDia: 1, motivoPeso: null, pesoVentaKg: null, categoria: 'macho_cebu', subastas: SUBASTAS,
  precioFijadoKg: null, precioConsultaKg: null, costoDia: 500, comisionPct: 0, flete: 0, hoy: HOY, ...e,
});

describe('vender o seguir engordando', () => {
  it('el salto de rango: conviene seguir hasta el último día en 301–400 kg y no pasarse', () => {
    const d = decidirVenta(entrada());
    expect(d.hoy).toMatchObject({ pesoKg: 380, precioKg: 1500, valorNeto: 570000, diferencia: 0 });
    expect(d.salto).toEqual({ dias: 21, desde: '301–400 kg', hacia: '401–600 kg', cambioKg: -150 });
    expect(d.escenarios.map((s) => [s.dias, s.nota, s.pesoKg, s.precioKg, s.diferencia])).toEqual([
      [15, null, 395, 1500, 15000],
      [20, 'último día en 301–400 kg', 400, 1500, 20000],
      [30, null, 410, 1350, -31500],
      [45, null, 425, 1350, -18750],
      [60, null, 440, 1350, -6000],
    ]);
    expect(d.estado).toBe('seguir');
    expect(d.mejor!.dias).toBe(20);
    expect(d.recomendacion).toMatch(/^Le conviene seguir 20 días más \(hasta el 09\/01\/2027\): deja ₡20\s000 más$/);
    expect(d.motivo).toMatch(/engorda unos 20 kg: vale ₡30\s000 más y tenerlo cuesta ₡10\s000 \(último día en 301–400 kg\)/);
    expect(d.confianza).toBe('alta');
  });

  it('si tenerlo cuesta más de lo que engorda antes del salto: vender ya, y la razón es el salto', () => {
    const d = decidirVenta(entrada({ costoDia: 1600 }));
    expect(d.estado).toBe('vender_ya');
    expect(d.recomendacion).toBe('Conviene vender ya');
    expect(d.motivo).toMatch(/^en 21 días pasa a 401–600 kg, donde el kilo se paga ₡150 menos$/);
  });

  it('sin salto que lo explique, la razón es que el engorde no paga el costo', () => {
    const d = decidirVenta(entrada({ precioFijadoKg: 1000, costoDia: 1200 }));
    expect(d.estado).toBe('vender_ya');
    expect(d.motivo).toMatch(/^lo que engorda no paga lo que cuesta tenerlo: en 15 días sube ₡15\s000 y cuesta ₡18\s000$/);
  });

  it('sin ritmo de engorde (solo el peso de entrada) no compara, pero sí da el valor de hoy', () => {
    const d = decidirVenta(entrada({ kgDia: null, motivoPeso: 'solo tiene el peso de entrada: falta pesarlo' }));
    expect(d).toMatchObject({ estado: 'sin_ritmo', escenarios: [], mejor: null, confianza: 'baja', recomendacion: 'No se puede comparar' });
    expect(d.hoy.valorNeto).toBe(570000);
    expect(d.motivo).toMatch(/hay que pesarlo/);
  });

  it('sin precio: sin sexo no hay categoría; con categoría sin subastas, lo dice', () => {
    const sinSexo = decidirVenta(entrada({ categoria: null }));
    expect(sinSexo).toMatchObject({ estado: 'sin_precio', fuentePrecio: null, mejor: null });
    expect(sinSexo.hoy.valorNeto).toBeNull();
    expect(sinSexo.motivo).toMatch(/^no se sabe si es macho o hembra.*fije un precio de mercado/);
    const sinSubasta = decidirVenta(entrada({ categoria: 'hembra_cebu' }));
    expect(sinSubasta.motivo).toMatch(/^no hay precios de subasta recientes de su categoría y peso/);
  });

  it('el precio fijado a mano gana sobre la subasta (sin rangos ni salto); el que se pregunta gana sobre los dos', () => {
    const fijado = decidirVenta(entrada({ precioFijadoKg: 1400 }));
    expect(fijado).toMatchObject({ fuentePrecio: 'fijado', salto: null });
    expect(fijado.hoy).toMatchObject({ precioKg: 1400, rango: null });
    expect(fijado.escenarios.map((s) => s.dias)).toEqual([15, 30, 45, 60]);
    expect(fijado.escenarios.every((s) => s.precioKg === 1400)).toBe(true);
    const consulta = decidirVenta(entrada({ precioFijadoKg: 1400, precioConsultaKg: 1600 }));
    expect(consulta.fuentePrecio).toBe('consulta');
    expect(consulta.hoy.valorNeto).toBe(608000);
  });

  it('sin costos anotados se cuenta en ₡0 y baja la confianza', () => {
    const d = decidirVenta(entrada({ costoDia: null, precioFijadoKg: 1400 }));
    expect(d.escenarios.every((s) => s.costo === 0)).toBe(true);
    expect(d.avisos).toEqual(['no tiene costos anotados: se cuenta en ₡0 por día']);
    expect(d.confianza).toBe('baja');
  });

  it('pocas pesas o pesa vieja también bajan la confianza', () => {
    const d = decidirVenta(entrada({ motivoPeso: 'solo 2 pesas' }));
    expect(d.avisos).toEqual(['solo 2 pesas']);
    expect(d.confianza).toBe('baja');
  });

  it('suma el día en que llega al peso de venta; el que ya lo pasó lo dice si conviene seguir', () => {
    const llega = decidirVenta(entrada({ pesoVentaKg: 390, precioFijadoKg: 1400 }));
    expect(llega.escenarios.map((s) => [s.dias, s.nota])).toEqual([[10, 'llega al peso de venta'], [15, null], [30, null], [45, null], [60, null]]);
    const paso = decidirVenta(entrada({ pesoVentaKg: 350, precioFijadoKg: 1400 }));
    expect(paso.escenarios.map((s) => s.nota)).toEqual([null, null, null, null]);
    expect(paso.estado).toBe('seguir');
    expect(paso.motivo).toMatch(/; ya pasó el peso de venta de la finca$/);
  });

  it('el que baja de peso: vender ya y revisarlo', () => {
    const d = decidirVenta(entrada({ kgDia: -0.5 }));
    expect(d.estado).toBe('vender_ya');
    expect(d.motivo).toBe('está bajando de peso (-0,5 kg/día): conviene revisarlo');
    expect(d.escenarios[0]).toMatchObject({ dias: 15, pesoKg: 372.5 });
    expect(d.salto).toBeNull();
    expect(decidirVenta(entrada({ kgDia: 0 })).motivo).toBe('no está engordando: conviene revisarlo');
  });

  it('si seguir deja menos del 1 % del valor de hoy, da casi lo mismo', () => {
    const d = decidirVenta(entrada({ pesoHoyKg: 300, precioFijadoKg: 1000, costoDia: 990 }));
    expect(d.estado).toBe('da_igual');
    expect(d.recomendacion).toMatch(/^Da casi lo mismo: seguir 60 días deja solo ₡600 más$/);
  });

  it('un peso sin precio de subasta queda sin valor y lo avisa; los plazos se pueden pedir', () => {
    const d = decidirVenta(entrada({ pesoHoyKg: 590, kgDia: 1, plazos: [5, 20] }));
    expect(d.escenarios.map((s) => [s.dias, s.precioKg, s.diferencia])).toEqual([[5, 1350, 4250], [20, null, null]]);
    expect(d.avisos).toEqual(['no hay precio de subasta para el peso a 20 días']);
    expect(d.mejor!.dias).toBe(5);
  });

  it('el valor neto descuenta la comisión y el flete', () => {
    expect(valorNeto(400, 1500, 3.5, 10000)).toBe(569000);
    const d = decidirVenta(entrada({ comisionPct: 3.5, flete: 10000 }));
    expect(d.hoy.valorNeto).toBe(540050);
  });
});
