import { describe, expect, it } from 'vitest';
import { revisarVercel, rutaOriginal } from '../api/entrada.js';

describe('la función de Vercel restaura la ruta original', () => {
  it('con y sin consulta', () => {
    expect(rutaOriginal('/api/entrada?__ruta=yo')).toBe('/yo');
    expect(rutaOriginal('/api/entrada?__ruta=documentos%2Fabc&tipo=pdf')).toBe('/documentos/abc?tipo=pdf');
    expect(rutaOriginal('/api/entrada?__ruta=')).toBe('/');
  });
  it('si Vercel ya la manda original, no la toca', () => {
    expect(rutaOriginal('/manga/zonas?x=1')).toBe('/manga/zonas?x=1');
  });
});

describe('en Vercel, sin configuración completa no arranca', () => {
  const completa = {
    DATABASE_URL: 'postgresql://x', SUPABASE_JWKS_URL: 'https://x', SUPABASE_URL: 'https://x', SUPABASE_SERVICE_KEY: 'k',
    AGENTE_MCP_SECRETO: 'a'.repeat(32), TAREAS_SECRETO: 'b'.repeat(32), ALMACEN: 'supabase',
  };
  it('completa: arranca', async () => {
    await expect(revisarVercel(completa)).resolves.toBeUndefined();
  });
  it('documentos en el disco de la función (se borraría): no arranca', async () => {
    await expect(revisarVercel({ ...completa, ALMACEN: 'local' })).rejects.toThrow('ALMACEN=supabase');
  });
  it('dice qué falta', async () => {
    await expect(revisarVercel({ ...completa, DATABASE_URL: '', TAREAS_SECRETO: undefined })).rejects.toThrow('DATABASE_URL, TAREAS_SECRETO');
  });
});
