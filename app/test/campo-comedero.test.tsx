import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { armar, formularioDe, formularioVacio, tieneEstabulado, zonasComedero, type Formulario } from '../src/campo/armar.js';
import type { DatosCampo } from '../src/campo/datos.js';
import { Campo } from '../src/componentes/Campo.js';
import { Confirmacion } from '../src/componentes/Confirmacion.js';
import { colaEnMemoria, type RegistroPendiente } from '../src/manga/cola.js';

const AHORA = new Date('2026-12-02T12:40:00Z'); // 6:40 a. m. en Costa Rica
const DATOS: DatosCampo = {
  zonas: [{ id: 'z1', nombre: 'Bajo 1', tipo: 'potrero' }, { id: 'z2', nombre: 'Estabulado', tipo: 'estabulado' }, { id: 'z3', nombre: 'Estabulado Sur', tipo: 'estabulado' }],
  medicamentos: [],
  animales: [],
  bajada: '2026-12-01T20:00:00Z',
};
const f = (comedero: Formulario['comedero']): Formulario => ({ ...formularioVacio('2026-12-02', '06:00'), comedero });

describe('lectura de comedero en el campo: armar', () => {
  it('una lectura por zona del estabulado, con lo que sobró; las zonas sin marcar no van', () => {
    const a = armar('comedero', f({ Estabulado: { lectura: 'vacio', sobra: '' }, 'Estabulado Sur': { lectura: 'sobra', sobra: '20' } }), DATOS, AHORA);
    expect(a.falta).toBeNull();
    expect(a.datos).toEqual({ fecha: '2026-12-02', lecturas: [{ zona: 'Estabulado', lectura: 'vacio' }, { zona: 'Estabulado Sur', lectura: 'sobra', sobraPct: 20 }] });
    expect(a.resumen).toEqual(['Comedero: Estabulado vacío, Estabulado Sur con sobra (20 %).']);
    const una = armar('comedero', f({ 'Estabulado Sur': { lectura: 'justo', sobra: '' } }), DATOS, AHORA);
    expect(una.datos).toEqual({ fecha: '2026-12-02', lecturas: [{ zona: 'Estabulado Sur', lectura: 'justo' }] });
  });

  it('sin marcar nada, o con una sobra que no sirve, no se puede revisar', () => {
    expect(armar('comedero', f({}), DATOS, AHORA).falta).toBe('Falta cómo quedó el comedero.');
    expect(armar('comedero', f({ Estabulado: { lectura: 'sobra', sobra: '150' } }), DATOS, AHORA).falta).toBe('Lo que sobró en Estabulado va de 0 a 100 %.');
    // Menos de 5 % es una capa delgada: «justo», como dice el servidor.
    expect(armar('comedero', f({ Estabulado: { lectura: 'sobra', sobra: '2' } }), DATOS, AHORA).falta)
      .toBe('En Estabulado sobró menos de 5 %: eso es «Justo» (migajas o una capa delgada).');
    expect(armar('comedero', f({ Estabulado: { lectura: 'sobra', sobra: '5' } }), DATOS, AHORA).falta).toBeNull();
  });

  it('si la finca tiene estabulado: sí, no, o no se sabe (sin lista o una de antes sin el tipo)', () => {
    expect(tieneEstabulado(DATOS)).toBe(true);
    expect(tieneEstabulado({ ...DATOS, zonas: [{ id: 'z1', nombre: 'Bajo 1', tipo: 'potrero' }] })).toBe(false);
    expect(tieneEstabulado({ ...DATOS, zonas: [] })).toBe(false);
    expect(tieneEstabulado({ ...DATOS, zonas: [{ id: 'z1', nombre: 'Bajo 1' }] })).toBeNull();
    expect(tieneEstabulado(null)).toBeNull();
  });

  it('sin la lista del teléfono (o una vieja sin el tipo), una sola lectura sin zona: la finca usa su único estabulado', () => {
    expect(zonasComedero(null)).toEqual(['']);
    expect(zonasComedero({ ...DATOS, zonas: [{ id: 'z2', nombre: 'Estabulado' }] })).toEqual(['']);
    const a = armar('comedero', f({ '': { lectura: 'sobra', sobra: '' } }), null, AHORA);
    expect(a.datos).toEqual({ fecha: '2026-12-02', lecturas: [{ lectura: 'sobra' }] });
    expect(a.resumen).toEqual(['Comedero: Estabulado con sobra.']);
  });

  it('un rechazo se abre con lo que tenía', () => {
    const g = formularioDe('comedero', { fecha: '2026-12-02', lecturas: [{ zona: 'Estabulado', lectura: 'sobra', sobraPct: 30 }] }, '2026-12-02T06:00:00-06:00');
    expect(g.comedero).toEqual({ Estabulado: { lectura: 'sobra', sobra: '30' } });
    expect(g.hora).toBe('06:00');
  });
});

describe('lectura de comedero en el campo: pantalla', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(DATOS), { status: 200 })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('se marca cada zona del estabulado, se revisa y queda en la cola del teléfono', async () => {
    const cola = colaEnMemoria();
    const onGuardado = vi.fn();
    render(<Campo usuarioId="u-1" empresaId="e-1" cola={cola} ahora={() => AHORA} onGuardado={onGuardado} onCerrar={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /Lectura de comedero/ }));
    await waitFor(() => expect(screen.getByRole('radiogroup', { name: 'Comedero de Estabulado Sur' })).toBeTruthy());
    expect(screen.queryByRole('radiogroup', { name: 'Comedero de Bajo 1' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Revisar' }) as HTMLButtonElement).disabled).toBe(true);
    const grupo = screen.getByRole('radiogroup', { name: 'Comedero de Estabulado' });
    await userEvent.click(grupo.querySelectorAll('input')[2]);
    await userEvent.type(screen.getByLabelText('Cuánto sobró en Estabulado'), '25');
    await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    expect(screen.getByText('Comedero: Estabulado con sobra (25 %).')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(onGuardado).toHaveBeenCalled());
    const [r] = (await cola.pendientes()) as RegistroPendiente[];
    expect(r).toMatchObject({ tipo: 'comedero', ocurridoEn: '2026-12-02T06:40:00-06:00', datos: { fecha: '2026-12-02', lecturas: [{ zona: 'Estabulado', lectura: 'sobra', sobraPct: 25 }] } });
    expect(screen.getByRole('status').textContent).toContain('Lectura de comedero guardada en el teléfono');
  });

  it('en una finca sin estabulado no sale la lectura de comedero', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...DATOS, zonas: [DATOS.zonas[0]] }), { status: 200 })));
    render(<Campo usuarioId="u-1" empresaId="e-1" cola={colaEnMemoria()} ahora={() => AHORA} onGuardado={vi.fn()} onCerrar={vi.fn()} />);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Lectura de comedero/ })).toBeNull());
    expect(screen.getByRole('button', { name: /Nota/ })).toBeTruthy();
  });
});

describe('lectura de comedero: la tarjeta del chat', () => {
  afterEach(cleanup);

  it('dice «vacío» con tilde y «cuánto sobró», no «vacio» ni «sobra pct»', () => {
    render(<Confirmacion titulo="anotar lectura comedero" herramienta="anotar_lectura_comedero" onConfirmar={vi.fn()} onCorregir={vi.fn()}
      datos={{ fecha: '2026-12-02', lecturas: [{ zona: 'Estabulado', lectura: 'vacio' }, { zona: 'Estabulado Sur', lectura: 'sobra', sobraPct: 20 }] }} />);
    const t = screen.getByRole('table').textContent ?? '';
    expect(t).toContain('vacío');
    expect(t).toContain('con sobra');
    expect(t).toContain('cuánto sobró (% de lo servido)');
    expect(t).toContain('20 %');
    expect(t).not.toMatch(/vacio|sobra pct/);
  });

  it('al corregir con editar_registro, también', () => {
    render(<Confirmacion titulo="editar registro" herramienta="editar_registro" onConfirmar={vi.fn()} onCorregir={vi.fn()}
      datos={{ tabla: 'lecturas_comedero', id: '1234567890abcdef', cambios: { lectura: 'justo', sobra_pct: null } }} />);
    expect(screen.getByText('una lectura de comedero')).toBeTruthy();
    expect(screen.getByText('comedero: justo · cuánto sobró (% de lo servido): —')).toBeTruthy();
  });
});
