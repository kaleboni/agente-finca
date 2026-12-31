import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardarDatosCampo, type DatosCampo } from '../src/campo/datos.js';
import { Campo } from '../src/componentes/Campo.js';
import { colaEnMemoria, type RegistroPendiente } from '../src/manga/cola.js';

const AHORA = () => new Date('2026-12-02T12:40:00Z'); // 6:40 a. m. en Costa Rica
const YO = { usuarioId: 'u-1', empresaId: 'e-1' };
const DATOS: DatosCampo = {
  zonas: [{ id: 'z1', nombre: 'Bajo 1' }, { id: 'z2', nombre: 'Centro' }],
  medicamentos: [{ nombre: 'Ivermectina', retiroDias: 35 }],
  animales: [{ arete: '5560', tipo: 'Toro', zonaId: 'z1' }, { arete: '5561', tipo: 'Toro', zonaId: 'z1' }],
  bajada: '2026-12-01T20:00:00Z',
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('finca.sesion', JSON.stringify({ token: 'tok', email: 'a@b.c', usuarioId: 'u-1' }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(DATOS), { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pintar = (extra: Partial<Parameters<typeof Campo>[0]> = {}) => {
  const cola = colaEnMemoria();
  const onGuardado = vi.fn();
  const onCerrar = vi.fn();
  render(<Campo {...YO} cola={cola} ahora={AHORA} onGuardado={onGuardado} onCerrar={onCerrar} {...extra} />);
  return { cola: (extra.cola as ReturnType<typeof colaEnMemoria>) ?? cola, onGuardado, onCerrar };
};

describe('anotar en el campo', () => {
  it.each([
    ['enviado', /^Nota del .* guardada en la finca/, 'status'],
    ['rechazado', /La finca no aceptó lo que anotó: nota\./, 'alert'],
  ] as const)('si mientras tanto quedó «%s», el aviso lo dice y ya no promete mandarlo', async (estado, texto, papel) => {
    pintar({ estadoDe: () => estado });
    await userEvent.click(screen.getByRole('button', { name: /Nota/ }));
    await userEvent.type(screen.getByLabelText('Qué hay que recordar'), 'Revisar la cerca');
    await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect((await screen.findByRole(papel)).textContent).toMatch(texto);
    expect(screen.queryByText(/en cuanto haya señal/)).toBeNull();
  });

  it('un movimiento: formulario, pantalla de confirmación y a la cola del teléfono con la hora en que pasó', async () => {
    const { cola, onGuardado } = pintar();
    await userEvent.click(screen.getByRole('button', { name: /Movimiento/ }));
    await userEvent.type(screen.getByLabelText('Aretes'), '5560 5561');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Centro' })).toBeTruthy());
    await userEvent.selectOptions(screen.getByLabelText('Pasan a'), 'Centro');
    await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));

    expect(screen.getByText('Sin guardar')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Movimiento a Centro' })).toBeTruthy();
    expect(screen.getByText('5560, 5561')).toBeTruthy();
    expect(screen.getByText(/mié 2 dic · 6:40/i)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onGuardado).toHaveBeenCalled());
    const [r] = (await cola.pendientes()) as RegistroPendiente[];
    expect(r).toMatchObject({
      tipo: 'movimiento', usuarioId: 'u-1', empresaId: 'e-1', ocurridoEn: '2026-12-02T06:40:00-06:00',
      datos: { aretes: ['5560', '5561'], zona: 'Centro', fecha: '2026-12-02' }, resumen: ['5560 y 5561 pasan a Centro.'],
    });
    expect(r.clave).toBeTruthy();
    // Vuelve a la lista para anotar lo siguiente, con el aviso de que quedó guardado.
    expect(screen.getByRole('status').textContent).toContain('Movimiento guardado en el teléfono');
    // Todavía no está en la finca: va en dorado, no en el verde de guardado.
    expect(screen.getByRole('status').className).toBe('aviso-senal');
    expect(onGuardado).toHaveBeenCalledWith(expect.objectContaining({ espera: r.clave }));
    expect(screen.getByRole('button', { name: /Tratamiento/ })).toBeTruthy();
  });

  it('«Corregir» en la confirmación vuelve al formulario sin perder lo escrito', async () => {
    pintar();
    await userEvent.click(screen.getByRole('button', { name: /Nota/ }));
    await userEvent.type(screen.getByLabelText('Qué hay que recordar'), 'El bebedero gotea');
    await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Corregir' }));
    expect((screen.getByLabelText('Qué hay que recordar') as HTMLTextAreaElement).value).toBe('El bebedero gotea');
  });

  it('un tratamiento con un producto nuevo no se puede revisar hasta poner los días de retiro', async () => {
    pintar();
    await userEvent.click(screen.getByRole('button', { name: /Tratamiento/ }));
    await userEvent.type(screen.getByLabelText('Aretes'), '5560');
    await userEvent.type(screen.getByLabelText('Qué se aplicó 1'), 'Oxitetraciclina');
    expect((screen.getByRole('button', { name: 'Revisar' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Falta cuántos días de retiro para carne dice la etiqueta de Oxitetraciclina/)).toBeTruthy();
    // El nombre es largo: va arriba del campo, no apretado a su izquierda.
    expect(screen.getByLabelText('Días de retiro 1').closest('.campito')!.className).toBe('campito entero');
    expect(screen.getByLabelText('Aretes').closest('.campito')!.className).toBe('campito');
    await userEvent.type(screen.getByLabelText('Días de retiro 1'), '28');
    expect((screen.getByRole('button', { name: 'Revisar' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('de «Por aretes» y «Toda una zona», la escogida se nota por el visto y el borde, y el nombre no cambia', async () => {
    pintar();
    await userEvent.click(screen.getByRole('button', { name: /Tratamiento/ }));
    const porAretes = screen.getByRole('radio', { name: 'Por aretes' }) as HTMLInputElement;
    const zona = screen.getByRole('radio', { name: 'Toda una zona' }) as HTMLInputElement;
    expect([porAretes.checked, zona.checked]).toEqual([true, false]);
    for (const r of [porAretes, zona]) expect(r.nextElementSibling!.querySelector('svg')!.closest('[aria-hidden="true"]')).toBeTruthy();
    await userEvent.click(zona);
    expect([porAretes.checked, zona.checked]).toEqual([false, true]);
  });

  it('un producto del catálogo dice sus días de retiro y no los pide', async () => {
    pintar();
    await userEvent.click(screen.getByRole('button', { name: /Tratamiento/ }));
    await userEvent.type(screen.getByLabelText('Aretes'), '5560');
    await waitFor(() => expect(document.querySelector('#medicamentos-campo option')).not.toBeNull());
    await userEvent.type(screen.getByLabelText('Qué se aplicó 1'), 'Ivermectina');
    expect(screen.getByText('35 días, según el catálogo')).toBeTruthy();
    expect(screen.queryByLabelText('Días de retiro 1')).toBeNull();
    expect((screen.getByRole('button', { name: 'Revisar' }) as HTMLButtonElement).disabled).toBe(false);
    // El catálogo pone los días: la tarjeta los dice igual, con la fecha hasta la que no se puede vender.
    await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    expect(screen.getByRole('heading', { name: 'Tratamiento a 5560' })).toBeTruthy();
    expect(screen.getByText('35 días de retiro')).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('no se puede vender hasta el 6 de enero');
  });

  it('sin señal usa la lista guardada en el teléfono y lo avisa', async () => {
    guardarDatosCampo(DATOS, YO);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    pintar();
    expect(await screen.findByText('Anote tranquilo: queda en el teléfono y se manda solo.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Movimiento/ }));
    expect(screen.getByRole('option', { name: 'Bajo 1' })).toBeTruthy();
  });

  it('las fotos se guardan reducidas con el registro', async () => {
    const reducir = vi.fn(async () => ({ archivo: new Blob(['f']), miniatura: new Blob(['m']) }));
    const { cola } = pintar({ reducir });
    await userEvent.click(screen.getByRole('button', { name: /Muerte/ }));
    await userEvent.type(screen.getByLabelText('Arete'), '5561');
    await userEvent.upload(screen.getByLabelText('Fotos'), new File(['x'], 'vaca.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByText(/1 foto lista para subir/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    expect(screen.getByLabelText('Lo que se va a guardar').textContent).toContain('Fotos 1');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(async () => expect(((await cola.pendientes()) as RegistroPendiente[])[0]?.fotos).toHaveLength(1));
    expect(reducir).toHaveBeenCalledTimes(1);
  });

  it('un rechazado se abre con lo que tenía, se corrige y se guarda con la misma clave y sin el error', async () => {
    const cola = colaEnMemoria();
    const rechazado: RegistroPendiente = {
      clave: 'r-9', usuarioId: 'u-1', empresaId: 'e-1', creada: '2026-12-02T12:41:00Z', tipo: 'movimiento', ocurridoEn: '2026-12-02T06:40:00-06:00',
      datos: { aretes: ['5560', '7777'], zona: 'Centro', fecha: '2026-12-02' }, resumen: ['5560 y 7777 pasan a Centro.'],
      error: 'No se movió ninguno: No existe el arete 7777.',
    };
    await cola.guardar(rechazado);
    const { onCerrar } = pintar({ cola, editar: rechazado });
    expect(screen.getByText('La finca lo rechazó: No se movió ninguno: No existe el arete 7777.')).toBeTruthy();
    const aretes = screen.getByLabelText('Aretes') as HTMLInputElement;
    expect(aretes.value).toBe('5560 7777');
    await userEvent.clear(aretes);
    await userEvent.type(aretes, '5560');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Centro' })).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(onCerrar).toHaveBeenCalled());
    const todos = (await cola.pendientes()) as RegistroPendiente[];
    expect(todos).toHaveLength(1);
    expect(todos[0]).toMatchObject({ clave: 'r-9', creada: '2026-12-02T12:41:00Z', datos: { aretes: ['5560'] } });
    expect(todos[0].error).toBeUndefined();
  });

  it('lo que sigue en el teléfono se ve en la misma pantalla, sin lo rechazado ni lo de otra persona', async () => {
    const cola = colaEnMemoria();
    const base = { ...YO, creada: '2026-12-02T12:41:00Z', tipo: 'nota' as const, ocurridoEn: '2026-12-02T06:40:00-06:00', datos: {} };
    await cola.guardar({ ...base, clave: 'a', resumen: ['Revisar la cerca.'] });
    await cola.guardar({ ...base, clave: 'b', resumen: ['Rechazada.'], error: 'no' });
    await cola.guardar({ ...base, clave: 'c', usuarioId: 'u-2', resumen: ['Ajena.'] });
    pintar({ cola });
    const lista = await screen.findByRole('region', { name: 'Por mandar' });
    expect(lista.textContent).toContain('Revisar la cerca');
    expect(lista.textContent).toContain('En espera');
    expect(lista.querySelectorAll('li')).toHaveLength(1);
  });
});
