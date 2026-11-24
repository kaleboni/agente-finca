import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearVerificador } from '../../mcp/src/auth/token.js';
import { encabezadosFinca, politicaAprobacion } from '../agent/lib/aprobacion.js';
import { firmarTokenAgente } from '../agent/lib/token.js';

const SECRETO = 'secreto-del-agente-de-prueba-bien-largo';
const USUARIO = '00000000-0000-0000-0000-0000000000a1';
const antes = process.env.AGENTE_MCP_SECRETO;

beforeEach(() => {
  process.env.AGENTE_MCP_SECRETO = SECRETO;
});
afterEach(() => {
  if (antes === undefined) delete process.env.AGENTE_MCP_SECRETO;
  else process.env.AGENTE_MCP_SECRETO = antes;
});

describe('el agente habla con el MCP como el usuario', () => {
  it('el MCP acepta el token firmado por el agente, con origen agente', async () => {
    const { token } = await firmarTokenAgente(USUARIO);
    const verificar = crearVerificador({ secreto: 'secreto-de-usuarios-de-prueba-largo', agenteSecreto: SECRETO });
    expect(await verificar(token)).toEqual({ usuarioId: USUARIO, origen: 'agente' });
  });

  it('con otro secreto, el MCP lo rechaza', async () => {
    const { token } = await firmarTokenAgente(USUARIO);
    await expect(crearVerificador({ secreto: 'secreto-de-usuarios-de-prueba-largo', agenteSecreto: 'otro-secreto-cualquiera-bien-largo' })(token)).rejects.toThrow();
  });

  it('vence a los 5 minutos', async () => {
    const ahora = Date.now();
    const { expiresAt } = await firmarTokenAgente(USUARIO, ahora);
    expect(expiresAt - ahora).toBe(300_000);
  });

  it('sin el secreto configurado, no firma', async () => {
    delete process.env.AGENTE_MCP_SECRETO;
    await expect(firmarTokenAgente(USUARIO)).rejects.toThrow(/AGENTE_MCP_SECRETO/);
  });
});

describe('confirmación antes de escribir', () => {
  it('las herramientas de lectura corren sin preguntar', () => {
    expect(politicaAprobacion({ toolAnnotations: { readOnlyHint: true } })).toBe('not-applicable');
  });

  it('las que escriben (o no dicen) piden confirmación', () => {
    expect(politicaAprobacion({ toolAnnotations: { readOnlyHint: false } })).toBe('user-approval');
    expect(politicaAprobacion({})).toBe('user-approval');
  });
});

describe('encabezados de cada llamada', () => {
  it('la finca, el canal y la conversación', () => {
    const s = { id: 'ses-123', auth: { current: { attributes: { empresaId: 'e-1', rol: 'peon' } } } };
    expect(encabezadosFinca(s)).toEqual({ 'X-Empresa': 'e-1', 'X-Canal': 'app', 'X-Conversacion': 'ses-123' });
  });

  it('sin finca no manda X-Empresa (el MCP responde 400)', () => {
    expect(encabezadosFinca({ id: 's', auth: { current: null } })).toEqual({ 'X-Canal': 'app', 'X-Conversacion': 's' });
  });
});

describe('secreto de ejemplo', () => {
  it('con el secreto de ejemplo o uno corto, el agente no firma', async () => {
    process.env.AGENTE_MCP_SECRETO = 'cambie-este-secreto-del-agente';
    await expect(firmarTokenAgente(USUARIO)).rejects.toThrow(/ejemplo o muy corto/);
    process.env.AGENTE_MCP_SECRETO = 'corto';
    await expect(firmarTokenAgente(USUARIO)).rejects.toThrow(/ejemplo o muy corto/);
  });
});
