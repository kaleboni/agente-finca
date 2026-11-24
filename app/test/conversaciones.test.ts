import { beforeEach, describe, expect, it } from 'vitest';
import { guardarConversacion, listaConversaciones, quitarConversacion, tituloDe } from '../src/conversaciones.js';
import { salir } from '../src/sesion.js';

const c = (id: string, actualizada: string, titulo = id) => ({ id, cursor: { sessionId: id }, titulo, actualizada });

beforeEach(() => {
  localStorage.clear();
});

describe('conversaciones guardadas', () => {
  it('la más reciente primero', () => {
    guardarConversacion('u-1', 'e-1', c('a', '2026-11-24T10:00:00Z'));
    guardarConversacion('u-1', 'e-1', c('b', '2026-11-24T11:00:00Z'));
    expect(listaConversaciones('u-1', 'e-1').map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('el mismo id reemplaza', () => {
    guardarConversacion('u-1', 'e-1', c('a', '2026-11-24T10:00:00Z', 'vieja'));
    guardarConversacion('u-1', 'e-1', c('a', '2026-11-24T12:00:00Z', 'nueva'));
    expect(listaConversaciones('u-1', 'e-1')).toEqual([c('a', '2026-11-24T12:00:00Z', 'nueva')]);
  });

  it('se queda con las 30 más nuevas', () => {
    for (let i = 0; i < 35; i++) guardarConversacion('u-1', 'e-1', c(`c${i}`, new Date(Date.UTC(2026, 10, 1, i)).toISOString()));
    const l = listaConversaciones('u-1', 'e-1');
    expect(l).toHaveLength(30);
    expect(l[0].id).toBe('c34');
    expect(l.some((x) => x.id === 'c0')).toBe(false);
  });

  it('cada usuario y finca tiene su lista; quitar una; salir borra todas', () => {
    guardarConversacion('u-1', 'e-1', c('a', '2026-11-24T10:00:00Z'));
    guardarConversacion('u-1', 'e-2', c('b', '2026-11-24T10:00:00Z'));
    expect(listaConversaciones('u-2', 'e-1')).toEqual([]);
    quitarConversacion('u-1', 'e-2', 'b');
    expect(listaConversaciones('u-1', 'e-2')).toEqual([]);
    salir();
    expect(listaConversaciones('u-1', 'e-1')).toEqual([]);
    expect(Object.keys(localStorage).filter((k) => k.startsWith('finca.chats.'))).toEqual([]);
  });

  it('el título es el primer mensaje, recortado a 40', () => {
    expect(tituloDe('¿Cómo está la finca hoy después de la lluvia de anoche en Cañas?')).toBe('¿Cómo está la finca hoy después de la ll…');
    expect(tituloDe('  ')).toBe('Conversación');
  });
});
