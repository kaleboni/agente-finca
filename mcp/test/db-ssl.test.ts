import { describe, expect, it } from 'vitest';
import { opcionesSsl } from '../src/db/pg.js';
import { SUPABASE_CA_2021 } from '../src/db/supabase-ca.js';

describe('conexión a Postgres: cifrada y verificada', () => {
  it('Supabase (pooler o directa): TLS verificando con la CA de Supabase', () => {
    for (const host of ['aws-1-us-west-2.pooler.supabase.com:6543', 'db.abc.supabase.co:5432']) {
      expect(opcionesSsl(`postgresql://u:p@${host}/postgres`)).toEqual({ ca: SUPABASE_CA_2021, rejectUnauthorized: true });
    }
  });
  it('si la URL ya dice sslmode, manda la URL', () => {
    expect(opcionesSsl('postgresql://u:p@aws-1-us-west-2.pooler.supabase.com:6543/postgres?sslmode=disable')).toBeUndefined();
  });
  it('otra base (local o propia): sin cambios', () => {
    expect(opcionesSsl('postgresql://u:p@localhost:5432/finca')).toBeUndefined();
  });
  it('la CA es un certificado PEM', () => {
    expect(SUPABASE_CA_2021).toMatch(/^-----BEGIN CERTIFICATE-----\n[\s\S]+\n-----END CERTIFICATE-----\n$/);
  });
});
