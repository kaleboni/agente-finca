/** Imprime un token de desarrollo (1 semana) del dueño de la Finca Demo y el comando para conectar Claude Code. */
import { SignJWT } from 'jose';
import { DEMO } from './demo.js';

const secreto = process.env.JWT_SECRET;
if (!secreto) {
  console.error('Falta JWT_SECRET (en .env o en el entorno). Use el mismo que el servidor.');
  process.exit(1);
}

const token = await new SignJWT({ role: 'authenticated' })
  .setProtectedHeader({ alg: 'HS256' })
  .setSubject(DEMO.dueno)
  .setAudience('authenticated')
  .setIssuedAt()
  .setExpirationTime('7d')
  .sign(new TextEncoder().encode(secreto));

const puerto = process.env.PORT ?? '3100';
console.log(`TOKEN=${token}`);
console.log(`EMPRESA=${DEMO.empresa}`);
console.log('\nPara conectar Claude Code:');
console.log(`claude mcp add --transport http finca-dev http://localhost:${puerto}/mcp --header "Authorization: Bearer ${token}" --header "X-Empresa: ${DEMO.empresa}"`);
