import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Confirmacion, nombreLegible } from '../src/componentes/Confirmacion.js';

afterEach(cleanup);

describe('tarjeta de confirmación', () => {
  it('muestra cada dato como una fila', () => {
    render(<Confirmacion titulo="registrar pesa" datos={{ arete: 'T1', pesoKg: 300 }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByText('Registrar pesa')).toBeTruthy();
    expect(screen.getByText('arete')).toBeTruthy();
    expect(screen.getByText('T1')).toBeTruthy();
    expect(screen.getByText('peso (kg)')).toBeTruthy();
    expect(screen.getByText('300')).toBeTruthy();
  });

  describe('entrada de insumo: kilos y sacos sin confundirse', () => {
    const filas = (datos: Record<string, unknown>) => {
      const { container } = render(<Confirmacion titulo="registrar entrada insumo" herramienta="finca__registrar_entrada_insumo" datos={datos} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
      return [...container.querySelectorAll('.fila')].map((f) => [f.querySelector('dt')!.textContent, f.querySelector('dd')!.textContent]);
    };

    it('en kilos y con sacos: las cuatro filas juntas, y el costo por saco sale de las otras tres', () => {
      expect(filas({ sacos: 3, insumo: 'Maíz molido', cantidad: 138, costoUnitario: 195.65, proveedor: 'El Colono' })).toEqual([
        ['insumo', 'Maíz molido'], ['cantidad (kg)', '138'], ['cantidad de sacos', '3'],
        ['costo por kilo (₡)', '195,65'], ['costo por saco (₡)', (9000).toLocaleString('es-CR')], ['proveedor', 'El Colono'],
      ]);
    });

    it('con sacos y sin costo: no se inventa un costo por saco', () => {
      expect(filas({ insumo: 'Maíz molido', cantidad: 138, sacos: 3 }).map(([k]) => k)).toEqual(['insumo', 'cantidad (kg)', 'cantidad de sacos']);
    });

    it('a granel en kilos: costo por kilo, sin filas de sacos', () => {
      expect(filas({ insumo: 'Coquito', unidad: 'kg', cantidad: 500, costoUnitario: 250 }).map(([k]) => k)).toEqual(['insumo', 'unidad', 'cantidad (kg)', 'costo por kilo (₡)']);
    });

    it('las pacas no se cobran por kilo; sin unidad no se adivina', () => {
      expect(filas({ insumo: 'Paca', unidad: 'paca', cantidad: 40, costoUnitario: 3600 }).map(([k]) => k)).toEqual(['insumo', 'unidad', 'cantidad (pacas)', 'costo por paca (₡)']);
      cleanup();
      expect(filas({ insumo: 'Paca', cantidad: 40, costoUnitario: 3600 }).map(([k]) => k)).toEqual(['insumo', 'cantidad', 'costo unitario']);
    });
  });

  it('el peso de venta y los días de aviso se leen en palabras de la finca', () => {
    render(<Confirmacion titulo="configurar peso venta" datos={{ pesoKg: 450, tipo: 'Novilla', avisoDias: 20 }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByText('peso (kg)')).toBeTruthy();
    expect(screen.getByText('avisar con (días de anticipación)')).toBeTruthy();
    cleanup();
    render(<Confirmacion titulo="preparar planilla" datos={{ lineas: [{ empleado: 'Juan', dias: 12 }] }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    // `dias` en la planilla son días trabajados: no lleva la etiqueta del aviso.
    expect(screen.getByRole('table').textContent).toContain('dias');
    expect(screen.getByRole('table').textContent).not.toContain('avisar');
  });

  it('el retiro y el motivo del dueño se leen en palabras de la finca', () => {
    render(<Confirmacion titulo="crear lote venta" datos={{ motivoRetiro: 'El comprador lo engorda dos meses', productos: [{ producto: 'Ivermectina', retiroDias: 35 }] }}
      onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByText('vender en retiro: motivo')).toBeTruthy();
    expect(screen.getByText('El comprador lo engorda dos meses')).toBeTruthy();
    expect(screen.getByRole('table').textContent).toContain('retiro carne (días)');
  });

  it('registrar tratamiento: cada producto muestra sus días de retiro (lo que decide cuándo se puede vender)', () => {
    render(<Confirmacion titulo="registrar tratamiento" datos={{ fecha: '2026-12-18', aplicaciones: [
      { aretes: ['D03'], productos: [{ producto: 'Ivermectina', cantidad: 6, unidad: 'cc', retiroDias: 35 }, { producto: 'Vitamina', cantidad: 10, retiroDias: 0 }, { producto: 'Spray' }] },
    ] }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Tratamiento a D03' })).toBeTruthy();
    const linea = (producto: string) => screen.getByText(producto).closest('.linea')!.textContent;
    expect(linea('Ivermectina')).toBe('Ivermectina 6 cc35 días de retiro');
    expect(linea('Vitamina')).toBe('Vitamina 10 ccSin retiro');
    expect(linea('Spray')).toBe('Spray');
  });

  it('si el tratamiento trae un dato que la tarjeta no conoce, se ve entero en la tabla y no se esconde', () => {
    render(<Confirmacion titulo="registrar tratamiento" datos={{ fecha: '2026-12-18', aplicaciones: [
      { aretes: ['D03'], productos: [{ producto: 'Ivermectina', cantidad: 6, unidad: 'cc', retiroDias: 35, lote: 'L-9' }] },
    ] }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByRole('table').textContent).toContain('Ivermectina 6 cc · retiro 35 días');
  });

  it('más de cinco animales: el título dice cuántos y abajo van todos los aretes', () => {
    const aretes = ['1', '2', '3', '4', '5', '6'];
    render(<Confirmacion titulo="registrar tratamiento" datos={{ fecha: '2026-12-18', aplicaciones: [{ aretes, productos: [{ producto: 'Vitamina' }] }] }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Tratamiento a 6 animales' })).toBeTruthy();
    expect(screen.getByText('1, 2, 3, 4, 5, 6')).toBeTruthy();
  });

  it('el documento adjunto se dice en palabras, sin su código (arriba y dentro de una tabla)', () => {
    const DOC = '0f3c9a2e-5b1d-4c7e-9a10-2b6f8d4e1c33';
    const { container } = render(<Confirmacion titulo="registrar compra" datos={{
      fecha: '2026-12-18', documentoId: DOC, entradas: [{ insumo: 'Pacas', cantidad: 40, documentoId: DOC }],
    }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(container.textContent).not.toContain(DOC);
    expect(container.textContent).not.toMatch(/documento id/);
    expect(screen.getAllByText('factura o foto')).toHaveLength(2);
    expect(screen.getAllByText('queda adjunta')).toHaveLength(2);
  });

  it('la factura electrónica: una tarjeta con todas sus líneas; la factura y la respuesta de Hacienda quedan adjuntas sin código', () => {
    const DOC = '0f3c9a2e-5b1d-4c7e-9a10-2b6f8d4e1c33';
    const RESP = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d';
    const { container } = render(<Confirmacion titulo="registrar factura electronica" datos={{
      documentoId: DOC, respuestaId: RESP, proveedor: 'Agroveterinaria La Prueba S.A.', totalCrc: 176360,
      lineas: [
        { linea: 1, descripcion: 'Concentrado 46 kg', montoCrc: 151500, destino: 'insumo', insumo: 'Concentrado', unidad: 'saco' },
        { linea: 2, descripcion: 'Desparasitante', montoCrc: 24860, destino: 'gasto', categoria: 'veterinario' },
      ],
    }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(container.textContent).not.toContain(DOC);
    expect(container.textContent).not.toContain(RESP);
    expect(screen.getByText('respuesta de Hacienda')).toBeTruthy();
    expect(screen.getAllByText('queda adjunta')).toHaveLength(2);
    expect(screen.getByText('total (₡)')).toBeTruthy();
    const tabla = screen.getByRole('table');
    expect(tabla.querySelectorAll('tbody tr')).toHaveLength(2);
    const cabeza = tabla.querySelector('thead')?.textContent ?? '';
    for (const c of ['línea', 'descripción', 'monto (₡)', 'destino', 'categoría']) expect(cabeza).toContain(c);
  });

  it('un arreglo de objetos va como tabla', () => {
    render(<Confirmacion titulo="registrar pesa" datos={{ fecha: '2026-11-24', pesos: [{ arete: 'T1', kg: 300 }, { arete: 'T2', kg: 315 }] }}
      onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    const tabla = screen.getByRole('table');
    expect(tabla.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(tabla.textContent).toContain('T2');
    expect(tabla.textContent).toContain('315');
  });

  it('Guardar llama onConfirmar', async () => {
    const onConfirmar = vi.fn();
    render(<Confirmacion titulo="x" datos={{ a: 1 }} onConfirmar={onConfirmar} onCorregir={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(onConfirmar).toHaveBeenCalledOnce();
  });

  it('Corregir pide el texto y lo manda', async () => {
    const onCorregir = vi.fn();
    render(<Confirmacion titulo="x" datos={{ pesoKg: 300 }} onConfirmar={vi.fn()} onCorregir={onCorregir} />);
    await userEvent.click(screen.getByRole('button', { name: 'Corregir' }));
    await userEvent.type(screen.getByLabelText('¿Qué hay que corregir?'), 'era 320 kg');
    await userEvent.click(screen.getByRole('button', { name: 'Mandar corrección' }));
    expect(onCorregir).toHaveBeenCalledWith('era 320 kg');
  });

  it('No guardar rechaza sin pedir texto', async () => {
    const onRechazar = vi.fn();
    render(<Confirmacion titulo="registrar gasto" datos={{ montoCrc: 15000 }} onConfirmar={vi.fn()} onCorregir={vi.fn()} onRechazar={onRechazar} />);
    await userEvent.click(screen.getByRole('button', { name: 'No guardar' }));
    expect(onRechazar).toHaveBeenCalledOnce();
    expect(screen.getByText('No se guardó.')).toBeTruthy();
  });

  it.each([[undefined, ['Guardar', 'Corregir', 'No guardar']], ['finca__eliminar_registro', ['Borrar gasto', 'Corregir', 'No borrar']]])('cada botón en su renglón, y el de botar el registro de último (%s)', (herramienta, orden) => {
    const { container } = render(<Confirmacion titulo="registrar gasto" herramienta={herramienta} datos={{ tabla: 'gastos' }} onConfirmar={vi.fn()} onCorregir={vi.fn()} onRechazar={vi.fn()} />);
    expect([...container.querySelector('.acciones-confirmar')!.children].map((b) => `${b.tagName} ${b.textContent}`)).toEqual(orden.map((t) => `BUTTON ${t}`));
  });

  it('Corregir se puede cancelar y vuelven los botones', async () => {
    render(<Confirmacion titulo="x" datos={{ pesoKg: 300 }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Corregir' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByLabelText('¿Qué hay que corregir?')).toBeNull();
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeTruthy();
  });

  it('borrar se dice como borrar, en rojo, sin el código entero y con lo que arrastra', () => {
    const ID = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
    const { container } = render(<Confirmacion titulo="eliminar registro" herramienta="finca__eliminar_registro" datos={{ tabla: 'animales', id: ID }}
      onConfirmar={vi.fn()} onCorregir={vi.fn()} onRechazar={vi.fn()} />);
    expect(screen.getByRole('heading', { name: '¿Borrar este animal?' })).toBeTruthy();
    expect(screen.getByText('Sin borrar')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Borrar animal' }).className).toContain('peligro-lleno');
    expect(screen.getByRole('button', { name: 'No borrar' })).toBeTruthy();
    expect(screen.getByText('un animal')).toBeTruthy();
    expect(container.textContent).not.toContain(ID);
    expect(screen.getByText(/borra también sus pesas/)).toBeTruthy();
    expect(container.querySelector('.confirmacion.borra')).toBeTruthy();
  });

  it('con retiro avisa hasta cuándo no se puede vender; fechas y decimales como se dicen', () => {
    render(<Confirmacion titulo="registrar tratamiento" datos={{ fecha: '2026-12-19', dosis: 10.5,
      aplicaciones: [{ aretes: ['D03'], productos: [{ producto: 'Ivermectina', cantidad: 10, retiroDias: 35 }] }] }}
      onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByRole('note').textContent).toContain('no se puede vender hasta el 23 de enero');
    expect(screen.getByText('10,5')).toBeTruthy();
    expect(screen.queryByText('2026-12-19')).toBeNull();
  });

  it('la tanda del mixer dice qué hace, sin el nombre interno', () => {
    render(<Confirmacion titulo="registrar tanda mixer" herramienta="finca__registrar_tanda_mixer"
      datos={{ fecha: '2026-12-26', dias: 3, lineas: [{ insumo: 'Maíz', cantidad: 142.02 }] }} onConfirmar={vi.fn()} onCorregir={vi.fn()} />);
    expect(screen.getByText('Rebajar la tanda de bodega')).toBeTruthy();
    expect(screen.getByText('para cuántos días')).toBeTruthy();
    expect(screen.queryByText(/registrar tanda/i)).toBeNull();
  });

  it('nombres de herramientas legibles', () => {
    expect(nombreLegible('registrar_compra')).toBe('registrar compra');
    expect(nombreLegible('finca__mover_animales')).toBe('mover animales');
  });
});
