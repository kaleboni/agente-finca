import { describe, expect, it } from 'vitest';
import { mensajeDeError, sesionMuerta } from '../src/sesion-muerta.js';

// Los errores tal como los arma el cliente de eve 1.4 (código + estado HTTP).
const error = (code: string, status?: number, message = 'x') => Object.assign(new Error(message), { code, status });

describe('sesionMuerta: cuándo la conversación ya no sirve y hay que abrir otra', () => {
  it('la conversación caducó en el servidor (410 «Session history is no longer available»)', () => {
    expect(sesionMuerta(error('session_expired', 410, 'Session history is no longer available.'))).toBe(true);
  });

  it('la conversación se cerró (409 «The session is no longer active»), como en la captura del 17-dic', () => {
    expect(sesionMuerta(error('session_not_active', 409, 'The session is no longer active. Start a new session.'))).toBe(true);
  });

  it('la conversación quedó varada por un despliegue nuevo', () => {
    expect(sesionMuerta(error('session_stranded', 409))).toBe(true);
    expect(sesionMuerta(Object.assign(new Error('x'), { name: 'ClientSessionStrandedError' }))).toBe(true);
  });

  it('la conversación ya no existe (404)', () => {
    expect(sesionMuerta(error('http_error', 404, 'Session not found.'))).toBe(true);
  });

  it('el agente no reconoce la conversación como de esta persona (403 «Esa conversación no es suya»)', () => {
    expect(sesionMuerta(error('forbidden', 403, 'Esa conversación no es suya.'))).toBe(true);
  });

  it('NO: un 403 de finca (abrir otra conversación no lo arregla)', () => {
    expect(sesionMuerta(error('forbidden', 403, 'No tiene acceso a esa finca.'))).toBe(false);
  });

  it('NO: un corte de señal, una sesión vencida del usuario o «todavía no lista» (se reintenta igual)', () => {
    expect(sesionMuerta(new TypeError('Failed to fetch'))).toBe(false);
    expect(sesionMuerta(error('http_error', 401, 'Su sesión venció'))).toBe(false);
    expect(sesionMuerta(error('session_not_ready', 409))).toBe(false);
    expect(sesionMuerta(undefined)).toBe(false);
    expect(sesionMuerta('texto')).toBe(false);
  });
});

describe('mensajeDeError: nada en inglés ni técnico en la pantalla', () => {
  it('sin señal', () => {
    expect(mensajeDeError(new TypeError('Failed to fetch'))).toMatch(/señal/);
  });

  it('cualquier error de eve en inglés se dice en español', () => {
    const t = mensajeDeError(error('http_error', 503, 'Session stream unavailable.'));
    expect(t).not.toMatch(/session|stream|unavailable/i);
    expect(t).toMatch(/intente de nuevo/i);
  });

  it('sin saldo en Anthropic: se dice qué pasa y que reintentar no lo arregla', () => {
    const t = mensajeDeError(new Error('Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.'));
    expect(t).toMatch(/sin saldo/);
    expect(t).not.toMatch(/credit|intente/i);
  });

  it('un mensaje que ya viene en español se deja', () => {
    expect(mensajeDeError(new Error('El archivo pesa más de 3 MB.'))).toBe('El archivo pesa más de 3 MB.');
  });
});
