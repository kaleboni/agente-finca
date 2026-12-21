import { describe, expect, it } from 'vitest';
import { explicarEpoca } from '../src/calculos/ganado.js';
import {
  avisosVerde, bajadasDeVerde, clasificarLectura, listoParaEntrar, ndviDentro, nivelVerde, textoNdvi, verdeDeZona, type Banda, type Lectura,
} from '../src/calculos/ndvi.js';

const ok = (fecha: string, ndvi: number): Lectura => ({ fecha, ndvi, pctValido: 95, estado: 'ok' });
const nube = (fecha: string): Lectura => ({ fecha, ndvi: null, pctValido: 20, estado: 'sin_dato' });
/** Historia de un potrero que suele estar en 0,70. */
const historia = [ok('2026-10-01', 0.7), ok('2026-10-15', 0.72), ok('2026-11-01', 0.68), ok('2026-11-15', 0.7)];

describe('cálculo del índice verde', () => {
  it('cuadros sin imagen, reflectancias imposibles y clases que no se cuentan', () => {
    // 2 × 2 cuadros de 10 m; la SCL de 20 m tiene un solo cuadro.
    const banda = (valores: number[]): Banda => ({ valores, ancho: 2, alto: 2, x0: 0, y0: 20, resX: 10, resY: -10 });
    const anillo: [number, number][] = [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]];
    const r = { escala: 0.0001, desplazamiento: -0.1, nodata: 0 };
    // Uno sin dato (0), uno con rojo bajo el desplazamiento (reflectancia negativa: agua o sombra), dos de pasto.
    expect(ndviDentro(anillo, banda([0, 900, 1500, 1500]), banda([5000, 5000, 5000, 5000]), { ...banda([4]), ancho: 1, alto: 1, resX: 20, resY: -20 }, r))
      .toEqual({ pixeles: 4, sinCobertura: 1, validos: 2, ndvi: 0.778, pctValido: 66.7 });
    // Si la SCL dice agua, nada cuenta.
    expect(ndviDentro(anillo, banda([1500, 1500, 1500, 1500]), banda([5000, 5000, 5000, 5000]), { ...banda([6]), ancho: 1, alto: 1, resX: 20, resY: -20 }, r))
      .toMatchObject({ validos: 0, ndvi: null, pctValido: 0 });
    expect(() => ndviDentro(anillo, banda([1, 1, 1, 1]), { ...banda([1, 1, 1, 1]), x0: 10 }, banda([4, 4, 4, 4]), r)).toThrow('misma cuadrícula');
  });

  it('qué se guarda: fuera de la imagen no se guarda; con nube es sin dato; con lo suficiente a la vista, ok', () => {
    const c = (pixeles: number, sinCobertura: number, validos: number) => ({ pixeles, sinCobertura, validos, ndvi: 0.5, pctValido: pixeles - sinCobertura ? (validos / (pixeles - sinCobertura)) * 100 : 0 });
    expect(clasificarLectura(c(0, 0, 0))).toBe('fuera');
    expect(clasificarLectura(c(100, 51, 49))).toBe('fuera');
    expect(clasificarLectura(c(100, 50, 25))).toBe('ok');
    expect(clasificarLectura(c(100, 0, 49))).toBe('sin_dato');
    expect(clasificarLectura(c(100, 0, 50))).toBe('ok');
    // Un potrero diminuto: 2 cuadros limpios no alcanzan.
    expect(clasificarLectura(c(2, 0, 2))).toBe('sin_dato');
  });

  it('el verde de un potrero: la última lectura con dato, la última imagen aunque sea nublada, y su promedio propio', () => {
    const v = verdeDeZona([...historia, ok('2026-12-01', 0.69), nube('2026-12-06')]);
    expect(v).toEqual({
      ultima: { fecha: '2026-12-01', ndvi: 0.69, pctValido: 95 }, ultimaImagen: { fecha: '2026-12-06', estado: 'sin_dato' },
      promedio: 0.7, cambio: -0.01, comparado: 'como_siempre', lecturas: 5,
    });
    expect(verdeDeZona([...historia, ok('2026-12-01', 0.6)]).comparado).toBe('menos_verde');
    expect(verdeDeZona([...historia, ok('2026-12-01', 0.5)]).comparado).toBe('mucho_menos_verde');
    expect(verdeDeZona([...historia, ok('2026-12-01', 0.8)]).comparado).toBe('mas_verde');
    // Con menos de 4 lecturas antes no hay promedio propio; las de hace más de 90 días no cuentan.
    expect(verdeDeZona([ok('2026-11-01', 0.7), ok('2026-11-15', 0.7), ok('2026-12-01', 0.4)])).toMatchObject({ promedio: null, comparado: 'sin_historia' });
    expect(verdeDeZona([ok('2026-01-01', 0.7), ok('2026-02-01', 0.7), ok('2026-03-01', 0.7), ok('2026-11-15', 0.7), ok('2026-12-01', 0.4)]).promedio).toBeNull();
    expect(verdeDeZona([nube('2026-12-06')])).toMatchObject({ ultima: null, ultimaImagen: { estado: 'sin_dato' }, comparado: 'sin_historia' });
    expect(verdeDeZona([])).toMatchObject({ ultima: null, ultimaImagen: null });
  });

  it('avisa del potrero que bajó mucho contra su propio promedio, y no de los demás', () => {
    const zonas = [
      { zonaId: 'z1', nombre: 'Bajo 1', verde: verdeDeZona([...historia, ok('2026-12-18', 0.48)]) },
      { zonaId: 'z2', nombre: 'Bajo 2', verde: verdeDeZona([...historia, ok('2026-12-18', 0.69)]) },
      { zonaId: 'z3', nombre: 'Panamá', verde: verdeDeZona([...historia, ok('2026-12-18', 0.66)]) },
    ];
    const b = bajadasDeVerde(zonas, '2026-12-20');
    expect(b.finca).toBeNull();
    expect(b.potreros).toEqual([{ zonaId: 'z1', nombre: 'Bajo 1', fecha: '2026-12-18', ndvi: 0.48, promedio: 0.7, cambio: -0.22 }]);
    const { avisos, episodios } = avisosVerde('finca-1', b);
    expect(avisos).toEqual([{
      tipo: 'ndvi_bajo', refId: 'z1', dinero: false,
      texto: 'Bajo 1 perdió verde: el satélite lo vio en 0,48 (regular) el 18/12/2026, cuando lo normal ahí es 0,70. Revise si está sobrepastoreado o le falta agua.',
    }]);
    expect(episodios.get('ndvi_bajo:z1')).toBe('2026-12-18');
    // Una lectura vieja (más de 12 días) ya no avisa.
    expect(bajadasDeVerde(zonas, '2027-01-05').potreros).toEqual([]);
  });

  it('cuando baja toda la finca a la vez (la seca), sale un solo aviso de la finca y solo el potrero que bajó mucho más que el resto', () => {
    const zonas = [0.55, 0.57, 0.56, 0.3].map((n, i) => ({ zonaId: `z${i}`, nombre: `P${i}`, verde: verdeDeZona([...historia, ok('2026-12-18', n)]) }));
    const b = bajadasDeVerde(zonas, '2026-12-20');
    expect(b.finca).toEqual({ potreros: 4, mediana: -0.145, fecha: '2026-12-18' });
    expect(b.potreros.map((p) => p.nombre)).toEqual(['P3']);
    const { avisos } = avisosVerde('finca-1', b);
    expect(avisos.map((a) => [a.tipo, a.refId])).toEqual([['ndvi_finca', 'finca-1'], ['ndvi_bajo', 'z3']]);
    expect(avisos[0].texto).toMatch(/^Toda la finca perdió verde a la vez: 4 potreros bajaron 0,15 en promedio .*18\/12\/2026.*la época/);
    expect(avisos[1].texto).toMatch(/y bajó más que el resto de la finca/);
    // Con solo dos potreros no se habla de "toda la finca".
    expect(bajadasDeVerde(zonas.slice(0, 2), '2026-12-20').finca).toBeNull();
  });

  it('listo para entrar: junta los días de descanso con el verde', () => {
    const v = (n: number) => verdeDeZona([...historia, ok('2026-12-18', n)]);
    const z = (diasDescanso: number | null, cabezas = 0) => ({ cabezas, diasDescanso, objetivoDescanso: 45 });
    expect(listoParaEntrar(z(50), v(0.71))).toEqual({ listo: true, motivo: 'cumplió el descanso y el verde está como de costumbre' });
    expect(listoParaEntrar(z(50), v(0.5))).toEqual({ listo: false, motivo: 'cumplió el descanso pero el verde (0,50) sigue bajo su promedio (0,70)' });
    expect(listoParaEntrar(z(40), v(0.72))).toEqual({ listo: false, motivo: 'le faltan 5 días de descanso, aunque ya se ve verde' });
    expect(listoParaEntrar(z(44), null)).toEqual({ listo: false, motivo: 'le falta 1 día de descanso' });
    expect(listoParaEntrar(z(45), null)).toEqual({ listo: true, motivo: 'cumplió el descanso (sin lectura del satélite para confirmar el verde)' });
    expect(listoParaEntrar(z(45), verdeDeZona([ok('2026-12-18', 0.3)])).listo).toBe(true);
    expect(listoParaEntrar(z(null), null)).toEqual({ listo: null, motivo: 'sin uso registrado' });
    expect(listoParaEntrar(z(null, 12), v(0.7))).toEqual({ listo: null, motivo: 'ocupado' });
  });

  it('números en palabras de la finca', () => {
    expect(textoNdvi(0.5)).toBe('0,50');
    expect([0.75, 0.6, 0.45, 0.3, 0.1].map(nivelVerde)).toEqual(['muy verde', 'verde', 'regular', 'seco o ralo', 'casi pelado']);
  });
});

describe('la época según la región', () => {
  it('Pacífico Norte en diciembre: entrando la seca; en febrero, plena seca (la más fuerte); en julio, el veranillo', () => {
    expect(explicarEpoca('pacifico_norte', '2026-12-21')).toMatchObject({ epoca: 'seca', momento: 'entrada de la seca' });
    expect(explicarEpoca('pacifico_norte', '2027-02-10').texto).toMatch(/plena seca, la más fuerte del país/);
    expect(explicarEpoca('pacifico_norte', '2027-07-10')).toMatchObject({ epoca: 'lluviosa', momento: 'veranillo' });
    expect(explicarEpoca('valle_central', '2027-05-10')).toMatchObject({ epoca: 'lluviosa', momento: 'entrada de las lluvias' });
    expect(explicarEpoca('pacifico_sur', '2027-04-10').momento).toBe('final de la seca');
    expect(explicarEpoca('pacifico_central', '2027-10-10').texto).toMatch(/más potreros "sin dato"/);
    expect(explicarEpoca('valle_central', '2027-02-10').texto).not.toMatch(/la más fuerte/);
  });

  it('Caribe y Zona Norte: lluvia todo el año, sin seca larga', () => {
    for (const r of ['caribe', 'zona_norte'] as const) {
      const e = explicarEpoca(r, '2027-03-01');
      expect(e).toMatchObject({ epoca: 'lluviosa', momento: 'lluvia todo el año' });
      expect(e.texto).toMatch(/no la época/);
    }
  });
});
