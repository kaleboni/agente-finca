import { afterEach, describe, expect, it, vi } from 'vitest';
import { avisosNuevos, notificarSistema } from '../src/notificar.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('avisos nuevos', () => {
  it('los sin leer que no estaban antes', () => {
    expect(avisosNuevos(['a'], [{ id: 'a', leida: false }, { id: 'b', leida: false }, { id: 'c', leida: true }])).toEqual(['b']);
  });

  it('la primera vez no hay "antes": nada es nuevo para el sistema', () => {
    expect(avisosNuevos(null, [{ id: 'a', leida: false }])).toEqual([]);
  });
});

describe('notificación del sistema', () => {
  it('con permiso, una notificación por aviso', () => {
    const N = vi.fn();
    vi.stubGlobal('Notification', Object.assign(N, { permission: 'granted' }));
    notificarSistema(['Toca pesar el Estabulado.', 'Quedan pacas para 3 días.']);
    expect(N).toHaveBeenCalledTimes(2);
    expect(N).toHaveBeenCalledWith('Agente de la finca', expect.objectContaining({ body: 'Toca pesar el Estabulado.' }));
  });

  it('sin permiso, nada', () => {
    const N = vi.fn();
    vi.stubGlobal('Notification', Object.assign(N, { permission: 'default' }));
    notificarSistema(['x']);
    expect(N).not.toHaveBeenCalled();
  });
});
