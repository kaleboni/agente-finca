import { SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { resolverIdentidad } from '../src/auth/identidad.js';
import { crearVerificador } from '../src/auth/token.js';
import { ErrorAcceso, ErrorToken } from '../src/errores.js';
import type { Db } from '../src/tipos.js';
import { crearDbPrueba, IDS, sembrar } from './ayuda/db.js';

const SECRETO = 'secreto-de-prueba-con-suficiente-largo';
const clave = (s: string) => new TextEncoder().encode(s);

const SECRETO_AGENTE = 'secreto-del-agente-de-prueba-bien-largo';

async function token(o: { sub?: string; secreto?: string; vence?: string | number; aud?: string; iss?: string } = {}) {
  let jwt = new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' })
    .setAudience(o.aud ?? 'authenticated').setIssuedAt().setExpirationTime(o.vence ?? '1h');
  if (o.sub !== undefined) jwt = jwt.setSubject(o.sub);
  if (o.iss !== undefined) jwt = jwt.setIssuer(o.iss);
  return jwt.sign(clave(o.secreto ?? SECRETO));
}

describe('token', () => {
  const verificar = crearVerificador({ secreto: SECRETO, agenteSecreto: SECRETO_AGENTE });

  it('un token bueno da el usuario', async () => {
    expect(await verificar(await token({ sub: IDS.peon }))).toEqual({ usuarioId: IDS.peon, origen: 'usuario' });
  });

  it('un token del agente da el usuario por cuenta del agente', async () => {
    const t = await token({ sub: IDS.peon, iss: 'agente-finca', aud: 'finca-mcp', secreto: SECRETO_AGENTE, vence: '5m' });
    expect(await verificar(t)).toEqual({ usuarioId: IDS.peon, origen: 'agente' });
  });

  it('un token del agente con otra audiencia o firmado con otro secreto: rechazado', async () => {
    await expect(verificar(await token({ sub: IDS.peon, iss: 'agente-finca', aud: 'authenticated', secreto: SECRETO_AGENTE })))
      .rejects.toBeInstanceOf(ErrorToken);
    await expect(verificar(await token({ sub: IDS.peon, iss: 'agente-finca', aud: 'finca-mcp', secreto: SECRETO })))
      .rejects.toBeInstanceOf(ErrorToken);
  });

  it('sin secreto del agente configurado, sus tokens no entran', async () => {
    const solo = crearVerificador({ secreto: SECRETO });
    await expect(solo(await token({ sub: IDS.peon, iss: 'agente-finca', aud: 'finca-mcp', secreto: SECRETO_AGENTE })))
      .rejects.toBeInstanceOf(ErrorToken);
  });

  it('firmado con otro secreto: rechazado', async () => {
    await expect(verificar(await token({ sub: IDS.peon, secreto: 'otro-secreto-de-prueba-bien-largo' }))).rejects.toBeInstanceOf(ErrorToken);
  });

  it('vencido: rechazado', async () => {
    await expect(verificar(await token({ sub: IDS.peon, vence: Math.floor(Date.now() / 1000) - 60 }))).rejects.toBeInstanceOf(ErrorToken);
  });

  it('sin usuario: rechazado', async () => {
    await expect(verificar(await token())).rejects.toBeInstanceOf(ErrorToken);
  });

  it('para otra audiencia: rechazado', async () => {
    await expect(verificar(await token({ sub: IDS.peon, aud: 'anon' }))).rejects.toBeInstanceOf(ErrorToken);
  });

  it('basura: rechazado', async () => {
    await expect(verificar('no-es-un-token')).rejects.toBeInstanceOf(ErrorToken);
  });

  it('sin configuración no arranca', () => {
    expect(() => crearVerificador({})).toThrow();
  });
});

describe('identidad', () => {
  let db: Db;
  beforeAll(async () => {
    db = await crearDbPrueba();
    await sembrar(db);
  });

  it('el peón de BIV es peón', async () => {
    expect(await resolverIdentidad(db, IDS.peon, IDS.biv, 'app'))
      .toEqual({ usuarioId: IDS.peon, empresaId: IDS.biv, rol: 'peon', canal: 'app', vePlanilla: false });
  });

  it('el dueño de otra finca no entra a BIV', async () => {
    await expect(resolverIdentidad(db, IDS.dueno2, IDS.biv, 'app')).rejects.toBeInstanceOf(ErrorAcceso);
  });

  it('una empresa que no es un id: sin acceso', async () => {
    await expect(resolverIdentidad(db, IDS.dueno, 'BIV', 'app')).rejects.toBeInstanceOf(ErrorAcceso);
  });
});
