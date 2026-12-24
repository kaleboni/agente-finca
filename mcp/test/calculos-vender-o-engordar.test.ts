import { describe, expect, it } from 'vitest';
import type { PrecioSubasta } from '../src/calculos/precios-subasta.js';
import type { RetiroAnimal } from '../src/calculos/retiro.js';
import { decidirVenta, valorNeto, type EntradaDecision } from '../src/calculos/vender-o-engordar.js';

const HOY = '2026-12-20';
const p = (pesoMinKg: number, pesoMaxKg: number, precioKg: number, extra: Partial<PrecioSubasta> = {}): PrecioSubasta => ({
  fecha: '2026-12-14', subasta: 'Maleco', categoria: 'macho_cebu', pesoMinKg, pesoMaxKg, precioMinKg: precioKg - 100, precioKg, precioMaxKg: precioKg + 100, ...extra,
});
// En el rango más pesado el kilo se paga ₡150 menos, como suele pasar en las subastas.
const SUBASTAS = [p(301, 400, 1500), p(401, 600, 1350)];

const entrada = (e: Partial<EntradaDecision> = {}): EntradaDecision => ({
  pesoHoyKg: 380, kgDia: 1, motivoPeso: null, pesoVentaKg: null, categoria: 'macho_cebu', subastas: SUBASTAS,
  precioFijadoKg: null, precioFijadoDesde: '2026-12-18', precioConsultaKg: null, costoDia: 500, costoFalta: null, costoConsultaDia: null,
  retiro: null, comisionPct: 0, flete: 0, hoy: HOY, ...e,
});
const POTRERO = 'no se sabe cuánto cuesta tenerlo al día: en potrero no se anotan el pasto, la planilla ni el alquiler';
// Ivermectina aplicada el 10/12 con 35 días: libre desde el 14/01/2027, dentro de 25 días.
const RETIRO: RetiroAnimal = { estado: 'en_retiro', libreDesde: '2027-01-14', producto: 'Ivermectina', aplicado: '2026-12-10', faltanDias: 25, sinDato: [] };

describe('vender o seguir engordando', () => {
  it('el salto de rango: conviene seguir hasta el último día en 301–400 kg y no pasarse', () => {
    const d = decidirVenta(entrada());
    expect(d.hoy).toMatchObject({ pesoKg: 380, precioKg: 1500, valorNeto: 570000, diferencia: 0 });
    expect(d.salto).toEqual({ dias: 21, fecha: '2027-01-10', desde: '301–400 kg', hacia: '401–600 kg', cambioKg: -150 });
    expect(d.escenarios.map((s) => [s.dias, s.nota, s.pesoKg, s.precioKg, s.diferencia])).toEqual([
      [15, null, 395, 1500, 15000],
      [20, 'último día en 301–400 kg', 400, 1500, 20000],
      [30, null, 410, 1350, -31500],
      [45, null, 425, 1350, -18750],
      [60, null, 440, 1350, -6000],
    ]);
    expect(d.estado).toBe('seguir');
    expect(d.mejor!.dias).toBe(20);
    expect(d.ganaEsperar).toBe(20000);
    expect(d.recomendacion).toMatch(/^Le conviene seguir 20 días más \(hasta el 09\/01\/2027\): deja ₡20\s000 más$/);
    expect(d.motivo).toMatch(/engorda unos 20 kg: vale ₡30\s000 más y tenerlo cuesta ₡10\s000 \(último día en 301–400 kg\)/);
    expect(d.confianza).toBe('alta');
  });

  it('si tenerlo cuesta más de lo que engorda al día, la razón es el costo (y el salto, de paso), con la fecha del salto', () => {
    const d = decidirVenta(entrada({ costoDia: 1600 }));
    expect(d.estado).toBe('vender_ya');
    expect(d.recomendacion).toBe('Conviene vender ya');
    expect(d.motivo).toMatch(/^lo que engorda al día \(unos ₡1\s500\) no paga lo que cuesta tenerlo \(₡1\s600 al día\); además, el 10\/01\/2027 \(en 21 días\) pasa a 401–600 kg, donde el kilo se paga ₡150 menos$/);
  });

  it('si el engorde sí paga el costo pero el salto de rango llega ya, la razón es el salto', () => {
    const d = decidirVenta(entrada({ pesoHoyKg: 400 }));
    expect(d.estado).toBe('vender_ya');
    expect(d.motivo).toMatch(/^el 21\/12\/2026 \(en 1 día\) pasa a 401–600 kg, donde el kilo se paga ₡150 menos, y lo que engorda antes no alcanza a pagar ese cambio$/);
  });

  it('sin salto que lo explique, la razón es que el engorde no paga el costo', () => {
    const d = decidirVenta(entrada({ precioFijadoKg: 1000, costoDia: 1200 }));
    expect(d.estado).toBe('vender_ya');
    expect(d.motivo).toMatch(/^lo que engorda al día \(unos ₡1\s000\) no paga lo que cuesta tenerlo \(₡1\s200 al día\)$/);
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

  it('el precio fijado a mano reciente gana sobre la subasta (sin rangos ni salto, y lo dice); el que se pregunta gana sobre los dos', () => {
    const fijado = decidirVenta(entrada({ precioFijadoKg: 1400 }));
    expect(fijado).toMatchObject({ fuentePrecio: 'fijado', salto: null, confianza: 'alta' });
    expect(fijado.notaPrecio).toBe('el precio fijado a mano (del 18/12/2026), igual para todos los pesos: con él no se ve si el kilo cambia al pasar de rango de peso');
    expect(fijado.hoy).toMatchObject({ precioKg: 1400, rango: null });
    expect(fijado.escenarios.map((s) => s.dias)).toEqual([15, 30, 45, 60]);
    expect(fijado.escenarios.every((s) => s.precioKg === 1400)).toBe(true);
    const consulta = decidirVenta(entrada({ precioFijadoKg: 1400, precioConsultaKg: 1600 }));
    expect(consulta.fuentePrecio).toBe('consulta');
    expect(consulta.hoy.valorNeto).toBe(608000);
  });

  it('un precio fijado viejo no apaga la subasta: se usan sus rangos (con el salto) y se dice', () => {
    const d = decidirVenta(entrada({ precioFijadoKg: 1600, precioFijadoDesde: '2026-11-01' }));
    expect(d.fuentePrecio).toBe('subasta');
    expect(d.hoy.precioKg).toBe(1500);
    expect(d.salto).toMatchObject({ dias: 21, cambioKg: -150 });
    expect(d.mejor!.dias).toBe(20);
    expect(d.notaPrecio).toBe('el precio fijado a mano es del 01/11/2026, de hace más de 21 días: se usan los rangos de subasta de su categoría');
    expect(d.confianza).toBe('alta');
    // Sin subasta de su categoría, se usa el viejo, pero con confianza baja.
    const sinSubasta = decidirVenta(entrada({ categoria: 'hembra_cebu', precioFijadoKg: 1600, precioFijadoDesde: '2026-11-01' }));
    expect(sinSubasta.fuentePrecio).toBe('fijado');
    expect(sinSubasta.avisos).toEqual(['el precio fijado a mano es del 01/11/2026, de hace más de 21 días, y no hay subasta reciente para compararlo']);
    expect(sinSubasta.confianza).toBe('baja');
    // El de hace justo 21 días todavía vale.
    expect(decidirVenta(entrada({ precioFijadoKg: 1600, precioFijadoDesde: '2026-11-29' })).fuentePrecio).toBe('fijado');
  });

  it('sin el costo por día no recomienda esperar: dice cuánto sube y hasta qué costo por día pagaría', () => {
    const d = decidirVenta(entrada({ costoDia: null, costoFalta: POTRERO, precioFijadoKg: 1400 }));
    expect(d).toMatchObject({ estado: 'sin_costo', mejor: null, costoCompleto: false, costoDia: 0, confianza: 'baja' });
    expect(d.escenarios.every((s) => s.costo === 0)).toBe(true);
    expect(d.escenarios.map((s) => s.costoMaxDia)).toEqual([1400, 1400, 1400, 1400]);
    expect(d.avisos).toEqual([POTRERO]);
    expect(d.recomendacion).toBe('Sin el costo por día no se puede recomendar esperar');
    expect(d.motivo).toMatch(/^si espera 60 días \(hasta el 18\/02\/2027\) vale unos ₡84\s000 más; esperar paga solo si tenerlo cuesta menos de ₡1\s400 al día$/);
  });

  it('costo en ₡0 con plazos largos: nunca «seguir 180 días»; con subasta, el plazo que aguanta más costo es antes del salto', () => {
    const largos = decidirVenta(entrada({ costoDia: 0, costoFalta: POTRERO, precioFijadoKg: 1400, plazos: [90, 120, 180] }));
    expect(largos.estado).toBe('sin_costo');
    expect(largos.recomendacion).not.toMatch(/seguir/i);
    const subasta = decidirVenta(entrada({ costoDia: null, costoFalta: POTRERO }));
    expect(subasta.estado).toBe('sin_costo');
    expect(subasta.equilibrio).toMatchObject({ dias: 20, costoMaxDia: 1500 });
    expect(subasta.escenarios.map((s) => [s.dias, s.costoMaxDia])).toEqual([[15, 1500], [20, 1500], [30, -550], [45, 83], [60, 400]]);
    // Con solo una parte del costo anotada, lo dice.
    const parte = decidirVenta(entrada({ costoDia: 33, costoFalta: POTRERO, precioFijadoKg: 1400 }));
    expect(parte.motivo).toMatch(/menos de ₡1\s400 al día \(anotados hay ₡33 al día\)$/);
    // Si ni a ₡0 esperar paga (el salto llega ya), sí puede decir «vender ya», con confianza baja.
    const salto = decidirVenta(entrada({ pesoHoyKg: 400, costoDia: null, costoFalta: POTRERO, plazos: [15, 30] }));
    expect(salto).toMatchObject({ estado: 'vender_ya', confianza: 'baja' });
  });

  it('con un costo por día preguntado: se usa para la cuenta, el costo queda completo y puede recomendar', () => {
    const d = decidirVenta(entrada({ costoDia: null, costoFalta: POTRERO, costoConsultaDia: 1000, precioFijadoKg: 1400, plazos: [90, 120, 180] }));
    expect(d).toMatchObject({ estado: 'seguir', fuenteCosto: 'consulta', costoCompleto: true, costoDia: 1000, confianza: 'alta', ganaEsperar: 72000 });
    expect(d.mejor!.dias).toBe(180);
    const caro = decidirVenta(entrada({ costoFalta: POTRERO, costoConsultaDia: 1500, precioFijadoKg: 1400 }));
    expect(caro.estado).toBe('vender_ya');
    expect(caro.motivo).toMatch(/no paga lo que cuesta tenerlo \(₡1\s500 al día\)/);
  });

  it('en retiro 25 días más: los plazos antes no cuentan, se suma el día en que sale y nunca dice «vender ya»', () => {
    const d = decidirVenta(entrada({ retiro: RETIRO }));
    expect(d.retiro).toEqual({ libreDesde: '2027-01-14', producto: 'Ivermectina', faltanDias: 25, sinDato: [] });
    expect(d.hoy.enRetiro).toBe(true);
    expect(d.escenarios.map((s) => [s.dias, s.nota, s.enRetiro])).toEqual([
      [15, null, true], [20, 'último día en 301–400 kg', true], [25, 'sale de retiro', false], [30, null, false], [45, null, false], [60, null, false],
    ]);
    // Al salir pesa 405 kg y se paga a ₡1 350: desde ahí engorda ₡1 350 al día y cuesta ₡500.
    expect(d.estado).toBe('seguir');
    expect(d.mejor!.dias).toBe(60);
    expect(d.ganaEsperar).toBe(29750);
    expect(d.recomendacion).toMatch(/^No se puede vender hasta el 14\/01\/2027 \(en retiro por Ivermectina\)\. Le conviene tenerlo hasta el 18\/02\/2027 \(60 días desde hoy\): deja ₡29\s750 más que venderlo apenas salga$/);
    expect(d.motivo).toMatch(/^en 35 días después de salir de retiro engorda unos 35 kg: vale ₡47\s250 más y tenerlo cuesta ₡17\s500$/);

    // Si desde que sale no paga seguir: venderlo ese día, no «ya».
    const caro = decidirVenta(entrada({ retiro: RETIRO, costoDia: 1600 }));
    expect(caro).toMatchObject({ estado: 'en_retiro', recomendacion: 'No se puede vender hasta el 14/01/2027 (en retiro por Ivermectina): conviene venderlo ese día' });
    expect(caro.mejor!.dias).toBe(25);
    // Ni bajando de peso.
    const baja = decidirVenta(entrada({ retiro: RETIRO, kgDia: -0.5 }));
    expect(baja.estado).toBe('en_retiro');
    expect(baja.recomendacion).not.toMatch(/vender ya/i);
    // Sin costo por día: no recomienda esperar más, pero sí dice desde cuándo.
    const sinCosto = decidirVenta(entrada({ retiro: RETIRO, costoDia: null, costoFalta: POTRERO }));
    expect(sinCosto.estado).toBe('sin_costo');
    expect(sinCosto.recomendacion).toBe('No se puede vender hasta el 14/01/2027 (en retiro por Ivermectina). Después, sin el costo por día no se puede recomendar esperar');
  });

  it('un producto sin dato de retiro: no se sabe cuándo se puede vender, y lo dice', () => {
    const sinDato: RetiroAnimal = { estado: 'sin_dato', libreDesde: null, producto: null, aplicado: null, faltanDias: null, sinDato: [{ producto: 'Vitamina AD3', aplicado: '2026-12-01' }] };
    const d = decidirVenta(entrada({ retiro: sinDato }));
    expect(d).toMatchObject({ estado: 'retiro_sin_dato', mejor: null, recomendacion: 'No se puede vender hasta saber los días de retiro de Vitamina AD3' });
    expect(d.escenarios.every((s) => s.enRetiro)).toBe(true);
    expect(d.motivo).toMatch(/configurar_medicamento/);
    // Sin ritmo también lo avisa.
    expect(decidirVenta(entrada({ retiro: sinDato, kgDia: null })).motivo).toMatch(/Además, no se puede vender hasta saber los días de retiro de Vitamina AD3$/);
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
